import { eq } from "drizzle-orm";
import sharp from "sharp";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { editionCovers, editions } from "../db/schema.ts";
import { createTestDatabase, type TestClient } from "../test/harness.ts";
import { createWorld, json, type World } from "../test/world.ts";
import { PAGE_SIZE } from "./routes.ts";

let database: Awaited<ReturnType<typeof createTestDatabase>>;
beforeAll(async () => {
  database = await createTestDatabase();
});
afterAll(() => database.close());

let world: World;
beforeEach(async () => {
  await database.reset();
  world = await createWorld(database);
});

interface ListResponse {
  items: { id: string; title: string; copies: number; cover: string | null }[];
  total: number;
}

const mort = {
  type: "book",
  title: "Mort",
  creators: [{ name: "Terry Pratchett", role: "author" }],
  year: 1987,
  format: "paperback",
  publisher: "Corgi",
  barcode: "9780552131063",
  details: { pages: 272 },
};

async function add(client: TestClient, edition: object, copy: object = {}, workspace = world.home) {
  const res = await client.post(`/workspaces/${workspace}/editions`, { edition, copy });
  expect(res.status).toBe(201);
  return (await json<{ id: string }>(res)).id;
}

async function list(client: TestClient, query = "", workspace = world.home) {
  const res = await client.get(`/workspaces/${workspace}/media${query}`);
  expect(res.status).toBe(200);
  return json<ListResponse>(res);
}

const titles = (response: ListResponse) => response.items.map((item) => item.title);

describe("adding media", () => {
  it("creates the edition with its first copy and lists it", async () => {
    const id = await add(world.editor, mort, { condition: "good", purchasePrice: 450 });
    const detail = await json<Record<string, unknown>>(
      await world.viewer.get(`/workspaces/${world.home}/editions/${id}`),
    );
    expect(detail).toMatchObject({
      type: "book",
      title: "Mort",
      creators: [{ name: "Terry Pratchett", role: "author" }],
      barcode: "9780552131063",
      details: { pages: 272 },
      cover: null,
      copies: [{ condition: "good", purchasePrice: 450, purchaseCurrency: "EUR" }],
    });
    expect(await list(world.viewer)).toMatchObject({
      total: 1,
      items: [{ id, title: "Mort", copies: 1 }],
    });
  });

  it("is for editors: viewers get 403, people outside the collection 404", async () => {
    const body = { edition: mort, copy: {} };
    expect((await world.viewer.post(`/workspaces/${world.home}/editions`, body)).status).toBe(403);
    expect((await world.outsider.post(`/workspaces/${world.home}/editions`, body)).status).toBe(
      404,
    );
    expect((await world.outsider.get(`/workspaces/${world.home}/media`)).status).toBe(404);
  });

  it("rejects invalid input", async () => {
    const post = (edition: object) =>
      world.editor.post(`/workspaces/${world.home}/editions`, { edition, copy: {} });
    expect((await post({ type: "book", title: "" })).status).toBe(400);
    expect((await post({ type: "book", title: "Mort", format: "lp" })).status).toBe(400);
    expect((await post({ type: "book", title: "Mort", barcode: "123" })).status).toBe(400);
    expect((await post({ type: "game", title: "Catan" })).status).toBe(400);
  });

  it("offers the existing edition for a barcode that is already there, in any notation", async () => {
    const id = await add(world.editor, { ...mort, barcode: "978-0-552-13106-3" });
    const res = await world.editor.post(`/workspaces/${world.home}/editions`, {
      edition: { type: "book", title: "Mort (again)", barcode: "0552131067" },
      copy: {},
    });
    expect(res.status).toBe(409);
    expect(await json(res)).toEqual({
      error: "barcode_exists",
      editionId: id,
      title: "Mort",
      copies: 1,
    });

    // Another copy instead.
    const copy = await world.editor.post(`/workspaces/${world.home}/editions/${id}/copies`, {
      condition: "like_new",
    });
    expect(copy.status).toBe(201);
    expect(await list(world.editor)).toMatchObject({ total: 1, items: [{ copies: 2 }] });
  });

  it("allows the same barcode in another collection and editions without barcode", async () => {
    await add(world.owner, mort);
    await add(world.owner, mort, {}, world.other);
    await add(world.owner, { type: "music", title: "Animals" });
    await add(world.owner, { type: "music", title: "Animals" });
    expect((await list(world.owner)).total).toBe(3);
  });
});

