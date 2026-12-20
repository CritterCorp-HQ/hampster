/**
 * Loads the demo data set (dataset.ts) into an empty instance. Everything goes through the API,
 * so the data obeys the same rules as data a person enters. Only what the API cannot do (e.g.
 * state an import or a background job would leave) is written directly through `db`.
 */
import { SINGLE_PERSON_MODE } from "@hampster/core";
import { and, eq } from "drizzle-orm";
import sharp from "sharp";
import type { Database } from "../db/client.ts";
import { editions, scans, users } from "../db/schema.ts";
import type { DemoDataset, DemoMedia, DemoWish, DemoWorkspace } from "./dataset.ts";

/** What the seed needs from a client: requests to `/api/…` with a session. */
export interface ApiClient {
  request(method: string, path: string, body?: unknown): Promise<Response>;
}

interface FetchApp {
  request(
    input: string,
    init: RequestInit,
    env: { incoming: { socket: { remoteAddress: string } } },
  ): Response | Promise<Response>;
}

/** A browser-like client with a cookie jar that talks to the app in-process (no HTTP server). */
export class InProcessClient implements ApiClient {
  readonly #app: FetchApp;
  readonly #origin: string;
  readonly #cookies = new Map<string, string>();

  constructor(app: FetchApp, appUrl: string) {
    this.#app = app;
    this.#origin = new URL(appUrl).origin;
  }

