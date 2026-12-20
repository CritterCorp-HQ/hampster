/**
 * `/api/workspaces/:workspaceId/…`: metadata from external sources (HAM-2, ADR 0105): the ISBN
 * lookup of "Medium hinzufügen", the refresh of an edition and the collection's data sources.
 *
 * Roles: editors look up and refresh; only owners switch sources on and off.
 */
import {
  compareCover,
  compareWithSource,
  detailsOfValues,
  type Edition,
  editionInputSchema,
  FORMATS,
  normalizeBarcode,
  type ReleaseIds,
  releaseIdsSchema,
  SOURCE_IDS,
  SOURCES_OF_TYPE,
  SOURCES_WITH_CREDENTIALS,
  type SourcedType,
  type SourceValues,
  scanTypeSchema,
  sourceValuesSchema,
  VALUE_FIELDS,
  valuesOfEdition,
} from "@hampster/core";
import { and, eq } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import type { authMiddleware, SessionEnv } from "../auth/middleware.ts";
import type { Database } from "../db/client.ts";
import { dataSources, editionCovers, editionSnapshots, editions } from "../db/schema.ts";
import type { LookupResult } from "../integrations/lookup.ts";
import { isUuid } from "../lib/uuid.ts";
import { jsonBody } from "../lib/validate.ts";
import { MAX_COVER_BYTES, processCover, UnsupportedImageError } from "./covers.ts";
import { editionRow } from "./edition-row.ts";
import { isIsbn, type Located, type LookupService } from "./lookup-service.ts";
import { copyCount } from "./wishes.ts";

const sourceId = z.enum(SOURCE_IDS);
const credentialSource = z.enum(SOURCES_WITH_CREDENTIALS);
const MAX_RAW = 400_000;

/** What a lookup hands the form and the form hands back on save (ADR 0105). */
export const snapshotInput = z.object({
  barcode: z.string().max(13).nullable(),
  sources: z.array(sourceId).max(SOURCE_IDS.length),
  fetchedAt: z.iso.datetime(),
  values: sourceValuesSchema,
  raw: z.partialRecord(sourceId, z.string().max(MAX_RAW)).default({}),
  coverSourceHash: z.string().max(64).nullable(),
  /** The sources' release IDs (records); a refresh asks for these before the barcode. */
  releaseIds: releaseIdsSchema.default({}),
});
export type SnapshotInput = z.infer<typeof snapshotInput>;

const lookupInput = z.object({
  code: z.string().max(40),
  /** The type choice (ADR 0107); `auto` routes by the code. */
  type: scanTypeSchema.default("auto"),
});
const releaseInput = z.object({
  /** Missing for a release found by a search without barcode. */
  code: z.string().max(40).nullish(),
  releaseIds: releaseIdsSchema,
  /** Films are looked up by their code and the TMDb ID; records and books by their release IDs. */
  type: z.enum(["music", "film", "book"]).default("music"),
});
const searchInput = z.discriminatedUnion("type", [
  z
    .object({
      type: z.literal("music").default("music"),
      catalogueNumber: z.string().trim().max(100).optional(),
      text: z.string().trim().max(200).optional(),
    })
    .refine((query) => Boolean(query.catalogueNumber || query.text)),
  z.object({
    type: z.literal("film"),
    title: z.string().trim().min(1).max(200),
    year: z.number().int().min(1800).max(2999).optional(),
  }),
  z.object({
    type: z.literal("book"),
    title: z.string().trim().min(1).max(200),
    author: z.string().trim().max(200).optional(),
  }),
]);
const refreshInput = z.object({ releaseIds: releaseIdsSchema.optional() });
const coverInput = z.object({
  data: z.string().max(Math.ceil((MAX_COVER_BYTES * 4) / 3) + 4),
  sourceHash: z.string().max(64),
});
const applyInput = z.object({
  /** The values of the selected fields, by field. */
  fields: sourceValuesSchema.partial(),
  snapshot: snapshotInput,
  cover: coverInput.optional(),
});

const notFound = { error: "not_found" as const };

