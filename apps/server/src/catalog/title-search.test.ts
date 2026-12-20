/** The search without barcode for films (HAM-14) and books (HAM-13), against recorded fixtures. */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createFakeSources, GOOD_TMDB_KEY } from "../test/fake-sources.ts";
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
  sources.state.queries = [];
  sources.state.tmdbYears = [];
  await database.reset();
  world = await createWorld(database, { fetch: sources.fetch });
});

const base = () => `/workspaces/${world.home}`;
const search = (body: Record<string, unknown>) =>
  world.editor.post(`${base()}/lookup/search`, body);

interface Found {
  candidates: {
    type: string;
    ids: Record<string, string>;
    values: { title: string; year: number | null; publisher: string | null };
    coverUrl: string | null;
    originalTitle?: string;
    isbn?: string | null;
    owned: { editionId: string } | null;
  }[];
  total: number;
  unsupported: boolean;
}
interface Picked {
  status: string;
  barcode: string | null;
  values: Record<string, unknown>;
  cover: unknown;
  snapshot: { barcode: string | null; releaseIds: Record<string, string> };
}

const connectTmdb = () =>
  world.owner.put(`${base()}/data-sources/tmdb/credentials`, { token: GOOD_TMDB_KEY });
const pick = async (body: Record<string, unknown>) =>
  json<Picked>(await world.editor.post(`${base()}/lookup/release`, body));

describe("film search by title (HAM-14)", () => {
  it("says there is no source without a TMDb key, and needs a title", async () => {
    const found = await json<Found>(await search({ type: "film", title: "Dune" }));
    expect(found).toMatchObject({ candidates: [], unsupported: true });
    expect(sources.state.requests).toEqual([]);

    await connectTmdb();
    expect((await search({ type: "film" })).status).toBe(400);
    expect((await search({ type: "film", title: "  " })).status).toBe(400);
    expect(
      (await world.viewer.post(`${base()}/lookup/search`, { type: "film", title: "x" })).status,
    ).toBe(403);
  });

  it("lists TMDb's hits with thumbnail, year and the year as a narrowing parameter", async () => {
    await connectTmdb();
    const found = await json<Found>(await search({ type: "film", title: "Dune", year: 1984 }));
    expect(sources.state.tmdbYears).toEqual(["1984"]);
    // No exact-title filter: "Dune: Part Two" is a hit as well.
    expect(found.candidates.map((c) => [c.ids.tmdb, c.values.title, c.values.year])).toEqual([
      ["841", "Dune", 1984],
      ["438631", "Dune", 2021],
      ["9999", "Dune: Part Two", 2024],
    ]);
    expect(found.candidates[0]?.coverUrl).toContain("image.tmdb.org");
    expect(found.candidates[0]?.originalTitle).toBeUndefined();
    expect(found.candidates.every((c) => c.owned === null)).toBe(true);

    // Whatever TMDb ranks is listed, even when the title doesn't match.
    const other = await json<Found>(await search({ type: "film", title: "Nichts" }));
    expect(other.candidates.map((c) => c.values.title)).toEqual(["Something Else Entirely"]);
  });

  it("fills the form from the picked film, without barcode and without a cover", async () => {
    await connectTmdb();
    sources.state.requests = [];
    const picked = await pick({ type: "film", releaseIds: { tmdb: "841" } });
    expect(picked).toMatchObject({
      status: "found",
      barcode: null,
      cover: null,
      values: {
        title: "Dune",
        creators: [{ name: "David Lynch", role: "director" }],
        runningTime: 137,
        format: null,
        discs: null,
        editionName: null,
      },
      snapshot: { barcode: null, releaseIds: { tmdb: "841" } },
    });
    expect(sources.state.requests).not.toContain("image.tmdb.org");
  });

  it("refreshes a film without barcode and TMDb ID through the search", async () => {
    await connectTmdb();
    const created = await world.editor.post(`${base()}/editions`, {
      edition: { type: "film", format: "dvd", title: "Dünen", creators: [], year: 1984 },
      copy: {},
    });
    const { id } = await json<{ id: string }>(created);
    const refresh = (body?: Record<string, unknown>) =>
      world.editor.post(`${base()}/editions/${id}/refresh`, body);

    const first = await refresh();
    expect(first.status).toBe(400);
    expect(await json(first)).toEqual({ error: "no_barcode" });

    const preview = await json<{ status: string; differences: { field: string }[] }>(
      await refresh({ releaseIds: { tmdb: "841" } }),
    );
    expect(preview.status).toBe("differences");
    expect(preview.differences.map((d) => d.field)).toContain("title");
  });
});