  async request(method: string, path: string, body?: unknown): Promise<Response> {
    const headers: Record<string, string> = { origin: this.#origin };
    if (body !== undefined) headers["content-type"] = "application/json";
    if (this.#cookies.size > 0) {
      headers.cookie = [...this.#cookies].map(([k, v]) => `${k}=${v}`).join("; ");
    }
    const res = await this.#app.request(
      `/api${path}`,
      { method, headers, ...(body !== undefined && { body: JSON.stringify(body) }) },
      { incoming: { socket: { remoteAddress: "127.0.0.1" } } },
    );
    for (const line of res.headers.getSetCookie()) {
      const [pair = ""] = line.split(";");
      const eq = pair.indexOf("=");
      const value = pair.slice(eq + 1);
      if (value === "") this.#cookies.delete(pair.slice(0, eq));
      else this.#cookies.set(pair.slice(0, eq), value);
    }
    return res;
  }
}

async function call<T = Record<string, unknown>>(
  client: ApiClient,
  method: string,
  path: string,
  body?: unknown,
): Promise<T> {
  const res = await client.request(method, path, body);
  if (!res.ok) {
    throw new Error(
      `demo seed: ${method} ${path} → ${res.status} ${await res.text()}\n${JSON.stringify(body)}`,
    );
  }
  return (await res.json()) as T;
}

export interface SeedSummary {
  workspaces: number;
  editions: number;
}

export async function seedDemo({
  setupToken,
  db,
  client,
  dataset,
  today,
  log = () => {},
  singlePerson = SINGLE_PERSON_MODE,
}: {
  setupToken: string;
  db: Database;
  /** A fresh, logged-out client per call (owner, partner). */
  client: () => ApiClient;
  dataset: DemoDataset;
  today: string;
  log?: (message: string) => void;
  /** Single-person mode: only the owner and the main workspace (docs/platform.md). */
  singlePerson?: boolean;
}): Promise<SeedSummary> {
  const owner = client();
  await call(owner, "POST", "/auth/sign-up/email", { ...dataset.owner, setupToken });

  if (singlePerson) {
    // The account's workspace exists as soon as the app asks for it; the demo names it.
    const me = await call<{ workspaces: { id: string }[] }>(owner, "GET", "/me");
    const own = me.workspaces[0];
    if (!own) throw new Error("demo seed: no workspace in single-person mode");
    await call(owner, "PATCH", `/workspaces/${own.id}`, { name: dataset.main.name });
    const count = await seedWorkspace({
      db,
      client: owner,
      id: own.id,
      workspace: dataset.main,
      today,
      log,
    });
    await seedWishes(owner, own.id, dataset.main.wishes ?? [], dataset);
    return { workspaces: 1, editions: count };
  }

  const main = await createWorkspace(owner, dataset.main);
  const mainEditions = await seedWorkspace({
    db,
    client: owner,
    id: main.id,
    workspace: dataset.main,
    today,
    log,
  });
  const second = await createWorkspace(owner, dataset.second);
  const secondEditions = await seedWorkspace({
    db,
    client: owner,
    id: second.id,
    workspace: dataset.second,
    today,
    log,
  });

  const invite = await call<{ url: string }>(owner, "POST", `/workspaces/${main.id}/invitations`, {
    role: "editor",
  });
  await call(client(), "POST", `/invitations/${invite.url.split("/").pop()}/sign-up`, {
    ...dataset.partner,
  });
  await call(owner, "POST", `/workspaces/${main.id}/invitations`, dataset.invitation);

  // After the partner joined, so a wish can say who wants it.
  await seedWishes(owner, main.id, dataset.main.wishes ?? [], dataset);
  await seedWishes(owner, second.id, dataset.second.wishes ?? [], dataset);

  return { workspaces: 2, editions: mainEditions + secondEditions };
}

function createWorkspace(client: ApiClient, workspace: DemoWorkspace): Promise<{ id: string }> {
  return call<{ id: string }>(client, "POST", "/workspaces", { name: workspace.name });
}

/** Loads the media and the queue of one workspace (`id`); returns the number of editions. */
async function seedWorkspace({
  db,
  client,
  id,
  workspace,
  log,
}: {
  db: Database;
  client: ApiClient;
  id: string;
  workspace: DemoWorkspace;
  today: string;
  log: (message: string) => void;
}): Promise<number> {
  log(`workspace ${workspace.name}`);
  for (const media of workspace.media) await seedMedia(client, id, media);
  await seedQueue(db, id, workspace);
  return workspace.media.length;
}

async function seedMedia(client: ApiClient, workspaceId: string, media: DemoMedia) {
  const [first = {}, ...more] = media.copies;
  const base = `/workspaces/${workspaceId}/editions`;
  const { id } = await call<{ id: string }>(client, "POST", base, {
    edition: media.edition,
    copy: first,
  });
  for (const copy of more) await call(client, "POST", `${base}/${id}/copies`, copy);
  if (media.cover) {
    const data = await placeholderCover(media);
    await call(client, "PUT", `${base}/${id}/cover`, { data: data.toString("base64") });
  }
}

/** The wishlist of a workspace; `wantedBy` names a person of the data set. */
async function seedWishes(
  client: ApiClient,
  workspaceId: string,
  wishes: DemoWish[],
  dataset: DemoDataset,
) {
  if (wishes.length === 0) return;
  const members = await call<{ userId: string; name: string }[]>(
    client,
    "GET",
    `/workspaces/${workspaceId}/members`,
  );
  const person = (who: DemoWish["wantedBy"]) =>
    who ? members.find((m) => m.name === dataset[who].name)?.userId : undefined;
  for (const { edition, priority, note, wantedBy, cover } of wishes) {
    const { id } = await call<{ id: string }>(client, "POST", `/workspaces/${workspaceId}/wishes`, {
      edition,
      wish: { priority, note, wantedBy: person(wantedBy) },
    });
    if (cover) {
      const data = await placeholderCover({ edition, copies: [], cover });
      await call(client, "PUT", `/workspaces/${workspaceId}/editions/${id}/cover`, {
        data: data.toString("base64"),
      });
    }
  }
}

const escapeXml = (text: string) => text.replace(/[<>&"']/g, (char) => `&#${char.charCodeAt(0)};`);

/** Splits a title into lines of about `width` characters. */
function wrap(text: string, width: number): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(" ")) {
    if (line && line.length + word.length + 1 > width) {
      lines.push(line);
      line = word;
    } else line = line ? `${line} ${word}` : word;
  }
  if (line) lines.push(line);
  return lines;
}

/**
 * A plain generated cover (no real artwork in the demo): the colour, the title and the first
 * creator. Records get square covers, everything else upright ones.
 */
function placeholderCover({ edition, cover }: DemoMedia): Promise<Buffer> {
  const square = edition.type === "music";
  const width = 400;
  const height = square ? 400 : 600;
  const titleLines = wrap(edition.title, 16);
  const creator = edition.creators?.[0]?.name ?? "";
  const text = titleLines
    .map(
      (line, i) =>
        `<text x="32" y="${90 + i * 46}" font-size="38" font-weight="700">${escapeXml(line)}</text>`,
    )
    .join("");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
    <rect width="100%" height="100%" fill="${cover}"/>
    <rect x="16" y="16" width="${width - 32}" height="${height - 32}" fill="none" stroke="#ffffff" stroke-opacity="0.35" stroke-width="3"/>
    <g fill="#ffffff" font-family="Helvetica, Arial, sans-serif">${text}
      <text x="32" y="${height - 44}" font-size="24" fill-opacity="0.85">${escapeXml(creator)}</text>
    </g>
  </svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}

/**
 * The queue "Zu klären" as the background worker leaves it: one entry per case. Written directly,
 * because the demo makes no outgoing requests and so cannot let the worker produce them.
 */
async function seedQueue(db: Database, workspaceId: string, workspace: DemoWorkspace) {
  if (!workspace.queue?.length) return;
  const [owner] = await db.select({ id: users.id }).from(users).orderBy(users.createdAt).limit(1);
  const now = Date.now();
  for (const entry of workspace.queue) {
    const [existing] = entry.existing
      ? await db
          .select({ id: editions.id, title: editions.title })
          .from(editions)
          .where(and(eq(editions.workspaceId, workspaceId), eq(editions.barcode, entry.existing)))
      : [];
    await db.insert(scans).values({
      workspaceId,
      createdBy: owner?.id ?? null,
      code: entry.code,
      condition: entry.condition ?? null,
      status: entry.status,
      editionId: existing?.id ?? null,
      title: existing?.title ?? null,
      detail: entry.detail ?? null,
      createdAt: new Date(now - entry.minutesAgo * 60_000),
    });
  }
}
