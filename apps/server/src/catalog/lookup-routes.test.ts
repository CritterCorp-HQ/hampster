import { readFileSync } from "node:fs";
import { eq } from "drizzle-orm";
import sharp from "sharp";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { dataSources, editionCovers, editionSnapshots, editions } from "../db/schema.ts";
import { createTestDatabase, type TestClient } from "../test/harness.ts";
import { createWorld, json, type World } from "../test/world.ts";

let database: Awaited<ReturnType<typeof createTestDatabase>>;
beforeAll(async () => {
  database = await createTestDatabase();
});
afterAll(() => database.close());

const fixture = (path: string) =>
  readFileSync(new URL(`../integrations/fixtures/${path}`, import.meta.url), "utf8");

/** Which fixture each ISBN gets, per source; `"429"`/`"timeout"` simulate a failing source. */
type Behaviour = Partial<Record<"dnb" | "open-library" | "google-books", string>>;
let behaviour: Behaviour;
let requested: string[];
let coverBytes: Buffer;

function respond(url: string): Response {
  const u = new URL(url);
  requested.push(u.host);
  const serve = (source: keyof Behaviour, file: (isbn: string) => string, isbn: string) => {
    const mode = behaviour[source] ?? isbn;
    if (mode === "429") return new Response(fixture("google-books/429.json"), { status: 429 });
    if (mode === "timeout") throw new DOMException("The operation timed out", "TimeoutError");
    return new Response(fixture(file(mode)));
  };
  if (u.host === "services.dnb.de") {
    const isbn = u.searchParams.get("query")?.replace("num=", "") ?? "";
    return serve(
      "dnb",
      (m) => (fileExists(`dnb/${m}.xml`) ? `dnb/${m}.xml` : "dnb/not-found.xml"),
      isbn,
    );
  }
  if (u.host === "openlibrary.org") {
    const isbn = u.searchParams.get("bibkeys")?.replace("ISBN:", "") ?? "";
    return serve(
      "open-library",
      (m) =>
        fileExists(`open-library/${m}.json`)
          ? `open-library/${m}.json`
          : "open-library/not-found.json",
      isbn,
    );
  }
  if (u.host === "www.googleapis.com") {
    const isbn = u.searchParams.get("q")?.replace("isbn:", "") ?? "";
    return serve(
      "google-books",
      (m) =>
        fileExists(`google-books/${m}.json`)
          ? `google-books/${m}.json`
          : "google-books/not-found.json",
      isbn,
    );
  }
  if (u.host === "covers.openlibrary.org") {
    return new Response(new Uint8Array(coverBytes), { headers: { "content-type": "image/png" } });
  }
  return new Response("", { status: 404 });
}

function fileExists(path: string) {
  try {
    fixture(path);
    return true;
  } catch {
    return false;
  }
}

const fakeFetch: typeof fetch = async (input) =>
  respond(String(input instanceof Request ? input.url : input));

let world: World;
beforeAll(async () => {
  coverBytes = await sharp({ create: { width: 300, height: 450, channels: 3, background: "#a33" } })
    .png()
    .toBuffer();
});
beforeEach(async () => {
  behaviour = {};
  requested = [];
  await database.reset();
  world = await createWorld(database, { fetch: fakeFetch });
});

interface Lookup {
  status: "exists" | "found" | "not_found";
  barcode: string;
  values?: Record<string, unknown>;
  outcomes: { id: string; status: string; message?: string }[];
  cover: { data: string; hash: string } | null;
  snapshot?: Record<string, unknown>;
  editionId?: string;
}

/** The edition the form would send for a lookup result: pages live in `details`. */
function editionOf(body: Lookup, edit: Record<string, unknown> = {}) {
  const { pages, ...values } = (body.values ?? {}) as Record<string, unknown>;
  return {
    type: "book",
    barcode: body.barcode,
    title: "x",
    ...values,
    details: { pages },
    ...edit,
  };
}

const lookup = async (client: TestClient, code: string) => {
  const res = await client.post(`/workspaces/${world.home}/lookup`, { code });
  return { res, body: await json<Lookup>(res) };
};

