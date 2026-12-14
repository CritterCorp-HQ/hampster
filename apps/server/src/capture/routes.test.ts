import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  copies,
  dataSources,
  editionCovers,
  editionSnapshots,
  editions,
  scans,
} from "../db/schema.ts";
import { createFakeSources, GOOD_TMDB_KEY, GOOD_TOKEN } from "../test/fake-sources.ts";
import { createTestDatabase } from "../test/harness.ts";
import { createWorld, json, type World } from "../test/world.ts";

let database: Awaited<ReturnType<typeof createTestDatabase>>;
let sources: Awaited<ReturnType<typeof createFakeSources>>;
let world: World;
beforeAll(async () => {
  database = await createTestDatabase();
  sources = await createFakeSources();
});
afterAll(() => database.close());
beforeEach(async () => {
  sources.state.behaviour = {};
  sources.state.requests = [];
  await database.reset();
  world = await createWorld(database, { fetch: sources.fetch });
});

const LOTR = "9783608939811";
const MORT = "9780552131063";
const HARRY = "9780747532699";
const UNKNOWN_ISBN = "9781234567897";
const FILM_EAN = "5051889004578";

interface Item {
  id: string;
  code: string;
  status: string;
  title: string | null;
  editionId: string | null;
  cover: string | null;
  detail: string | null;
  condition: string | null;
  acquiredOn: string | null;
}

const base = () => `/workspaces/${world.home}`;
const scan = async (code: string, extra: Record<string, unknown> = {}) => {
  const res = await world.editor.post(`${base()}/scans`, { code, ...extra });
  return { res, body: await json<{ id: string; code: string }>(res) };
};
const get = async (path: string) =>
  json<{ items: Item[]; total: number }>(await world.editor.get(`${base()}${path}`));
const statusOf = async (id: string) =>
  (await json<Item>(await world.editor.get(`${base()}/scans/${id}`))).status;
const countOf = async (table: typeof editions | typeof copies) =>
  (await database.db.select().from(table)).length;

describe("posting a scan", () => {
  it("answers at once and adds the book with cover, snapshot and the copy defaults", async () => {
    const { res, body } = await scan("978-3-608-93981-1", {
      condition: "good",
      acquiredOn: "2026-12-01",
    });
    expect(res.status).toBe(201);
    expect(body.code).toBe(LOTR);
    await world.scanWorker.idle();

    const { items } = await get("/scans");
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      status: "added",
      title: "Der Herr der Ringe Teil 1. Die Gefährten",
      condition: "good",
      acquiredOn: "2026-12-01",
    });
    expect(items[0]?.cover).toBeTruthy();
    const [copy] = await database.db.select().from(copies);
    expect(copy).toMatchObject({ condition: "good", acquiredOn: "2026-12-01" });
    expect(await database.db.select().from(editionCovers)).toHaveLength(1);

    const detail = await json<{ source: { sources: string[] } | null }>(
      await world.editor.get(`${base()}/editions/${items[0]?.editionId}`),
    );
    expect(detail.source?.sources).toContain("dnb");
  });

  it("rejects an invalid code without storing it", async () => {
    const { res } = await scan("9783608939812");
    expect(res.status).toBe(400);
    expect(await database.db.select().from(scans)).toHaveLength(0);
  });

  it("keeps viewers and outsiders out of capture and queue", async () => {
    // A viewer is a member without the role; an outsider doesn't even learn the collection exists.
    for (const [person, status] of [
      [world.viewer, 403],
      [world.outsider, 404],
    ] as const) {
      expect((await person.post(`${base()}/scans`, { code: LOTR })).status).toBe(status);
      expect((await person.get(`${base()}/scans`)).status).toBe(status);
      expect((await person.get(`${base()}/scans/queue`)).status).toBe(status);
    }
    expect((await world.owner.post(`${base()}/scans`, { code: MORT })).status).toBe(201);
  });
});

describe("what ends in the queue", () => {
  it("puts an ISBN nobody knows, a non-ISBN EAN and disabled sources into 'no data'", async () => {
    await scan(UNKNOWN_ISBN);
    await scan(FILM_EAN);
    await world.scanWorker.idle();
    expect((await get("/scans")).items.map((i) => i.status)).toEqual(["no_data", "no_data"]);
    expect(await countOf(editions)).toBe(0);

    for (const source of ["dnb", "open-library", "google-books"])
      await world.owner.put(`${base()}/data-sources/${source}`, { enabled: false });
    sources.state.requests = [];
    await scan(MORT);
    await world.scanWorker.idle();
    expect((await get("/scans/queue")).items.at(-1)?.status).toBe("no_data");
    expect(sources.state.requests).toEqual([]);
  });

  it("puts a barcode that is already in the collection into the queue, never a second copy", async () => {
    await scan(MORT);
    await world.scanWorker.idle();
    await scan(MORT);
    await world.scanWorker.idle();
    const queue = await get("/scans/queue");
    expect(queue.items).toMatchObject([{ status: "exists", title: "Mort" }]);
    expect(await countOf(copies)).toBe(1);
  });

  it("puts a lookup in which every source failed into the queue as unreachable", async () => {
    sources.state.behaviour = { dnb: "timeout", "open-library": "429", "google-books": "429" };
    await scan(MORT);
    await world.scanWorker.idle();
    const [entry] = (await get("/scans/queue")).items;
    expect(entry?.status).toBe("unreachable");
    expect(entry?.detail).toContain("Timeout");

    sources.state.behaviour = {};
    const retry = await world.editor.post(`${base()}/scans/${entry?.id}/retry`);
    expect(retry.status).toBe(200);
    await world.scanWorker.idle();
    expect(await statusOf(entry?.id ?? "")).toBe("added");
    expect((await get("/scans/queue")).total).toBe(0);
  });

  it("still adds the book when only some sources fail", async () => {
    sources.state.behaviour = { dnb: "timeout" };
    await scan(MORT);
    await world.scanWorker.idle();
    expect((await get("/scans")).items[0]?.status).toBe("added");
  });

  it("shows the whole collection's queue, but only one's own last scans", async () => {
    await scan(UNKNOWN_ISBN);
    await world.owner.post(`${base()}/scans`, { code: FILM_EAN });
    await world.scanWorker.idle();
    expect((await get("/scans/queue")).total).toBe(2);
    expect((await get("/scans")).items).toHaveLength(1);
  });

  it("starts the last scans empty after a pause of four hours", async () => {
    const { body } = await scan(MORT);
    await world.scanWorker.idle();
    await database.db
      .update(scans)
      .set({ createdAt: new Date(Date.now() - 5 * 60 * 60 * 1000) })
      .where(eq(scans.id, body.id));
    expect((await get("/scans")).items).toEqual([]);
  });
});