describe("the list", () => {
  beforeEach(async () => {
    const editor = world.editor;
    await add(editor, mort);
    await add(editor, {
      type: "book",
      title: "Der Hobbit",
      creators: [{ name: "J. R. R. Tolkien", role: "author" }],
      year: 1937,
      format: "hardcover",
    });
    await add(editor, {
      type: "film",
      title: "Mad Max: Fury Road",
      creators: [{ name: "George Miller", role: "director" }],
      year: 2015,
      format: "uhd",
      details: { editionName: "Steelbook" },
    });
    await add(editor, {
      type: "music",
      title: "The Wall",
      creators: [{ name: "Pink Floyd", role: "artist" }],
      year: 1979,
      format: "lp",
      barcode: "0724383124329",
      details: { catalogueNumber: "SHDW 411", country: "UK" },
    });
    await add(editor, { type: "other", title: "Weltkarte, Puzzle" });
  });

  it("sorts by recently added, title, creator and year", async () => {
    expect(titles(await list(world.viewer))).toEqual([
      "Weltkarte, Puzzle",
      "The Wall",
      "Mad Max: Fury Road",
      "Der Hobbit",
      "Mort",
    ]);
    // Leading articles don't count: "Der Hobbit" under H, "The Wall" under W.
    expect(titles(await list(world.viewer, "?sort=title"))).toEqual([
      "Der Hobbit",
      "Mad Max: Fury Road",
      "Mort",
      "The Wall",
      "Weltkarte, Puzzle",
    ]);
    // Without a creator last.
    expect(titles(await list(world.viewer, "?sort=creator"))).toEqual([
      "Mad Max: Fury Road",
      "Der Hobbit",
      "The Wall",
      "Mort",
      "Weltkarte, Puzzle",
    ]);
    expect(titles(await list(world.viewer, "?sort=year"))).toEqual([
      "Der Hobbit",
      "The Wall",
      "Mort",
      "Mad Max: Fury Road",
      "Weltkarte, Puzzle",
    ]);
  });

  it("filters by type and format", async () => {
    expect(titles(await list(world.viewer, "?type=book&sort=title"))).toEqual([
      "Der Hobbit",
      "Mort",
    ]);
    expect(titles(await list(world.viewer, "?type=book&format=hardcover"))).toEqual(["Der Hobbit"]);
    expect((await world.viewer.get(`/workspaces/${world.home}/media?type=game`)).status).toBe(400);
  });

  it("searches title, creators, catalogue number and barcode, despite typos", async () => {
    const search = async (q: string) =>
      titles(await list(world.viewer, `?q=${encodeURIComponent(q)}&sort=title`));
    expect(await search("hobbit")).toEqual(["Der Hobbit"]);
    expect(await search("tolkien")).toEqual(["Der Hobbit"]);
    expect(await search("pratchet")).toEqual(["Mort"]);
    expect(await search("Pratchtet")).toEqual(["Mort"]);
    expect(await search("fury mad")).toEqual(["Mad Max: Fury Road"]);
    expect(await search("steelbook")).toEqual(["Mad Max: Fury Road"]);
    expect(await search("SHDW 411")).toEqual(["The Wall"]);
    expect(await search("0-552-13106-7")).toEqual(["Mort"]);
    expect(await search("724383124329")).toEqual(["The Wall"]);
    expect(await search("100%")).toEqual([]);
  });

  it("pages through many editions", async () => {
    const rows = Array.from({ length: PAGE_SIZE + 3 }, (_, i) => ({
      type: "book",
      title: `Book ${i}`,
    }));
    for (const edition of rows) await add(world.editor, edition);
    const first = await list(world.viewer, "?sort=title&type=book");
    expect(first.total).toBe(PAGE_SIZE + 5);
    expect(first.items).toHaveLength(PAGE_SIZE);
    const last = await list(world.viewer, "?sort=title&type=book&page=2");
    expect(last.items).toHaveLength(5);
  });

  it("shows only the collection's own media", async () => {
    expect((await list(world.owner, "", world.other)).total).toBe(0);
  });
});