describe("ISBN lookup", () => {
  it("merges a German book field by field, DNB first, and returns cover and snapshot", async () => {
    const { res, body } = await lookup(world.editor, "978-3-608-93981-1");
    expect(res.status).toBe(200);
    expect(body.status).toBe("found");
    expect(body.barcode).toBe("9783608939811");
    expect(body.values).toMatchObject({
      title: "Der Herr der Ringe Teil 1. Die Gefährten",
      creators: [{ name: "J. R. R. Tolkien", role: "author" }],
      publisher: "Klett-Cotta",
      language: "de",
      year: 2012,
      pages: 608,
      format: "softcover",
    });
    expect(body.outcomes.map((o) => [o.id, o.status])).toEqual([
      ["dnb", "ok"],
      ["open-library", "ok"],
      ["google-books", "ok"],
    ]);
    expect(body.cover?.hash).toBeTruthy();
    expect(body.snapshot).toMatchObject({
      barcode: "9783608939811",
      sources: ["dnb", "open-library", "google-books"],
    });
  });

  it("finds an English book and accepts an old ISBN-10", async () => {
    const { body } = await lookup(world.editor, "0747532699");
    expect(body.barcode).toBe("9780747532699");
    expect(body.status).toBe("found");
    expect(body.values).toMatchObject({
      title: "Harry Potter and the Philosopher's Stone",
      language: "en",
      pages: 223,
    });
    expect((body.snapshot as { sources: string[] }).sources).toEqual([
      "open-library",
      "google-books",
    ]);
  });

  it("answers not_found when no source knows the ISBN", async () => {
    const { body } = await lookup(world.editor, "9781234567897");
    behaviour = { "open-library": "not-found", "google-books": "not-found", dnb: "not-found" };
    const again = await lookup(world.editor, "9781234567897");
    expect(again.body.status).toBe("not_found");
    expect(again.body.outcomes.every((o) => o.status === "not_found")).toBe(true);
    expect(body.barcode).toBe("9781234567897");
  });

  it("skips a source that fails and records it in the status", async () => {
    behaviour = { dnb: "timeout", "google-books": "429" };
    const { body } = await lookup(world.editor, "9780552131063");
    expect(body.status).toBe("found");
    expect(body.outcomes).toEqual([
      { id: "dnb", status: "error", message: "Timeout" },
      { id: "open-library", status: "ok" },
      { id: "google-books", status: "error", message: "429 Too Many Requests" },
    ]);
    const sources = await json<{
      sources: { id: string; lastError: string | null; lastSuccessAt: string | null }[];
    }>(await world.owner.get(`/workspaces/${world.home}/data-sources`));
    expect(sources.sources.find((s) => s.id === "dnb")?.lastError).toBe("Timeout");
    expect(sources.sources.find((s) => s.id === "google-books")?.lastError).toBe(
      "429 Too Many Requests",
    );
    expect(sources.sources.find((s) => s.id === "open-library")?.lastSuccessAt).not.toBeNull();
  });

  it("reports an existing barcode instead of looking it up", async () => {
    const created = await world.editor.post(`/workspaces/${world.home}/editions`, {
      edition: { type: "book", title: "Mort", barcode: "9780552131063" },
      copy: {},
    });
    expect(created.status).toBe(201);
    const { body } = await lookup(world.editor, "0-552-13106-7");
    expect(body).toMatchObject({ status: "exists", title: "Mort" });
    expect(requested).toEqual([]);
  });

  it("opens with only the barcode for an EAN no record source knows, and refuses a wrong check digit", async () => {
    const { body } = await lookup(world.editor, "4006381333931");
    expect(body).toMatchObject({ status: "not_found", unsupported: false });
    expect(requested.sort()).toEqual(["api.upcitemdb.com", "musicbrainz.org"]);
    expect((await lookup(world.editor, "9783608939812")).res.status).toBe(400);
  });

  it("doesn't ask a source that is switched off in the collection", async () => {
    const off = await world.owner.put(`/workspaces/${world.home}/data-sources/dnb`, {
      enabled: false,
    });
    expect(off.status).toBe(200);
    await lookup(world.editor, "9780552131063");
    expect(requested).not.toContain("services.dnb.de");
    expect(requested).toContain("openlibrary.org");
  });

  it("is for editors; source settings are for owners", async () => {
    expect((await lookup(world.viewer, "9780552131063")).res.status).toBe(403);
    expect((await world.editor.get(`/workspaces/${world.home}/data-sources`)).status).toBe(403);
    expect(
      (await world.editor.put(`/workspaces/${world.home}/data-sources/dnb`, { enabled: false }))
        .status,
    ).toBe(403);
    expect((await lookup(world.outsider, "9780552131063")).res.status).toBe(404);
  });

  it("keeps each collection's source status apart", async () => {
    behaviour = { dnb: "429" };
    await lookup(world.editor, "9780552131063");
    const other = await json<{ sources: { id: string; lastError: string | null }[] }>(
      await world.owner.get(`/workspaces/${world.other}/data-sources`),
    );
    expect(other.sources.every((s) => s.lastError === null)).toBe(true);
  });
});