describe("resolving the queue", () => {
  it("'Noch ein Exemplar' adds a copy with the scan's defaults and resolves the entry", async () => {
    await scan(MORT);
    await world.scanWorker.idle();
    const { body } = await scan(MORT, { condition: "like_new" });
    await world.scanWorker.idle();
    const res = await world.editor.post(`${base()}/scans/${body.id}/copy`);
    expect(res.status).toBe(200);
    const all = await database.db.select().from(copies);
    expect(all).toHaveLength(2);
    expect(all.map((c) => c.condition ?? "").sort()).toEqual(["", "like_new"]);
    expect(await statusOf(body.id)).toBe("resolved");
    expect((await world.editor.post(`${base()}/scans/${body.id}/copy`)).status).toBe(409);
  });

  it("discards entries, and nothing else", async () => {
    const { body } = await scan(UNKNOWN_ISBN);
    const added = await scan(MORT);
    await world.scanWorker.idle();
    expect((await world.editor.post(`${base()}/scans/${body.id}/discard`)).status).toBe(200);
    expect(await statusOf(body.id)).toBe("discarded");
    expect((await world.editor.post(`${base()}/scans/${added.body.id}/discard`)).status).toBe(409);
  });

  it("resolves an entry with the edition that was added by hand", async () => {
    const { body } = await scan(UNKNOWN_ISBN);
    await world.scanWorker.idle();
    const created = await json<{ id: string }>(
      await world.editor.post(`${base()}/editions`, {
        edition: { type: "book", title: "By hand", barcode: UNKNOWN_ISBN },
        copy: {},
      }),
    );
    const res = await world.editor.post(`${base()}/scans/${body.id}/resolve`, {
      editionId: created.id,
    });
    expect(res.status).toBe(200);
    expect((await get("/scans/queue")).total).toBe(0);
    expect(await statusOf(body.id)).toBe("resolved");
  });

  it("does not resolve with an edition of another collection", async () => {
    const { body } = await scan(UNKNOWN_ISBN);
    await world.scanWorker.idle();
    const created = await json<{ id: string }>(
      await world.owner.post(`/workspaces/${world.other}/editions`, {
        edition: { type: "book", title: "Elsewhere" },
        copy: {},
      }),
    );
    const res = await world.editor.post(`${base()}/scans/${body.id}/resolve`, {
      editionId: created.id,
    });
    expect(res.status).toBe(404);
  });

  it("never reaches a scan of another collection", async () => {
    const { body } = await scan(UNKNOWN_ISBN);
    await world.scanWorker.idle();
    for (const action of ["discard", "retry", "copy", "undo"])
      expect(
        (await world.owner.post(`/workspaces/${world.other}/scans/${body.id}/${action}`)).status,
      ).toBe(404);
  });
});

describe("undo", () => {
  it("removes the copy and the edition this scan created", async () => {
    const { body } = await scan(LOTR);
    await world.scanWorker.idle();
    const res = await world.editor.post(`${base()}/scans/${body.id}/undo`);
    expect(await json(res)).toEqual({ editionDeleted: true });
    expect(await countOf(editions)).toBe(0);
    expect(await countOf(copies)).toBe(0);
    expect(await statusOf(body.id)).toBe("undone");
    expect((await world.editor.post(`${base()}/scans/${body.id}/undo`)).status).toBe(409);
  });

  it("keeps the edition when it has other copies", async () => {
    const { body } = await scan(LOTR);
    await world.scanWorker.idle();
    const [edition] = await database.db.select().from(editions);
    await world.editor.post(`${base()}/editions/${edition?.id}/copies`, {});
    const res = await world.editor.post(`${base()}/scans/${body.id}/undo`);
    expect(await json(res)).toEqual({ editionDeleted: false });
    expect(await countOf(editions)).toBe(1);
    expect(await countOf(copies)).toBe(1);
  });
});

