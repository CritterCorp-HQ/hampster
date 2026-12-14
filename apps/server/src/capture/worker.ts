/**
 * The background worker of the capture screen (HAM-3, ADR 0106): processes stored scans in order,
 * at most `concurrency` at a time and never two of the same code in one collection at once, so a
 * repeated code sees the edition the first one created.
 */
import { SCAN_RETENTION_DAYS, type ScanStatus, scanTypeSchema } from "@hampster/core";
import { and, asc, eq, isNotNull, lt } from "drizzle-orm";
import {
  type LookupService,
  lookupService,
  type ScanCandidate,
} from "../catalog/lookup-service.ts";
import type { Database } from "../db/client.ts";
import { editions, scans } from "../db/schema.ts";
import type { SecretBox } from "../lib/secret-box.ts";
import { addEditionFromResult } from "./add-edition.ts";

export const SCAN_CONCURRENCY = 2;
const CLEANUP_INTERVAL_MS = 60 * 60 * 1000;
const CLAIM_WINDOW = 50;

type ScanRow = typeof scans.$inferSelect;

interface Outcome {
  status: ScanStatus;
  editionId?: string | null;
  copyId?: string | null;
  createdEdition?: boolean;
  title?: string | null;
  detail?: string | null;
  /** For `ambiguous`: the merged releases (at most ten) and how many there were. */
  candidates?: { items: ScanCandidate[]; total: number };
}

export interface ScanWorker {
  /** Looks for work; returns at once. */
  kick(): void;
  /** Resumes scans a restart interrupted, cleans up old ones and keeps doing so. */
  start(): Promise<void>;
  stop(): Promise<void>;
  /** Resolves once nothing is being processed (for tests and shutdown). */
  idle(): Promise<void>;
}

export function createScanWorker({
  db,
  fetch,
  secrets,
  lookup = lookupService({ db, fetch, secrets }),
  concurrency = SCAN_CONCURRENCY,
  log = () => {},
}: {
  db: Database;
  fetch: typeof globalThis.fetch;
  secrets: SecretBox;
  lookup?: LookupService;
  concurrency?: number;
  log?: (message: string, error: unknown) => void;
}): ScanWorker {
  const active = new Set<string>();
  const inflight = new Set<Promise<void>>();
  let pumping = false;
  let again = false;
  let stopped = false;
  let timer: ReturnType<typeof setInterval> | undefined;

  const keyOf = (scan: Pick<ScanRow, "workspaceId" | "code">) => `${scan.workspaceId}:${scan.code}`;

  /** The oldest waiting scan whose code is not being processed, marked as processing. */
  async function claim(): Promise<ScanRow | undefined> {
    const waiting = await db
      .select()
      .from(scans)
      .where(eq(scans.status, "waiting"))
      .orderBy(asc(scans.createdAt), asc(scans.id))
      .limit(CLAIM_WINDOW);
    for (const scan of waiting) {
      if (active.has(keyOf(scan))) continue;
      const [claimed] = await db
        .update(scans)
        .set({ status: "processing" })
        .where(and(eq(scans.id, scan.id), eq(scans.status, "waiting")))
        .returning();
      if (claimed) return claimed;
    }
    return undefined;
  }

  async function finish(scan: ScanRow, outcome: Outcome) {
    const final = outcome.status === "added";
    await db
      .update(scans)
      .set({
        status: outcome.status,
        editionId: outcome.editionId ?? null,
        copyId: outcome.copyId ?? null,
        createdEdition: outcome.createdEdition ?? false,
        title: outcome.title ?? null,
        detail: outcome.detail ?? null,
        candidates: outcome.candidates ?? null,
        finishedAt: final ? new Date() : null,
      })
      .where(eq(scans.id, scan.id));
  }

  async function existingEdition(scan: ScanRow) {
    const [row] = await db
      .select({ id: editions.id, title: editions.title })
      .from(editions)
      .where(and(eq(editions.workspaceId, scan.workspaceId), eq(editions.barcode, scan.code)));
    return row;
  }

  const existsOutcome = (row: { id: string; title: string }): Outcome => ({
    status: "exists",
    editionId: row.id,
    title: row.title,
  });

  async function decide(scan: ScanRow): Promise<Outcome> {
    const existing = await existingEdition(scan);
    if (existing) return existsOutcome(existing);
    const located = await lookup.locate(
      scan.workspaceId,
      scan.code,
      scanTypeSchema.catch("auto").parse(scan.mediaType),
    );
    if (located.kind === "none") {
      const errors = located.outcomes.filter((o) => o.status === "error");
      if (errors.length > 0 && errors.length === located.outcomes.length)
        return {
          status: "unreachable",
          detail: errors.map((o) => `${o.id}: ${o.status === "error" ? o.message : ""}`).join("; "),
        };
      return { status: "no_data" };
    }
    if (located.kind === "ambiguous")
      return {
        status: "ambiguous",
        candidates: { items: located.candidates, total: located.total },
      };

    const added = await addEditionFromResult({
      db,
      lookup,
      scan,
      type: located.type,
      result: located.result,
    });
    if (added.status === "no_data") return { status: "no_data" };
    if (added.status === "exists")
      return existsOutcome({ id: added.editionId, title: added.title });
    return {
      status: "added",
      editionId: added.editionId,
      copyId: added.copyId,
      createdEdition: true,
      title: added.title,
    };
  }

  async function process(scan: ScanRow) {
    try {
      await finish(scan, await decide(scan));
    } catch (error) {
      log("scan failed", error);
      // Unexpected: it may work later, so it waits in the queue like unreachable sources.
      await finish(scan, {
        status: "unreachable",
        detail: error instanceof Error ? error.message.slice(0, 200) : "Unexpected error",
      });
    }
  }

  async function pump() {
    while (!stopped && active.size < concurrency) {
      const scan = await claim();
      if (!scan) return;
      const key = keyOf(scan);
      active.add(key);
      const run: Promise<void> = process(scan)
        .catch((error) => log("scan could not be saved", error))
        .finally(() => {
          active.delete(key);
          inflight.delete(run);
          kick();
        });
      inflight.add(run);
    }
  }

  function kick() {
    if (stopped) return;
    if (pumping) {
      again = true;
      return;
    }
    pumping = true;
    pump()
      .catch((error) => log("scan worker failed", error))
      .finally(() => {
        pumping = false;
        if (again) {
          again = false;
          kick();
        }
      });
  }

  async function idle() {
    while (pumping || inflight.size > 0) await new Promise((resolve) => setTimeout(resolve, 5));
  }

  async function cleanup() {
    const cutoff = new Date(Date.now() - SCAN_RETENTION_DAYS * 24 * 60 * 60 * 1000);
    await db.delete(scans).where(and(isNotNull(scans.finishedAt), lt(scans.finishedAt, cutoff)));
  }

  return {
    kick,
    idle,
    async start() {
      stopped = false;
      // What the last run left half done goes again, in its original order.
      await db.update(scans).set({ status: "waiting" }).where(eq(scans.status, "processing"));
      await cleanup().catch((error) => log("scan cleanup failed", error));
      timer = setInterval(
        () => void cleanup().catch((error) => log("scan cleanup failed", error)),
        CLEANUP_INTERVAL_MS,
      );
      timer.unref();
      kick();
    },
    async stop() {
      stopped = true;
      if (timer) clearInterval(timer);
      await idle();
    },
  };
}