describe("book search by title (HAM-13)", () => {
  const LOTR = "9783608939811";
  const query = { type: "book", title: "Der Herr der Ringe", author: "Tolkien" };

  it("needs a title and is for editors", async () => {
    expect((await search({ type: "book" })).status).toBe(400);
    expect((await search({ type: "book", title: "" })).status).toBe(400);
    expect((await world.viewer.post(`${base()}/lookup/search`, query)).status).toBe(403);
  });

  it("says there is no source when all three are switched off", async () => {
    for (const source of ["dnb", "open-library", "google-books"])
      await world.owner.put(`${base()}/data-sources/${source}`, { enabled: false });
    const found = await json<Found>(await search(query));
    expect(found).toMatchObject({ candidates: [], unsupported: true });
    expect(sources.state.requests).toEqual([]);
  });

  it("merges the sources' hits: one candidate per ISBN with all IDs, in the sources' order", async () => {
    const found = await json<Found>(await search(query));
    expect(sources.state.queries.join("\n")).toContain('per="Tolkien"');
    expect(
      found.candidates.map((c) => [Object.keys(c.ids).sort().join("+"), c.isbn ?? null]),
    ).toEqual([
      ["dnb+google-books", LOTR],
      ["dnb", null],
      ["open-library", "9780618640157"],
      ["google-books", null],
    ]);
    expect(found.total).toBe(4);
    expect(found.candidates[0]).toMatchObject({
      type: "book",
      ids: { dnb: "1022340093", "google-books": "gbRing1" },
      values: { title: "Der Herr der Ringe", publisher: "Klett-Cotta", year: 2012 },
    });
  });

  it("is still a result when one source fails", async () => {
    sources.state.behaviour = { dnb: "429" };
    const found = await json<Found & { outcomes: { id: string; status: string }[] }>(
      await search(query),
    );
    expect(found.candidates.length).toBeGreaterThan(0);
    expect(found.outcomes).toContainEqual(expect.objectContaining({ id: "dnb", status: "error" }));
  });

  it("fills the form from a candidate without ISBN by its source ID", async () => {
    const picked = await pick({ type: "book", releaseIds: { dnb: "450000001" } });
    expect(picked).toMatchObject({
      status: "found",
      barcode: null,
      cover: null,
      values: { title: "Der Herr der Ringe. Alte Ausgabe", year: 1969, pages: 420 },
      snapshot: { barcode: null, releaseIds: { dnb: "450000001" } },
    });
  });

  it("marks owned candidates, by the ISBN as barcode and by a stored source ID", async () => {
    const lotr = await json<Picked & { values: Record<string, unknown> }>(
      await world.editor.post(`${base()}/lookup`, { code: LOTR, type: "book" }),
    );
    expect(lotr.status).toBe("found");
    const withIsbn = await json<{ id: string }>(
      await world.editor.post(`${base()}/editions`, {
        edition: { type: "book", title: "Der Herr der Ringe", barcode: LOTR, creators: [] },
        copy: {},
      }),
    );
    const picked = await pick({ type: "book", releaseIds: { dnb: "450000001" } });
    const withoutIsbn = await json<{ id: string }>(
      await world.editor.post(`${base()}/editions`, {
        edition: { type: "book", title: "Alte Ausgabe", creators: [] },
        copy: {},
        snapshot: picked.snapshot,
      }),
    );

    const found = await json<Found>(await search(query));
    expect(found.candidates.map((c) => c.owned?.editionId ?? null)).toEqual([
      withIsbn.id,
      withoutIsbn.id,
      null,
      null,
    ]);
  });

  it("refreshes a book without ISBN by its stored IDs, else through the search", async () => {
    const picked = await pick({ type: "book", releaseIds: { dnb: "450000001" } });
    const created = await json<{ id: string }>(
      await world.editor.post(`${base()}/editions`, {
        edition: { type: "book", title: "Alte Ausgabe", creators: [] },
        copy: {},
        snapshot: picked.snapshot,
      }),
    );
    sources.state.queries = [];
    const preview = await json<{ status: string; differences: { field: string }[] }>(
      await world.editor.post(`${base()}/editions/${created.id}/refresh`),
    );
    expect(preview.status).toBe("differences");
    expect(preview.differences.map((d) => d.field)).toContain("title");
    expect(sources.state.queries).toEqual(["idn=450000001"]);

    const bare = await json<{ id: string }>(
      await world.editor.post(`${base()}/editions`, {
        edition: { type: "book", title: "Ohne alles", creators: [] },
        copy: {},
      }),
    );
    const refused = await world.editor.post(`${base()}/editions/${bare.id}/refresh`);
    expect(refused.status).toBe(400);
    const viaSearch = await json<{ status: string }>(
      await world.editor.post(`${base()}/editions/${bare.id}/refresh`, {
        releaseIds: { dnb: "450000001" },
      }),
    );
    expect(viaSearch.status).toBe("differences");
  });
});