describe("the worker", () => {
  /** An EAN-13 with a valid check digit. */
  const ean = (n: number) => {
    const body = `978${String(n).padStart(9, "0")}`;
    const sum = [...body].reduce((s, d, i) => s + Number(d) * (i % 2 === 0 ? 1 : 3), 0);
    return `${body}${(10 - (sum % 10)) % 10}`;
  };

  it("loses and duplicates nothing for 50 codes in a row", async () => {
    const codes: string[] = [];
    for (let i = 0; i < 50; i++) {
      codes.push(
        [LOTR, MORT, HARRY, UNKNOWN_ISBN, FILM_EAN, MORT, LOTR, ean(i + 100), ean(i + 200)][
          i % 9
        ] ?? LOTR,
      );
    }
    for (const code of codes) await scan(code);
    await world.scanWorker.idle();

    const all = await database.db.select().from(scans);
    expect(all).toHaveLength(50);
    expect(all.some((s) => s.status === "waiting" || s.status === "processing")).toBe(false);
    // Each known book exists once with one copy; everything else is in the queue.
    expect(await countOf(editions)).toBe(3);
    expect(await countOf(copies)).toBe(3);
    const added = all.filter((s) => s.status === "added");
    expect(added).toHaveLength(3);
    expect(
      all
        .filter((s) => s.status !== "added")
        .every((s) => ["no_data", "exists"].includes(s.status)),
    ).toBe(true);
    const books = new Set(codes.filter((c) => [LOTR, MORT, HARRY].includes(c)));
    expect(books.size).toBe(3);
    expect(all.filter((s) => s.status === "exists").length).toBe(
      codes.filter((c) => [LOTR, MORT, HARRY].includes(c)).length - 3,
    );
  });

  it("resumes scans a restart interrupted", async () => {
    const { body } = await scan(MORT);
    await world.scanWorker.idle();
    await database.db
      .update(scans)
      .set({ status: "processing", editionId: null, copyId: null })
      .where(eq(scans.id, body.id));
    await database.db.delete(editions);
    await world.scanWorker.start();
    await world.scanWorker.idle();
    expect(await statusOf(body.id)).toBe("added");
    await world.scanWorker.stop();
  });

  it("deletes finished scans after 30 days and keeps open queue entries", async () => {
    const old = new Date(Date.now() - 31 * 24 * 60 * 60 * 1000);
    const added = await scan(MORT);
    const queued = await scan(UNKNOWN_ISBN);
    await world.scanWorker.idle();
    await database.db
      .update(scans)
      .set({ createdAt: old, finishedAt: old })
      .where(eq(scans.id, added.body.id));
    await database.db.update(scans).set({ createdAt: old }).where(eq(scans.id, queued.body.id));
    await world.scanWorker.start();
    await world.scanWorker.stop();
    const left = await database.db.select({ id: scans.id }).from(scans);
    expect(left.map((s) => s.id)).toEqual([queued.body.id]);
  });

  it("reads the sources' switches per collection", async () => {
    await database.db
      .insert(dataSources)
      .values({ workspaceId: world.other, source: "dnb", enabled: false });
    await scan(MORT);
    await world.scanWorker.idle();
    expect((await get("/scans")).items[0]?.status).toBe("added");
  });
});

describe("data sources", () => {
  it("tells the capture screen when every source is switched off", async () => {
    expect(
      (await json<{ allSourcesDisabled: boolean }>(await world.editor.get(`${base()}/scans`)))
        .allSourcesDisabled,
    ).toBe(false);
    for (const source of [
      "dnb",
      "open-library",
      "google-books",
      "musicbrainz",
      "discogs",
      "upcitemdb",
      "tmdb",
    ])
      await world.owner.put(`${base()}/data-sources/${source}`, { enabled: false });
    expect(
      (await json<{ allSourcesDisabled: boolean }>(await world.editor.get(`${base()}/scans`)))
        .allSourcesDisabled,
    ).toBe(true);
  });
});