describe("editing", () => {
  it("replaces the edition and recomputes its sort and search keys", async () => {
    const id = await add(world.editor, mort);
    const res = await world.editor.put(`/workspaces/${world.home}/editions/${id}`, {
      ...mort,
      title: "Gevatter Tod",
      sortTitle: null,
      language: "de",
    });
    expect(res.status).toBe(200);
    expect(titles(await list(world.viewer, "?q=gevatter"))).toEqual(["Gevatter Tod"]);
    expect(await list(world.viewer, "?q=mort")).toMatchObject({ total: 0 });
  });

  it("refuses a barcode another edition has", async () => {
    const first = await add(world.editor, mort);
    const second = await add(world.editor, { type: "book", title: "Sourcery" });
    const res = await world.editor.put(`/workspaces/${world.home}/editions/${second}`, {
      type: "book",
      title: "Sourcery",
      barcode: mort.barcode,
    });
    expect(res.status).toBe(409);
    expect(await json(res)).toMatchObject({ editionId: first });
    // Keeping its own barcode is fine.
    expect(
      (await world.editor.put(`/workspaces/${world.home}/editions/${first}`, mort)).status,
    ).toBe(200);
  });

  it("is for editors, and ids of other collections are not found", async () => {
    const id = await add(world.editor, mort);
    expect((await world.viewer.put(`/workspaces/${world.home}/editions/${id}`, mort)).status).toBe(
      403,
    );
    // The owner is a member of "Other", but the edition isn't there.
    expect((await world.owner.put(`/workspaces/${world.other}/editions/${id}`, mort)).status).toBe(
      404,
    );
    expect((await world.owner.get(`/workspaces/${world.other}/editions/${id}`)).status).toBe(404);
    expect((await world.owner.get(`/workspaces/${world.home}/editions/not-a-uuid`)).status).toBe(
      404,
    );
  });
});

describe("copies", () => {
  it("are added, changed and deleted; the last one takes the edition with it", async () => {
    const id = await add(world.editor, mort);
    const base = `/workspaces/${world.home}/editions/${id}`;
    const second = await json<{ id: string }>(
      await world.editor.post(`${base}/copies`, { condition: "poor", note: "Coffee stain" }),
    );
    const detail = await json<{ copies: { id: string; note: string | null }[] }>(
      await world.editor.get(base),
    );
    expect(detail.copies.map((copy) => copy.note)).toEqual([null, "Coffee stain"]);
    const [first] = detail.copies;
    if (!first) throw new Error("no copy");

    expect(
      (await world.editor.put(`${base}/copies/${second.id}`, { condition: "acceptable" })).status,
    ).toBe(200);

    expect(await json(await world.editor.delete(`${base}/copies/${second.id}`))).toEqual({
      editionDeleted: false,
      wished: false,
    });
    expect(await json(await world.editor.delete(`${base}/copies/${first.id}`))).toEqual({
      editionDeleted: true,
      wished: false,
    });
    expect((await world.editor.get(base)).status).toBe(404);
  });

  it("keep the currency their price was entered in", async () => {
    const id = await add(world.editor, mort, { purchasePrice: 1200 });
    const base = `/workspaces/${world.home}/editions/${id}`;
    expect(
      (await world.owner.put(`/workspaces/${world.home}/collection-settings`, { currency: "GBP" }))
        .status,
    ).toBe(200);
    const added = await json<{ id: string }>(
      await world.editor.post(`${base}/copies`, { purchasePrice: 800 }),
    );
    const detail = await json<{ copies: { id: string; purchaseCurrency: string | null }[] }>(
      await world.editor.get(base),
    );
    expect(detail.copies.map((copy) => copy.purchaseCurrency)).toEqual(["EUR", "GBP"]);
    // Editing sends the stored currency back.
    const [first] = detail.copies;
    await world.editor.put(`${base}/copies/${first?.id}`, {
      purchasePrice: 1300,
      purchaseCurrency: "EUR",
    });
    await world.editor.put(`${base}/copies/${added.id}`, { purchasePrice: null });
    const after = await json<{ copies: { purchaseCurrency: string | null }[] }>(
      await world.editor.get(base),
    );
    expect(after.copies.map((copy) => copy.purchaseCurrency)).toEqual(["EUR", null]);
  });

  it("can't be reached through another edition", async () => {
    const a = await add(world.editor, mort);
    const b = await add(world.editor, { type: "book", title: "Sourcery" });
    const detail = await json<{ copies: { id: string }[] }>(
      await world.editor.get(`/workspaces/${world.home}/editions/${a}`),
    );
    const copyId = detail.copies[0]?.id;
    const wrong = `/workspaces/${world.home}/editions/${b}/copies/${copyId}`;
    expect((await world.editor.put(wrong, { note: "x" })).status).toBe(404);
    expect((await world.editor.delete(wrong)).status).toBe(404);
  });

  it("go with their edition when it is deleted", async () => {
    const id = await add(world.editor, mort);
    expect((await world.viewer.delete(`/workspaces/${world.home}/editions/${id}`)).status).toBe(
      403,
    );
    expect((await world.editor.delete(`/workspaces/${world.home}/editions/${id}`)).status).toBe(
      204,
    );
    expect((await list(world.editor)).total).toBe(0);
  });
});