describe("saving a looked-up edition", () => {
  async function saveFound(code: string, edit: Record<string, unknown> = {}) {
    const { body } = await lookup(world.editor, code);
    const created = await world.editor.post(`/workspaces/${world.home}/editions`, {
      edition: editionOf(body, edit),
      copy: {},
      snapshot: body.snapshot,
    });
    expect(created.status).toBe(201);
    const { id } = await json<{ id: string }>(created);
    if (body.cover) {
      const up = await world.editor.put(`/workspaces/${world.home}/editions/${id}/cover`, {
        data: body.cover.data,
        sourceHash: body.cover.hash,
      });
      expect(up.status).toBe(200);
    }
    return { id, body };
  }

  it("records the snapshot and shows its sources on the edition", async () => {
    const { id } = await saveFound("9780552131063");
    const detail = await json<{
      source: { sources: string[]; fetchedAt: string } | null;
      cover: string | null;
    }>(await world.viewer.get(`/workspaces/${world.home}/editions/${id}`));
    expect(detail.source?.sources).toEqual(["open-library", "google-books"]);
    const [row] = await database.db
      .select()
      .from(editionSnapshots)
      .where(eq(editionSnapshots.editionId, id));
    expect(row?.coverStoredHash).toBe(detail.cover);
    expect(row?.raw["open-library"]).toContain("Mort");
  });

  it("ignores a snapshot for another barcode and discards it when the barcode changes", async () => {
    const { body } = await lookup(world.editor, "9780552131063");
    const wrong = await world.editor.post(`/workspaces/${world.home}/editions`, {
      edition: { type: "book", title: "Other", barcode: "9780747532699" },
      copy: {},
      snapshot: body.snapshot,
    });
    const wrongId = (await json<{ id: string }>(wrong)).id;
    expect(
      await database.db
        .select()
        .from(editionSnapshots)
        .where(eq(editionSnapshots.editionId, wrongId)),
    ).toHaveLength(0);

    const { id } = await saveFound("9780552131063");
    const put = await world.editor.put(`/workspaces/${world.home}/editions/${id}`, {
      type: "book",
      title: "Mort",
      barcode: "9783608939811",
    });
    expect(put.status).toBe(200);
    expect(
      await database.db.select().from(editionSnapshots).where(eq(editionSnapshots.editionId, id)),
    ).toHaveLength(0);
  });

  it("deletes the snapshot with the edition", async () => {
    const { id } = await saveFound("9780552131063");
    await world.editor.delete(`/workspaces/${world.home}/editions/${id}`);
    expect(await database.db.select().from(editionSnapshots)).toHaveLength(0);
  });
});