describe("records", () => {
  const ABBEY_ROAD = "6025479247712";
  const KIND_OF_BLUE = "0946382416216";
  const NEVERMIND = "7243855229254";

  const editionOf = async (id: string) =>
    json<{
      title: string;
      type: string;
      format: string | null;
      publisher: string | null;
      year: number | null;
      creators: { name: string; role: string }[];
      details: Record<string, unknown>;
    }>(await world.editor.get(`${base()}/editions/${id}`));

  it("adds a record with one release found by its barcode", async () => {
    await scan(ABBEY_ROAD);
    await world.scanWorker.idle();
    const [item] = (await get("/scans")).items;
    expect(item?.status).toBe("added");
    expect(item?.cover).toBeTruthy();
    expect(await editionOf(item?.editionId ?? "")).toMatchObject({
      title: "Abbey Road",
      type: "music",
      format: "lp",
      publisher: "Apple Records",
      year: 1969,
      creators: [{ name: "The Beatles", role: "artist" }],
      details: { catalogueNumber: "PCS 7088", country: "GB", discs: 1 },
    });
    const [snapshot] = await database.db.select().from(editionSnapshots);
    // MusicBrainz links the Discogs release; its ID is kept even without a Discogs token.
    expect(snapshot?.releaseIds).toEqual({
      musicbrainz: "11111111-1111-4111-8111-111111111111",
      discogs: "1234567",
    });
  });

  it("merges releases that are equal in everything we fill", async () => {
    await scan(NEVERMIND);
    await world.scanWorker.idle();
    expect((await get("/scans")).items[0]?.status).toBe("added");
  });

  it("lists several different releases and creates the picked one", async () => {
    await scan(KIND_OF_BLUE, { condition: "good" });
    await world.scanWorker.idle();
    const [entry] = (await get("/scans/queue")).items;
    expect(entry?.status).toBe("ambiguous");
    expect(await countOf(editions)).toBe(0);
    const candidates = (
      entry as unknown as {
        candidates: { total: number; items: { values: { catalogueNumber: string } }[] };
      }
    ).candidates;
    expect(candidates.total).toBe(2);
    expect(candidates.items.map((c) => c.values.catalogueNumber)).toEqual(["CK 64935", "CL 1355"]);

    const picked = await world.editor.post(`${base()}/scans/${entry?.id}/pick`, { index: 1 });
    expect(picked.status).toBe(200);
    const [edition] = await database.db.select().from(editions);
    expect(edition).toMatchObject({ title: "Kind of Blue", format: "lp", barcode: KIND_OF_BLUE });
    expect((await database.db.select().from(copies))[0]?.condition).toBe("good");
    expect((await database.db.select().from(editionSnapshots))[0]?.releaseIds).toEqual({
      musicbrainz: "33333333-3333-4333-8333-333333333333",
    });
    expect(await statusOf(entry?.id ?? "")).toBe("added");
    expect(
      (await world.editor.post(`${base()}/scans/${entry?.id}/pick`, { index: 0 })).status,
    ).toBe(409);
  });

  it("can discard an ambiguous entry and never guesses", async () => {
    await scan(KIND_OF_BLUE);
    await world.scanWorker.idle();
    const [entry] = (await get("/scans/queue")).items;
    expect(
      (await world.editor.post(`${base()}/scans/${entry?.id}/pick`, { index: 5 })).status,
    ).toBe(404);
    expect((await world.editor.post(`${base()}/scans/${entry?.id}/discard`)).status).toBe(200);
    expect(await countOf(editions)).toBe(0);
  });

  it("routes by the type choice: an ISBN goes to books on auto and to records when fixed", async () => {
    await scan(MORT);
    await world.scanWorker.idle();
    expect(sources.state.requests).not.toContain("musicbrainz.org");

    sources.state.requests = [];
    await scan(UNKNOWN_ISBN, { type: "music" });
    await world.scanWorker.idle();
    expect(sources.state.requests).toEqual(["musicbrainz.org"]);
    expect((await get("/scans")).items[0]?.status).toBe("no_data");
  });

  it("asks only the book sources when the type is a book, whatever the code", async () => {
    await scan(ABBEY_ROAD, { type: "book" });
    await world.scanWorker.idle();
    expect(sources.state.requests).not.toContain("musicbrainz.org");
  });

  it("puts a failing MusicBrainz into the queue as unreachable", async () => {
    sources.state.behaviour = { musicbrainz: "429", upcitemdb: "429" };
    await scan(ABBEY_ROAD);
    await world.scanWorker.idle();
    const [entry] = (await get("/scans/queue")).items;
    expect(entry?.status).toBe("unreachable");
    expect(entry?.detail).toContain("429");
  });

  it("refreshes a record by the release IDs of its snapshot", async () => {
    await scan(ABBEY_ROAD);
    await world.scanWorker.idle();
    const [item] = (await get("/scans")).items;
    await database.db
      .update(editions)
      .set({ year: 1970 })
      .where(eq(editions.id, item?.editionId ?? ""));
    sources.state.requests = [];
    const preview = await json<{ status: string; differences: { field: string }[] }>(
      await world.editor.post(`${base()}/editions/${item?.editionId}/refresh`),
    );
    expect(preview.status).toBe("differences");
    expect(preview.differences.map((d) => d.field)).toEqual(["year"]);
    // By ID, not by a barcode search.
    expect(sources.state.requests.filter((h) => h === "musicbrainz.org")).toHaveLength(1);
  });
});