describe("covers", () => {
  const png = (width: number, height: number) =>
    sharp({ create: { width, height, channels: 3, background: "#e64980" } })
      .png()
      .toBuffer();

  it("are resized to WebP with a thumbnail and served with an ETag", async () => {
    const id = await add(world.editor, mort);
    const base = `/workspaces/${world.home}/editions/${id}/cover`;
    const res = await world.editor.put(base, {
      data: (await png(1200, 1800)).toString("base64"),
    });
    expect(res.status).toBe(200);
    const { cover } = await json<{ cover: string }>(res);

    const [stored] = await database.db
      .select()
      .from(editionCovers)
      .where(eq(editionCovers.editionId, id));
    if (!stored) throw new Error("no cover stored");
    expect(await sharp(stored.image).metadata()).toMatchObject({
      format: "webp",
      width: 400,
      height: 600,
    });
    expect(await sharp(stored.thumbnail).metadata()).toMatchObject({ width: 80, height: 120 });

    const full = await world.viewer.get(`${base}?v=${cover}`);
    expect(full.status).toBe(200);
    expect(full.headers.get("content-type")).toBe("image/webp");
    const etag = full.headers.get("etag") ?? "";
    expect(etag).toContain(cover);
    const thumb = await world.viewer.get(`${base}?size=thumb`);
    expect((await sharp(Buffer.from(await thumb.arrayBuffer())).metadata()).width).toBe(80);

    expect((await list(world.viewer)).items[0]?.cover).toBe(cover);
  });

  it("are not enlarged", async () => {
    const id = await add(world.editor, mort);
    await world.editor.put(`/workspaces/${world.home}/editions/${id}/cover`, {
      data: (await png(100, 150)).toString("base64"),
    });
    const [stored] = await database.db.select().from(editionCovers);
    expect((await sharp(stored?.image).metadata()).width).toBe(100);
  });

  it("reject what isn't a supported image", async () => {
    const id = await add(world.editor, mort);
    const base = `/workspaces/${world.home}/editions/${id}/cover`;
    const upload = (data: Buffer) => world.editor.put(base, { data: data.toString("base64") });
    expect((await upload(Buffer.from("not an image"))).status).toBe(415);
    const gif = await sharp({ create: { width: 10, height: 10, channels: 3, background: "#000" } })
      .gif()
      .toBuffer();
    expect((await upload(gif)).status).toBe(415);
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>');
    expect((await upload(svg)).status).toBe(415);
    expect((await upload(Buffer.alloc(11 * 1024 * 1024))).status).toBe(413);
  });

  it("are removed by editors only, and with their edition", async () => {
    const id = await add(world.editor, mort);
    const base = `/workspaces/${world.home}/editions/${id}/cover`;
    await world.editor.put(base, { data: (await png(10, 10)).toString("base64") });
    expect((await world.viewer.delete(base)).status).toBe(403);
    expect((await world.viewer.put(base, { data: "" })).status).toBe(403);
    expect((await world.editor.delete(base)).status).toBe(204);
    expect((await world.viewer.get(base)).status).toBe(404);

    await world.editor.put(base, { data: (await png(10, 10)).toString("base64") });
    await database.db.delete(editions).where(eq(editions.id, id));
    expect(await database.db.select().from(editionCovers)).toEqual([]);
  });
});

describe("collection settings", () => {
  it("default to EUR and are changed by owners only", async () => {
    const path = `/workspaces/${world.home}/collection-settings`;
    expect(await json(await world.viewer.get(path))).toEqual({ currency: "EUR" });
    expect((await world.editor.put(path, { currency: "GBP" })).status).toBe(403);
    expect((await world.owner.put(path, { currency: "XYZ" })).status).toBe(400);
    expect((await world.owner.put(path, { currency: "CHF" })).status).toBe(200);
    expect(await json(await world.viewer.get(path))).toEqual({ currency: "CHF" });
  });
});
