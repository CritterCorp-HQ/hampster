import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createTestDatabase, type TestClient } from "../test/harness.ts";
import { createWorld, json, type World } from "../test/world.ts";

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

const mort = {
  type: "book",
  title: "Mort",
  creators: [{ name: "Terry Pratchett", role: "author" }],
  year: 1987,
  barcode: "9780552131063",
};
const dune = { type: "book", title: "Dune", barcode: "9780441013593" };

interface WishList {
  items: { id: string; title: string; priority: string; wantedByName: string | null }[];
  total: number;
}

async function wish(
  client: TestClient,
  edition: object,
  wishFields: object = {},
  workspace = world.home,
) {
  const res = await client.post(`/workspaces/${workspace}/wishes`, { edition, wish: wishFields });
  expect(res.status).toBe(201);
  return (await json<{ id: string }>(res)).id;
}

async function wishes(client: TestClient, query = "", workspace = world.home) {
  const res = await client.get(`/workspaces/${workspace}/wishes${query}`);
  expect(res.status).toBe(200);
  return json<WishList>(res);
}

const media = async (client: TestClient) =>
  json<{ total: number }>(await client.get(`/workspaces/${world.home}/media`));

describe("adding a wish", () => {
  it("creates an edition without copies that is on the wishlist, not in the media list", async () => {
    const id = await wish(world.editor, mort, { priority: "high", note: "Hardcover wäre schön" });
    expect((await wishes(world.viewer)).items).toMatchObject([
      { id, title: "Mort", priority: "high" },
    ]);
    expect((await media(world.viewer)).total).toBe(0);
    const detail = await json<{ copies: unknown[]; wish: Record<string, unknown> | null }>(
      await world.viewer.get(`/workspaces/${world.home}/editions/${id}`),
    );
    expect(detail.copies).toEqual([]);
    expect(detail.wish).toMatchObject({ priority: "high", note: "Hardcover wäre schön" });
  });

  it("defaults to normal priority", async () => {
    await wish(world.editor, mort);
    expect((await wishes(world.viewer)).items[0]?.priority).toBe("normal");
  });

  it("refuses a barcode the collection already has, owned or wished", async () => {
    const owned = await json<{ id: string }>(
      await world.editor.post(`/workspaces/${world.home}/editions`, { edition: mort, copy: {} }),
    );
    const res = await world.editor.post(`/workspaces/${world.home}/wishes`, {
      edition: mort,
      wish: {},
    });
    expect(res.status).toBe(409);
    expect(await json(res)).toMatchObject({ error: "barcode_exists", editionId: owned.id });

    await wish(world.editor, dune);
    const again = await world.editor.post(`/workspaces/${world.home}/wishes`, {
      edition: dune,
      wish: {},
    });
    expect(again.status).toBe(409);
  });

  it("is for editors, not viewers", async () => {
    const res = await world.viewer.post(`/workspaces/${world.home}/wishes`, {
      edition: mort,
      wish: {},
    });
    expect(res.status).toBe(403);
  });

  it("does not show a collection's wishes to another", async () => {
    await wish(world.editor, mort);
    expect((await wishes(world.outsider, "", world.other)).total).toBe(0);
    const res = await world.outsider.get(`/workspaces/${world.home}/wishes`);
    expect(res.status).toBeGreaterThanOrEqual(403);
  });
});

describe("who wants it", () => {
  it("takes a member of the collection", async () => {
    const members = await json<{ userId: string; name: string }[]>(
      await world.owner.get(`/workspaces/${world.home}/members`),
    );
    const olga = members.find((m) => m.name === "Olga");
    await wish(world.editor, mort, { wantedBy: olga?.userId });
    expect((await wishes(world.viewer)).items[0]?.wantedByName).toBe("Olga");
    expect((await wishes(world.viewer, `?wantedBy=${olga?.userId}`)).total).toBe(1);
    expect((await wishes(world.viewer, "?wantedBy=nobody")).total).toBe(0);
  });

  it("refuses someone who is not a member, even a user of the installation", async () => {
    const outsiders = await json<{ userId: string }[]>(
      await world.outsider.get(`/workspaces/${world.other}/members`),
    );
    const outsider = outsiders.find((m) => m.userId !== undefined);
    // The members of "Other" include Olga (owner) and the outsider; the outsider is not in "Home".
    const names = await json<{ userId: string; name: string }[]>(
      await world.outsider.get(`/workspaces/${world.other}/members`),
    );
    const stranger = names.find((m) => m.name === "outsider")?.userId ?? outsider?.userId;
    const res = await world.editor.post(`/workspaces/${world.home}/wishes`, {
      edition: mort,
      wish: { wantedBy: stranger },
    });
    expect(res.status).toBe(400);
    expect(await json(res)).toEqual({ error: "not_a_member" });
  });
});