describe("Discogs", () => {
  const GAP = "4011222330017";
  const AMBIGUOUS_ON_DISCOGS = "4011222330024";
  const ONLY_DISCOGS = "4011222330031";
  const ABBEY_ROAD = "6025479247712";
  const credentials = () => `${base()}/data-sources/discogs/credentials`;
  const connect = () => world.owner.put(credentials(), { token: GOOD_TOKEN });
  const added = async () => {
    const [item] = (await get("/scans")).items;
    expect(item?.status).toBe("added");
    const [edition] = await database.db
      .select()
      .from(editions)
      .where(eq(editions.id, item?.editionId ?? ""));
    return edition;
  };

  it("is not asked without a token", async () => {
    await scan(GAP);
    await world.scanWorker.idle();
    expect(sources.state.requests).not.toContain("api.discogs.com");
    expect((await added())?.details).toMatchObject({ catalogueNumber: "LA 001", country: null });
  });

  it("checks, stores and masks a token, and never returns it", async () => {
    expect((await world.owner.put(credentials(), { token: "wrong" })).status).toBe(400);
    expect((await world.editor.put(credentials(), { token: GOOD_TOKEN })).status).toBe(403);
    const saved = await connect();
    expect(saved.status).toBe(200);
    const text = await saved.text();
    expect(text).not.toContain(GOOD_TOKEN);
    const list = await json<{
      sources: { id: string; configured: boolean; tokenHint: string | null }[];
    }>(await world.owner.get(`${base()}/data-sources`));
    expect(list.sources.find((s) => s.id === "discogs")).toMatchObject({
      configured: true,
      tokenHint: "••••1234",
    });
    const [row] = await database.db.select().from(dataSources);
    expect(row?.credentials).toBeTruthy();
    expect(row?.credentials).not.toContain(GOOD_TOKEN);

    const removed = await world.owner.delete(credentials());
    expect(removed.status).toBe(200);
    expect(
      (
        await json<{ sources: { id: string; configured: boolean }[] }>(
          await world.owner.get(`${base()}/data-sources`),
        )
      ).sources.find((s) => s.id === "discogs")?.configured,
    ).toBe(false);
  });

  it("fills the gaps MusicBrainz leaves, with the Discogs release of the same catalogue number", async () => {
    await connect();
    sources.state.authorizations = [];
    await scan(GAP);
    await world.scanWorker.idle();
    const edition = await added();
    expect(edition).toMatchObject({ title: "Dritte Welle", publisher: "Label A" });
    expect(edition?.details).toMatchObject({ country: "Germany", discs: 2 });
    expect(sources.state.authorizations.every((a) => a === `Discogs token=${GOOD_TOKEN}`)).toBe(
      true,
    );
    const [snapshot] = await database.db.select().from(editionSnapshots);
    expect(snapshot?.releaseIds).toEqual({
      musicbrainz: "66666666-6666-4666-8666-666666666666",
      discogs: "888",
    });
    expect(snapshot?.sources).toEqual(expect.arrayContaining(["musicbrainz", "discogs"]));
  });

  it("follows the Discogs link of MusicBrainz and lets MusicBrainz win per field", async () => {
    await connect();
    await scan(ABBEY_ROAD);
    await world.scanWorker.idle();
    const edition = await added();
    // MusicBrainz says GB, Discogs UK.
    expect(edition?.details).toMatchObject({ country: "GB" });
    const [snapshot] = await database.db.select().from(editionSnapshots);
    expect(snapshot?.releaseIds).toMatchObject({ discogs: "1234567" });
  });

  it("uses no Discogs release when two match", async () => {
    await connect();
    await scan(AMBIGUOUS_ON_DISCOGS);
    await world.scanWorker.idle();
    const edition = await added();
    expect(edition?.details).toMatchObject({ country: null });
    expect((await database.db.select().from(editionSnapshots))[0]?.releaseIds).toEqual({
      musicbrainz: "77777777-7777-4777-8777-777777777777",
    });
  });

  it("takes Discogs' hits as candidates when MusicBrainz doesn't know the barcode", async () => {
    await connect();
    await scan(ONLY_DISCOGS);
    await world.scanWorker.idle();
    const edition = await added();
    expect(edition).toMatchObject({ title: "Nur Discogs", publisher: "Indie", year: 1999 });
    expect((await database.db.select().from(editionSnapshots))[0]?.releaseIds).toEqual({
      discogs: "950",
    });
  });

  it("treats a failing Discogs as a failure of that source only", async () => {
    await connect();
    sources.state.behaviour = { discogs: "429" };
    await scan(GAP);
    await world.scanWorker.idle();
    expect((await added())?.title).toBe("Dritte Welle");
    const list = await json<{ sources: { id: string; lastError: string | null }[] }>(
      await world.owner.get(`${base()}/data-sources`),
    );
    expect(list.sources.find((s) => s.id === "discogs")?.lastError).toContain("429");
  });
});