export function lookupRoutes({
  db,
  mw: { requireSession, requireWorkspaceRole },
  lookup: {
    sourceRows,
    locate,
    locateById,
    toSnapshot,
    tokens,
    search,
    markOwned,
    checkCredentials,
    setCredentials,
  },
}: {
  db: Database;
  mw: ReturnType<typeof authMiddleware>;
  lookup: LookupService;
}) {
  const coverPayload = (result: LookupResult) =>
    result.cover
      ? {
          data: Buffer.from(result.cover.image).toString("base64"),
          hash: result.cover.hash,
          source: result.cover.source,
        }
      : null;

  /** The settings' list: the credentials only as a masked hint (the last four characters). */
  async function sourcesView(workspaceId: string) {
    const [rows, opened] = await Promise.all([sourceRows(workspaceId), tokens(workspaceId)]);
    return rows.map((row) => {
      const token = opened[row.id];
      return { ...row, tokenHint: token ? `••••${token.slice(-4)}` : null };
    });
  }

  function baseOf(result: LookupResult) {
    const snapshot = toSnapshot(result, new Date());
    return snapshot
      ? { values: result.values, cover: coverPayload(result), snapshot, outcomes: result.outcomes }
      : null;
  }

  /** What a lookup answers the form with. */
  async function payload(workspaceId: string, barcode: string | null, located: Located) {
    if (located.kind === "found") {
      const snapshot = toSnapshot(located.result, new Date());
      if (snapshot)
        return {
          status: "found" as const,
          barcode,
          type: located.type,
          values: located.result.values,
          outcomes: located.result.outcomes,
          cover: coverPayload(located.result),
          snapshot,
        };
    }
    if (located.kind === "ambiguous")
      return {
        status: "ambiguous" as const,
        barcode,
        type: located.type,
        candidates: await markOwned(workspaceId, located.candidates),
        total: located.total,
        outcomes: located.outcomes,
        // Films: the retail title's values fill the form while the person picks ("Keiner davon").
        base: located.base ? baseOf(located.base) : null,
      };
    return {
      status: "not_found" as const,
      barcode,
      outcomes: located.kind === "none" ? located.outcomes : located.result.outcomes,
      /** No source is on for the type: the form opens with the barcode only. */
      unsupported: located.kind === "none" && located.noSources,
    };
  }

  async function findEdition(workspaceId: string, editionId: string) {
    if (!isUuid(editionId)) return undefined;
    const [row] = await db
      .select()
      .from(editions)
      .where(and(eq(editions.id, editionId), eq(editions.workspaceId, workspaceId)));
    return row;
  }

  return (
    new Hono<SessionEnv>()
      .use("*", requireSession)

      // --- The lookup of "Medium hinzufügen" ----------------------------------------------------
      .post(
        "/:workspaceId/lookup",
        requireWorkspaceRole("editor"),
        jsonBody(lookupInput),
        async (c) => {
          const workspaceId = c.get("workspace").id;
          const { code, type } = c.req.valid("json");
          const barcode = normalizeBarcode(code);
          if (barcode === null) return c.json({ error: "invalid_barcode" as const }, 400);

          const [existing] = await db
            .select({
              id: editions.id,
              title: editions.title,
              copies: copyCount,
            })
            .from(editions)
            .where(and(eq(editions.workspaceId, workspaceId), eq(editions.barcode, barcode)));
          if (existing)
            return c.json({
              status: "exists" as const,
              barcode,
              editionId: existing.id,
              title: existing.title,
              // Owned (n copies) or only wished for (HAM-6).
              copies: existing.copies,
            });
          return c.json(
            await payload(workspaceId, barcode, await locate(workspaceId, barcode, type)),
          );
        },
      )
      // A release the person picked from a candidate list.
      .post(
        "/:workspaceId/lookup/release",
        requireWorkspaceRole("editor"),
        jsonBody(releaseInput),
        async (c) => {
          const { code, releaseIds, type } = c.req.valid("json");
          const barcode = code ? normalizeBarcode(code) : null;
          if (code && barcode === null) return c.json({ error: "invalid_barcode" as const }, 400);
          const workspaceId = c.get("workspace").id;
          const located = await locateById(workspaceId, barcode, releaseIds, type);
          return c.json(await payload(workspaceId, barcode, located));
        },
      )
      // The search without barcode: records by catalogue number or artist / title, films and books
      // by title.
      .post(
        "/:workspaceId/lookup/search",
        requireWorkspaceRole("editor"),
        jsonBody(searchInput),
        async (c) => {
          const workspaceId = c.get("workspace").id;
          const found = await search(workspaceId, c.req.valid("json"));
          return c.json({
            candidates: await markOwned(workspaceId, found.candidates),
            total: found.total,
            outcomes: found.outcomes,
            unsupported: found.noSources,
          });
        },
      )

      // --- Refresh an edition from its sources -----------------------------------------------
      // Preview: what differs, which fields are preselected. Nothing is written but the status.
      .post(
        "/:workspaceId/editions/:editionId/refresh",
        requireWorkspaceRole("editor"),
        async (c) => {
          const workspaceId = c.get("workspace").id;
          const edition = await findEdition(workspaceId, c.req.param("editionId"));
          if (!edition) return c.json(notFound, 404);
          const type = edition.type;
          const barcode = edition.barcode;

          const [stored] = await db
            .select()
            .from(editionSnapshots)
            .where(eq(editionSnapshots.editionId, edition.id));
          const [cover] = await db
            .select({ hash: editionCovers.hash })
            .from(editionCovers)
            .where(eq(editionCovers.editionId, edition.id));
          const old = stored && stored.barcode === barcode ? stored : null;

          // The release IDs (picked now, else remembered in the snapshot) before the barcode.
          const body = refreshInput.safeParse(await c.req.json().catch(() => ({})));
          const ids: ReleaseIds = body.success
            ? (body.data.releaseIds ?? (old?.releaseIds as ReleaseIds | undefined) ?? {})
            : {};
          // A record without barcode and release IDs can only be found through the search.
          // Records are found again by their release IDs, films by the TMDb ID, books without
          // ISBN by the IDs of their sources.
          const known =
            (type === "music" && Object.keys(ids).length > 0) ||
            (type === "film" && Boolean(ids.tmdb)) ||
            (type === "book" &&
              !(barcode && isIsbn(barcode)) &&
              SOURCES_OF_TYPE.book.some((source) => ids[source]));
          if (
            !known &&
            !(
              barcode &&
              (type === "music" || type === "film" || (type === "book" && isIsbn(barcode)))
            )
          )
            return c.json({ error: "no_barcode" as const }, 400);
          const located: Located = known
            ? await locateById(workspaceId, barcode, ids, type as SourcedType)
            : await locate(workspaceId, barcode as string, type as SourcedType);
          if (located.kind === "ambiguous")
            return c.json({
              status: "ambiguous" as const,
              candidates: await markOwned(workspaceId, located.candidates),
              total: located.total,
              outcomes: located.outcomes,
            });
          if (located.kind === "none")
            return c.json({ status: "no_data" as const, outcomes: located.outcomes });
          const result = located.result;
          const snapshot = toSnapshot(result, new Date());
          if (!snapshot) return c.json({ status: "no_data" as const, outcomes: result.outcomes });

          const differences = compareWithSource(
            valuesOfEdition(edition),
            result.values,
            old ? (old.values as unknown as SourceValues) : null,
          );
          const coverState = compareCover(
            cover?.hash ?? null,
            result.cover?.hash ?? null,
            old ? { source: old.coverSourceHash, stored: old.coverStoredHash } : null,
          );
          const sourceCover = coverPayload(result);
          return c.json({
            status:
              differences.length === 0 && !coverState.offered
                ? ("current" as const)
                : ("differences" as const),
            outcomes: result.outcomes,
            differences,
            cover: coverState.offered && sourceCover ? { ...coverState, ...sourceCover } : null,
            snapshot,
          });
        },
      )
      // Applies the selected fields (and cover) and replaces the snapshot.
      .post(
        "/:workspaceId/editions/:editionId/refresh/apply",
        requireWorkspaceRole("editor"),
        jsonBody(applyInput),
        async (c) => {
          const workspaceId = c.get("workspace").id;
          const edition = await findEdition(workspaceId, c.req.param("editionId"));
          if (!edition) return c.json(notFound, 404);
          const { fields, snapshot, cover } = c.req.valid("json");
          if (snapshot.barcode !== edition.barcode)
            return c.json({ error: "barcode_changed" as const }, 409);

          const current = valuesOfEdition(edition);
          const next: SourceValues = { ...current };
          for (const field of VALUE_FIELDS) {
            if (field in fields)
              (next as unknown as Record<string, unknown>)[field] = fields[field];
          }
          const type = edition.type as keyof typeof FORMATS;
          const formats = FORMATS[type] as readonly string[];
          const parsed = editionInputSchema.safeParse({
            type: edition.type,
            format: next.format && formats.includes(next.format) ? next.format : edition.format,
            title: next.title ?? edition.title,
            subtitle: next.subtitle,
            creators: next.creators,
            year: next.year,
            publisher: next.publisher,
            language: next.language,
            barcode: edition.barcode,
            note: edition.note,
            sortTitle: edition.sortTitle,
            details: { ...edition.details, ...detailsOfValues(type, next) },
          });
          if (!parsed.success) return c.json({ error: "invalid_request" as const }, 400);

          let processed: Awaited<ReturnType<typeof processCover>> | undefined;
          if (cover) {
            try {
              processed = await processCover(Buffer.from(cover.data, "base64"));
            } catch (error) {
              if (error instanceof UnsupportedImageError)
                return c.json({ error: "unsupported_image" as const }, 415);
              throw error;
            }
          }

          await db.transaction(async (tx) => {
            await tx
              .update(editions)
              .set(editionRow(parsed.data as Edition))
              .where(eq(editions.id, edition.id));
            if (processed)
              await tx
                .insert(editionCovers)
                .values({ editionId: edition.id, ...processed })
                .onConflictDoUpdate({ target: editionCovers.editionId, set: processed });
            // Without a new cover the stored hash stays, so an uploaded cover keeps counting as corrected.
            const [old] = await tx
              .select()
              .from(editionSnapshots)
              .where(eq(editionSnapshots.editionId, edition.id));
            const row = {
              barcode: snapshot.barcode,
              sources: snapshot.sources,
              fetchedAt: new Date(snapshot.fetchedAt),
              values: snapshot.values as unknown as Record<string, unknown>,
              raw: snapshot.raw as Record<string, string>,
              coverSourceHash: snapshot.coverSourceHash,
              releaseIds: snapshot.releaseIds,
              coverStoredHash: processed ? processed.hash : (old?.coverStoredHash ?? null),
            };
            await tx
              .insert(editionSnapshots)
              .values({ editionId: edition.id, ...row })
              .onConflictDoUpdate({ target: editionSnapshots.editionId, set: row });
          });
          return c.json({ id: edition.id });
        },
      )

      // --- The collection's data sources (owners) ---------------------------------------------
      .get("/:workspaceId/data-sources", requireWorkspaceRole("owner"), async (c) =>
        c.json({ sources: await sourcesView(c.get("workspace").id) }),
      )
      .put(
        "/:workspaceId/data-sources/:source",
        requireWorkspaceRole("owner"),
        jsonBody(z.object({ enabled: z.boolean() })),
        async (c) => {
          const source = sourceId.safeParse(c.req.param("source"));
          if (!source.success) return c.json(notFound, 404);
          const workspaceId = c.get("workspace").id;
          const { enabled } = c.req.valid("json");
          await db
            .insert(dataSources)
            .values({ workspaceId, source: source.data, enabled })
            .onConflictDoUpdate({
              target: [dataSources.workspaceId, dataSources.source],
              set: { enabled },
            });
          return c.json({ sources: await sourcesView(workspaceId) });
        },
      )
      // Source credentials (a token): tested with a request, stored sealed, never sent back.
      .put(
        "/:workspaceId/data-sources/:source/credentials",
        requireWorkspaceRole("owner"),
        jsonBody(z.object({ token: z.string().trim().min(1).max(300) })),
        async (c) => {
          const source = credentialSource.safeParse(c.req.param("source"));
          if (!source.success) return c.json(notFound, 404);
          const workspaceId = c.get("workspace").id;
          const { token } = c.req.valid("json");
          const verdict = await checkCredentials(source.data, token);
          if (verdict === "invalid") return c.json({ error: "invalid_credentials" as const }, 400);
          if (verdict === "unreachable") return c.json({ error: "unreachable" as const }, 502);
          await setCredentials(workspaceId, source.data, token);
          return c.json({ sources: await sourcesView(workspaceId) });
        },
      )
      .delete(
        "/:workspaceId/data-sources/:source/credentials",
        requireWorkspaceRole("owner"),
        async (c) => {
          const source = credentialSource.safeParse(c.req.param("source"));
          if (!source.success) return c.json(notFound, 404);
          const workspaceId = c.get("workspace").id;
          await setCredentials(workspaceId, source.data, null);
          return c.json({ sources: await sourcesView(workspaceId) });
        },
      )
  );
}