describe("refresh", () => {
  const refresh = async (id: string) =>
    json<{
      status: string;
      differences: { field: string; corrected: boolean; selected: boolean; source: unknown }[];
      cover: {
        offered: boolean;
        selected: boolean;
        corrected: boolean;
        data: string;
        hash: string;
      } | null;
      snapshot: Record<string, unknown>;
    }>(await world.editor.post(`/workspaces/${world.home}/editions/${id}/refresh`));

  async function saved(edit: Record<string, unknown> = {}) {
    const { body } = await lookup(world.editor, "9780552131063");
    const created = await world.editor.post(`/workspaces/${world.home}/editions`, {
      edition: editionOf(body, edit),
      copy: {},
      snapshot: body.snapshot,
    });
    const { id } = await json<{ id: string }>(created);
    await world.editor.put(`/workspaces/${world.home}/editions/${id}/cover`, {
      data: body.cover?.data,
      sourceHash: body.cover?.hash,
    });
    return id;
  }

  it("says everything is current when nothing differs", async () => {
    const id = await saved();
    const result = await refresh(id);
    expect(result.status).toBe("current");
  });

  it("preselects uncorrected fields only and never overwrites a corrected one by default", async () => {
    const id = await saved();
    // The person corrected the publisher; the source later knows more pages.
    await world.editor.put(`/workspaces/${world.home}/editions/${id}`, {
      type: "book",
      title: "Mort",
      barcode: "9780552131063",
      publisher: "My Corgi",
      year: 1989,
      language: "en",
      creators: [],
      details: { pages: 100 },
    });
    const result = await refresh(id);
    const byField = Object.fromEntries(result.differences.map((d) => [d.field, d]));
    expect(byField.publisher).toMatchObject({ corrected: true, selected: false });
    expect(byField.pages).toMatchObject({ corrected: true, selected: false });
    expect(result.differences.every((d) => d.selected === !d.corrected)).toBe(true);
  });

  it("treats an uploaded cover as corrected", async () => {
    const id = await saved();
    const other = await sharp({
      create: { width: 200, height: 200, channels: 3, background: "#33a" },
    })
      .png()
      .toBuffer();
    await world.editor.put(`/workspaces/${world.home}/editions/${id}/cover`, {
      data: other.toString("base64"),
    });
    const result = await refresh(id);
    expect(result.cover).toMatchObject({ offered: true, corrected: true, selected: false });
  });

  it("enriches an edition without a snapshot: empty fields preselected, filled ones not", async () => {
    const created = await world.editor.post(`/workspaces/${world.home}/editions`, {
      edition: { type: "book", title: "Mort (mine)", barcode: "9780552131063" },
      copy: {},
    });
    const { id } = await json<{ id: string }>(created);
    const result = await refresh(id);
    const byField = Object.fromEntries(result.differences.map((d) => [d.field, d]));
    expect(byField.title).toMatchObject({ corrected: true, selected: false });
    expect(byField.publisher).toMatchObject({ corrected: false, selected: true });
    expect(result.cover).toMatchObject({ offered: true, selected: true });
  });

  it("applies only the selected fields and replaces the snapshot", async () => {
    const created = await world.editor.post(`/workspaces/${world.home}/editions`, {
      edition: { type: "book", title: "Mort (mine)", barcode: "9780552131063" },
      copy: {},
    });
    const { id } = await json<{ id: string }>(created);
    const preview = await refresh(id);
    const publisher = preview.differences.find((d) => d.field === "publisher")?.source;
    const applied = await world.editor.post(
      `/workspaces/${world.home}/editions/${id}/refresh/apply`,
      {
        fields: { publisher },
        snapshot: preview.snapshot,
        cover: preview.cover
          ? { data: preview.cover.data, sourceHash: preview.cover.hash }
          : undefined,
      },
    );
    expect(applied.status).toBe(200);
    const [row] = await database.db.select().from(editions).where(eq(editions.id, id));
    expect(row).toMatchObject({ title: "Mort (mine)", publisher });
    const [snap] = await database.db
      .select()
      .from(editionSnapshots)
      .where(eq(editionSnapshots.editionId, id));
    expect(snap?.sources).toEqual(["open-library", "google-books"]);
    const [cover] = await database.db
      .select()
      .from(editionCovers)
      .where(eq(editionCovers.editionId, id));
    expect(snap?.coverStoredHash).toBe(cover?.hash);
    // The title stays corrected afterwards; the cover and publisher are current.
    const again = await refresh(id);
    expect(again.differences.map((d) => d.field)).toContain("title");
    expect(again.differences.map((d) => d.field)).not.toContain("publisher");
    expect(again.cover).toBeNull();
  });

  it("needs an ISBN barcode, an editor and the edition's own collection", async () => {
    const created = await world.editor.post(`/workspaces/${world.home}/editions`, {
      edition: { type: "book", title: "No code" },
      copy: {},
    });
    const { id } = await json<{ id: string }>(created);
    expect(
      (await world.editor.post(`/workspaces/${world.home}/editions/${id}/refresh`)).status,
    ).toBe(400);
    expect(
      (await world.viewer.post(`/workspaces/${world.home}/editions/${id}/refresh`)).status,
    ).toBe(403);
    expect(
      (await world.owner.post(`/workspaces/${world.other}/editions/${id}/refresh`)).status,
    ).toBe(404);
  });

  it("answers no_data when every source fails", async () => {
    const id = await saved();
    behaviour = { dnb: "429", "open-library": "timeout", "google-books": "429" };
    expect((await refresh(id)).status).toBe("no_data");
  });
});

describe("source settings", () => {
  it("lists every source, enabled by default, and persists the switch", async () => {
    const first = await json<{ sources: { id: string; enabled: boolean }[] }>(
      await world.owner.get(`/workspaces/${world.home}/data-sources`),
    );
    expect(first.sources.map((s) => [s.id, s.enabled])).toEqual([
      ["dnb", true],
      ["open-library", true],
      ["google-books", true],
      ["musicbrainz", true],
      ["discogs", true],
      ["upcitemdb", true],
      ["tmdb", true],
    ]);
    await world.owner.put(`/workspaces/${world.home}/data-sources/google-books`, {
      enabled: false,
    });
    const rows = await database.db.select().from(dataSources);
    expect(rows).toMatchObject([{ source: "google-books", enabled: false }]);
    expect(
      (await world.owner.put(`/workspaces/${world.home}/data-sources/nope`, { enabled: true }))
        .status,
    ).toBe(404);
  });
});