describe("search without barcode", () => {
  const RUBBER_SOUL_LP = "88888888-8888-4888-8888-888888888888";
  const search = (body: Record<string, unknown>) =>
    world.editor.post(`${base()}/lookup/search`, body);
  interface Found {
    candidates: {
      ids: Record<string, string>;
      values: { catalogueNumber: string | null; year: number | null };
      owned: { editionId: string } | null;
    }[];
    total: number;
  }

  it("finds releases by artist / title and by catalogue number, and needs one of them", async () => {
    expect((await search({})).status).toBe(400);
    expect((await search({ text: "  " })).status).toBe(400);

    const byTitle = await json<Found>(await search({ text: "The Beatles / Rubber Soul" }));
    expect(byTitle.candidates.map((c) => c.values.catalogueNumber)).toEqual([
      "PMC 1267",
      "CDP 7 46440 2",
    ]);
    const byCatno = await json<Found>(await search({ catalogueNumber: "PMC 1267" }));
    expect(byCatno.total).toBe(2);
    expect((await json<Found>(await search({ text: "Nobody Nothing" }))).candidates).toEqual([]);
  });

  it("is for editors", async () => {
    expect((await world.viewer.post(`${base()}/lookup/search`, { text: "x" })).status).toBe(403);
  });

  it("merges Discogs' hits into one list and adds their IDs to the same release", async () => {
    await world.owner.put(`${base()}/data-sources/discogs/credentials`, { token: GOOD_TOKEN });
    const found = await json<Found>(await search({ text: "Rubber Soul" }));
    // MusicBrainz' two, plus the Discogs release that isn't one of them.
    expect(found.candidates).toHaveLength(3);
    expect(found.candidates[0]?.ids).toEqual({ musicbrainz: RUBBER_SOUL_LP, discogs: "4001" });
    expect(found.candidates[2]?.ids).toEqual({ discogs: "4002" });
  });

  it("creates the picked release without a barcode and marks it afterwards", async () => {
    const picked = await json<{
      status: string;
      barcode: string | null;
      values: Record<string, unknown>;
      snapshot: { barcode: string | null; releaseIds: Record<string, string> };
    }>(
      await world.editor.post(`${base()}/lookup/release`, {
        releaseIds: { musicbrainz: RUBBER_SOUL_LP },
      }),
    );
    expect(picked).toMatchObject({
      status: "found",
      barcode: null,
      values: { title: "Rubber Soul", catalogueNumber: "PMC 1267", format: "lp" },
      snapshot: { barcode: null, releaseIds: { musicbrainz: RUBBER_SOUL_LP } },
    });
    const created = await world.editor.post(`${base()}/editions`, {
      edition: {
        type: "music",
        title: "Rubber Soul",
        creators: [{ name: "The Beatles", role: "artist" }],
        details: { catalogueNumber: "PMC 1267" },
      },
      copy: {},
      snapshot: picked.snapshot,
    });
    expect(created.status).toBe(201);
    const { id } = await json<{ id: string }>(created);

    const found = await json<Found>(await search({ text: "Rubber Soul" }));
    expect(found.candidates[0]?.owned?.editionId).toBe(id);
    expect(found.candidates[1]?.owned).toBeNull();

    // A record without barcode is refreshed through its release IDs, not through a search.
    sources.state.requests = [];
    const preview = await json<{ status: string }>(
      await world.editor.post(`${base()}/editions/${id}/refresh`),
    );
    expect(preview.status).toBe("differences");
    expect(sources.state.requests).toEqual(["musicbrainz.org", "coverartarchive.org"]);
  });

  it("enriches a record entered by hand: the search picks the release, the refresh compares", async () => {
    const created = await world.editor.post(`${base()}/editions`, {
      edition: { type: "music", title: "Rubber Soul", creators: [], details: {} },
      copy: {},
    });
    const { id } = await json<{ id: string }>(created);
    const none = await world.editor.post(`${base()}/editions/${id}/refresh`);
    expect(none.status).toBe(400);

    const preview = await json<{
      status: string;
      differences: { field: string }[];
      snapshot: { barcode: string | null };
    }>(
      await world.editor.post(`${base()}/editions/${id}/refresh`, {
        releaseIds: { musicbrainz: RUBBER_SOUL_LP },
      }),
    );
    expect(preview.status).toBe("differences");
    expect(preview.differences.map((d) => d.field)).toEqual(
      expect.arrayContaining(["creators", "publisher", "catalogueNumber", "year"]),
    );
    const applied = await world.editor.post(`${base()}/editions/${id}/refresh/apply`, {
      fields: { publisher: "Parlophone", catalogueNumber: "PMC 1267" },
      snapshot: preview.snapshot,
    });
    expect(applied.status).toBe(200);
    const [edition] = await database.db.select().from(editions).where(eq(editions.id, id));
    expect(edition).toMatchObject({ publisher: "Parlophone" });
    expect((await database.db.select().from(editionSnapshots))[0]?.releaseIds).toEqual({
      musicbrainz: RUBBER_SOUL_LP,
    });
  });

  it("offers 'one more copy' for a candidate of the queue the collection already has", async () => {
    const KIND_OF_BLUE = "0946382416216";
    // The collection has the second pressing already.
    await world.editor.post(`${base()}/editions`, {
      edition: { type: "music", title: "Kind of Blue", creators: [], details: {} },
      copy: {},
      snapshot: {
        barcode: null,
        sources: ["musicbrainz"],
        fetchedAt: new Date().toISOString(),
        values: {
          title: "Kind of Blue",
          subtitle: null,
          creators: [],
          year: null,
          publisher: null,
          language: null,
          pages: null,
          format: null,
        },
        raw: {},
        coverSourceHash: null,
        releaseIds: { musicbrainz: "33333333-3333-4333-8333-333333333333" },
      },
    });
    await scan(KIND_OF_BLUE, { condition: "good" });
    await world.scanWorker.idle();
    const [entry] = (await get("/scans/queue")).items as unknown as {
      id: string;
      candidates: { items: { owned: unknown }[] };
    }[];
    expect(entry?.candidates.items.map((c) => Boolean(c.owned))).toEqual([false, true]);

    const copies0 = await countOf(copies);
    const res = await world.editor.post(`${base()}/scans/${entry?.id}/pick`, { index: 1 });
    expect(res.status).toBe(200);
    expect(await countOf(copies)).toBe(copies0 + 1);
    expect(await countOf(editions)).toBe(1);
    expect(await statusOf(entry?.id ?? "")).toBe("resolved");
  });
});