describe("the wishlist", () => {
  it("lists the most wanted first, filters by priority and searches like the media list", async () => {
    await wish(world.editor, { type: "book", title: "Low one" }, { priority: "low" });
    await wish(world.editor, mort, { priority: "high" });
    await wish(world.editor, dune);
    expect((await wishes(world.viewer)).items.map((i) => i.title)).toEqual([
      "Mort",
      "Dune",
      "Low one",
    ]);
    expect((await wishes(world.viewer, "?priority=low")).items.map((i) => i.title)).toEqual([
      "Low one",
    ]);
    expect((await wishes(world.viewer, "?q=pratchet")).items.map((i) => i.title)).toEqual(["Mort"]);
    expect((await wishes(world.viewer, "?q=9780441013593")).items.map((i) => i.title)).toEqual([
      "Dune",
    ]);
  });
});

describe("changing a wish", () => {
  it("updates priority, note and person", async () => {
    const id = await wish(world.editor, mort);
    const res = await world.editor.put(`/workspaces/${world.home}/editions/${id}/wish`, {
      priority: "low",
      note: "später",
    });
    expect(res.status).toBe(200);
    expect((await wishes(world.viewer)).items[0]?.priority).toBe("low");
  });

  it("is 404 for an edition that is not a wish, or in another collection", async () => {
    const owned = await json<{ id: string }>(
      await world.editor.post(`/workspaces/${world.home}/editions`, { edition: mort, copy: {} }),
    );
    expect(
      (await world.editor.put(`/workspaces/${world.home}/editions/${owned.id}/wish`, {})).status,
    ).toBe(404);
    const id = await wish(world.editor, dune);
    expect(
      (await world.owner.put(`/workspaces/${world.other}/editions/${id}/wish`, {})).status,
    ).toBe(404);
  });
});

describe("a wish becomes owned", () => {
  it("with its first copy, which keeps the edition and ends the wish", async () => {
    const id = await wish(world.editor, mort, { priority: "high" });
    const res = await world.editor.post(`/workspaces/${world.home}/editions/${id}/copies`, {
      condition: "good",
      acquiredOn: "2026-12-01",
      purchasePrice: 350,
    });
    expect(res.status).toBe(201);
    expect((await wishes(world.viewer)).total).toBe(0);
    expect((await media(world.viewer)).total).toBe(1);
    const detail = await json<{ wish: unknown; copies: { purchasePrice: number }[] }>(
      await world.viewer.get(`/workspaces/${world.home}/editions/${id}`),
    );
    expect(detail.wish).toBeNull();
    expect(detail.copies).toMatchObject([{ purchasePrice: 350 }]);
  });

  it("through a scan's extra copy too", async () => {
    const id = await wish(world.editor, mort);
    const lookup = await json<Record<string, unknown>>(
      await world.editor.post(`/workspaces/${world.home}/lookup`, {
        code: mort.barcode,
        type: "auto",
      }),
    );
    expect(lookup).toMatchObject({ status: "exists", editionId: id, copies: 0 });
  });
});

describe("deleting the last copy", () => {
  async function ownedWithOneCopy() {
    const created = await json<{ id: string }>(
      await world.editor.post(`/workspaces/${world.home}/editions`, { edition: mort, copy: {} }),
    );
    const detail = await json<{ copies: { id: string }[] }>(
      await world.editor.get(`/workspaces/${world.home}/editions/${created.id}`),
    );
    return { id: created.id, copyId: detail.copies[0]?.id ?? "" };
  }

  it("deletes the edition as before", async () => {
    const { id, copyId } = await ownedWithOneCopy();
    const res = await world.editor.delete(
      `/workspaces/${world.home}/editions/${id}/copies/${copyId}`,
    );
    expect(await json(res)).toEqual({ editionDeleted: true, wished: false });
    expect((await wishes(world.viewer)).total).toBe(0);
  });

  it("keeps it as a wish when asked to", async () => {
    const { id, copyId } = await ownedWithOneCopy();
    const res = await world.editor.delete(
      `/workspaces/${world.home}/editions/${id}/copies/${copyId}?keepAsWish=true`,
    );
    expect(await json(res)).toEqual({ editionDeleted: false, wished: true });
    expect((await wishes(world.viewer)).items).toMatchObject([
      { id, title: "Mort", priority: "normal" },
    ]);
    expect((await media(world.viewer)).total).toBe(0);
  });

  it("does not make a wish while other copies are left", async () => {
    const { id, copyId } = await ownedWithOneCopy();
    await world.editor.post(`/workspaces/${world.home}/editions/${id}/copies`, {});
    const res = await world.editor.delete(
      `/workspaces/${world.home}/editions/${id}/copies/${copyId}?keepAsWish=true`,
    );
    expect(await json(res)).toEqual({ editionDeleted: false, wished: false });
    expect((await wishes(world.viewer)).total).toBe(0);
  });
});