describe("films", () => {
  const STAN_AND_OLLIE = "4042564196405";
  const MAD_MAX = "5051890288202";
  const CD = "4011222330048";
  const CONCERT_DVD = "4011222330055";

  const addedEdition = async () => {
    const [item] = (await get("/scans")).items;
    expect(item?.status).toBe("added");
    const [edition] = await database.db
      .select()
      .from(editions)
      .where(eq(editions.id, item?.editionId ?? ""));
    return edition;
  };

  it("adds a film from the cleaned retail title: format, discs, edition name and cover", async () => {
    await scan(STAN_AND_OLLIE);
    await world.scanWorker.idle();
    const edition = await addedEdition();
    expect(edition).toMatchObject({
      type: "film",
      title: "Stan & Ollie",
      format: "bluray",
      barcode: STAN_AND_OLLIE,
    });
    expect(edition?.details).toMatchObject({
      editionName: "Limited Collector's Edition",
      discs: 3,
    });
    expect(await database.db.select().from(editionCovers)).toHaveLength(1);
    expect((await database.db.select().from(editionSnapshots))[0]?.sources).toEqual(["upcitemdb"]);
    // A film is no record: MusicBrainz was asked, UPCitemdb answered.
    expect(sources.state.requests).toContain("api.upcitemdb.com");
  });

  it("puts a barcode that is no film (and no record) into 'no data' under Automatisch", async () => {
    await scan(CD);
    await world.scanWorker.idle();
    expect((await get("/scans")).items[0]?.status).toBe("no_data");
  });

  it("takes any retail title when the type is a film", async () => {
    await scan(CD, { type: "film" });
    await world.scanWorker.idle();
    expect(sources.state.requests).not.toContain("musicbrainz.org");
    const edition = await addedEdition();
    expect(edition).toMatchObject({ type: "film", title: "Die Band - Dritte Welle (Audio CD)" });
  });

  it("asks only the film sources when the type is a film, and never them for an ISBN", async () => {
    await scan(MAD_MAX, { type: "film" });
    await world.scanWorker.idle();
    expect(sources.state.requests).toEqual(["api.upcitemdb.com", "m.media-amazon.com"]);

    sources.state.requests = [];
    await scan(MORT);
    await world.scanWorker.idle();
    expect(sources.state.requests).not.toContain("api.upcitemdb.com");
  });

  it("lets a person decide when a record source and a film source both answer", async () => {
    await scan(CONCERT_DVD);
    await world.scanWorker.idle();
    const [entry] = (await get("/scans/queue")).items as unknown as {
      id: string;
      status: string;
      candidates: { total: number; items: { type: string; values: { title: string } }[] };
    }[];
    expect(entry?.status).toBe("ambiguous");
    expect(entry?.candidates.items.map((c) => c.type).sort()).toEqual(["film", "music"]);
    expect(await countOf(editions)).toBe(0);

    const index = entry?.candidates.items.findIndex((c) => c.type === "film") ?? -1;
    const picked = await world.editor.post(`${base()}/scans/${entry?.id}/pick`, { index });
    expect(picked.status).toBe(200);
    const [edition] = await database.db.select().from(editions);
    expect(edition).toMatchObject({ type: "film", title: "Duo - Doppelt Live", format: "dvd" });
  });

  it("puts a failing barcode API into the queue as unreachable", async () => {
    sources.state.behaviour = { upcitemdb: "429", musicbrainz: "429" };
    await scan(STAN_AND_OLLIE);
    await world.scanWorker.idle();
    const [entry] = (await get("/scans/queue")).items;
    expect(entry?.status).toBe("unreachable");
    expect(entry?.detail).toContain("upcitemdb");
  });

  it("refreshes a film by its EAN", async () => {
    await scan(MAD_MAX);
    await world.scanWorker.idle();
    const [item] = (await get("/scans")).items;
    await database.db
      .update(editions)
      .set({ title: "Mad Max" })
      .where(eq(editions.id, item?.editionId ?? ""));
    const preview = await json<{ status: string; differences: { field: string }[] }>(
      await world.editor.post(`${base()}/editions/${item?.editionId}/refresh`),
    );
    expect(preview.status).toBe("differences");
    expect(preview.differences.map((d) => d.field)).toEqual(["title"]);
  });
});

describe("TMDb", () => {
  const STAN_AND_OLLIE = "4042564196405";
  const MAD_MAX = "5051890288202";
  const DUNE = "4011222330062";
  const credentials = () => `${base()}/data-sources/tmdb/credentials`;
  const connect = () =>
    world.owner.put(credentials(), { key: GOOD_TMDB_KEY, token: GOOD_TMDB_KEY });
  const tmdbRequests = () =>
    sources.state.requests.filter((h) => h === "api.themoviedb.org").length;
  const added = async () => {
    const [item] = (await get("/scans")).items;
    expect(item?.status).toBe("added");
    const [edition] = await database.db
      .select()
      .from(editions)
      .where(eq(editions.id, item?.editionId ?? ""));
    return edition;
  };

  it("is not asked without a key, and says so", async () => {
    await scan(STAN_AND_OLLIE);
    await world.scanWorker.idle();
    expect(tmdbRequests()).toBe(0);
    expect((await added())?.details).toMatchObject({ runningTime: null });
    const list = await json<{ sources: { id: string; configured: boolean }[] }>(
      await world.owner.get(`${base()}/data-sources`),
    );
    expect(list.sources.find((s) => s.id === "tmdb")?.configured).toBe(false);
  });

  it("checks, stores and masks a key, and never returns it", async () => {
    expect((await world.owner.put(credentials(), { token: "wrong" })).status).toBe(400);
    expect((await world.editor.put(credentials(), { token: GOOD_TMDB_KEY })).status).toBe(403);
    const saved = await world.owner.put(credentials(), { token: GOOD_TMDB_KEY });
    expect(saved.status).toBe(200);
    expect(await saved.text()).not.toContain(GOOD_TMDB_KEY);
    expect((await world.owner.delete(credentials())).status).toBe(200);
    void connect;
  });

  it("adds director, running time, FSK and the German release year to the retail title", async () => {
    await world.owner.put(credentials(), { token: GOOD_TMDB_KEY });
    await scan(STAN_AND_OLLIE);
    await world.scanWorker.idle();
    const edition = await added();
    expect(edition).toMatchObject({
      type: "film",
      title: "Stan & Ollie",
      format: "bluray",
      year: 2019,
      creators: [{ name: "Jon S. Baird", role: "director" }],
    });
    expect(edition?.details).toMatchObject({
      editionName: "Limited Collector's Edition",
      discs: 3,
      runningTime: 98,
      ageRating: "6",
    });
    const [snapshot] = await database.db.select().from(editionSnapshots);
    expect(snapshot?.releaseIds).toEqual({ tmdb: "429" });
    expect(snapshot?.sources).toEqual(expect.arrayContaining(["upcitemdb", "tmdb"]));
    // TMDb's raw response is not kept; the barcode API's is.
    expect(Object.keys(snapshot?.raw ?? {})).toEqual(["upcitemdb"]);
    // The retailer image came first.
    expect(sources.state.requests).not.toContain("image.tmdb.org");
  });

  it("still creates the film from the retail title when TMDb knows no such title or fails", async () => {
    await world.owner.put(credentials(), { token: GOOD_TMDB_KEY });
    await scan(MAD_MAX);
    await world.scanWorker.idle();
    expect(await added()).toMatchObject({ title: "Mad Max: Fury Road", format: "bluray" });

    sources.state.behaviour = { tmdb: "429" };
    await scan(STAN_AND_OLLIE);
    await world.scanWorker.idle();
    expect((await get("/scans")).items[0]?.status).toBe("added");
    const list = await json<{ sources: { id: string; lastError: string | null }[] }>(
      await world.owner.get(`${base()}/data-sources`),
    );
    expect(list.sources.find((s) => s.id === "tmdb")?.lastError).toContain("429");
  });

  it("lists the films that match the title and creates the picked one", async () => {
    await world.owner.put(credentials(), { token: GOOD_TMDB_KEY });
    await scan(DUNE);
    await world.scanWorker.idle();
    const [entry] = (await get("/scans/queue")).items as unknown as {
      id: string;
      status: string;
      candidates: {
        items: { type: string; ids: Record<string, string>; values: { year: number } }[];
      };
    }[];
    expect(entry?.status).toBe("ambiguous");
    expect(entry?.candidates.items.map((c) => c.ids.tmdb)).toEqual(["841", "438631"]);
    expect(await countOf(editions)).toBe(0);

    const picked = await world.editor.post(`${base()}/scans/${entry?.id}/pick`, { index: 1 });
    expect(picked.status).toBe(200);
    const [edition] = await database.db.select().from(editions);
    expect(edition).toMatchObject({
      title: "Dune",
      format: "dvd",
      creators: [{ name: "Denis Villeneuve", role: "director" }],
    });
    expect((await database.db.select().from(editionSnapshots))[0]?.releaseIds).toEqual({
      tmdb: "438631",
    });
  });

  it("keeps the retail title's values in the form while the candidates are listed", async () => {
    await world.owner.put(credentials(), { token: GOOD_TMDB_KEY });
    const body = await json<{
      status: string;
      candidates: unknown[];
      base: { values: { title: string; format: string }; snapshot: { sources: string[] } } | null;
    }>(await world.editor.post(`${base()}/lookup`, { code: DUNE, type: "film" }));
    expect(body.status).toBe("ambiguous");
    expect(body.candidates).toHaveLength(2);
    expect(body.base?.values).toMatchObject({ title: "Dune", format: "dvd" });
    expect(body.base?.snapshot.sources).toEqual(["upcitemdb"]);
  });

  it("does not take a TMDb ID for 'already in the collection'", async () => {
    await world.owner.put(credentials(), { token: GOOD_TMDB_KEY });
    await scan(STAN_AND_OLLIE);
    await world.scanWorker.idle();
    const found = await json<{ candidates: { owned: unknown }[] }>(
      await world.editor.post(`${base()}/lookup`, { code: DUNE, type: "film" }),
    );
    expect(found.candidates.map((c) => c.owned)).toEqual([null, null]);
    const owned = await json<{ candidates: { owned: unknown }[] }>(
      await world.editor.post(`${base()}/lookup/search`, { text: "Nobody Nothing" }),
    );
    expect(owned.candidates).toEqual([]);
  });

  it("refreshes a film by its TMDb ID, without searching by title", async () => {
    await world.owner.put(credentials(), { token: GOOD_TMDB_KEY });
    await scan(STAN_AND_OLLIE);
    await world.scanWorker.idle();
    const [item] = (await get("/scans")).items;
    await database.db
      .update(editions)
      .set({ details: { runningTime: 90 } })
      .where(eq(editions.id, item?.editionId ?? ""));
    sources.state.requests = [];
    const preview = await json<{ status: string; differences: { field: string }[] }>(
      await world.editor.post(`${base()}/editions/${item?.editionId}/refresh`),
    );
    expect(preview.status).toBe("differences");
    expect(preview.differences.map((d) => d.field)).toContain("runningTime");
    // The film by ID: one request, no title search.
    expect(tmdbRequests()).toBe(1);
  });
});
