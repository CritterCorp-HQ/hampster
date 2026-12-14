import { creatorSortKey, searchText, titleSortKey } from "@hampster/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { copies, editions } from "../db/schema.ts";
import { createTestDatabase } from "../test/harness.ts";
import { createWorld, json, type World } from "../test/world.ts";

/** HAM-1: the list stays fast with 10,000 editions. Generated directly, not through the API. */
const EDITIONS = 10_000;
/** Generous for PGlite (WebAssembly) on a busy CI runner; real PostgreSQL is much faster. */
const BUDGET_MS = 3000;

let database: Awaited<ReturnType<typeof createTestDatabase>>;
let world: World;

beforeAll(async () => {
  database = await createTestDatabase();
  world = await createWorld(database);
  const words = ["Night", "Watch", "Colour", "Magic", "Guards", "Small", "Gods", "Wyrd", "Sisters"];
  const names = [
    "Terry Pratchett",
    "Ursula K. Le Guin",
    "Pink Floyd",
    "George Miller",
    "Iain Banks",
  ];
  for (let start = 0; start < EDITIONS; start += 1000) {
    const rows = Array.from({ length: 1000 }, (_, offset) => {
      const i = start + offset;
      const title = `${words[i % words.length]} ${words[(i * 7) % words.length]} ${i}`;
      const creators = [{ name: names[i % names.length] as string, role: "author" }];
      return {
        workspaceId: world.home,
        type: ["book", "film", "music", "other"][i % 4] as string,
        title,
        creators,
        titleSortKey: titleSortKey(title),
        creatorSortKey: creatorSortKey(creators),
        searchText: searchText({ title, creators }),
      };
    });
    const created = await database.db.insert(editions).values(rows).returning({ id: editions.id });
    await database.db.insert(copies).values(created.map(({ id }) => ({ editionId: id })));
  }
}, 120_000);
afterAll(() => database.close());

describe(`the list with ${EDITIONS} editions`, () => {
  it.each([
    ["recently added", "?sort=added"],
    ["by title", "?sort=title"],
    ["by creator, last page", "?sort=creator&page=200"],
    ["filtered by type", "?type=music&sort=year"],
    ["searched", "?q=guards%20pratchett&sort=title"],
    ["searched with a typo", "?q=pratchtet"],
  ])("answers quickly: %s", async (_, query) => {
    const started = performance.now();
    const res = await world.viewer.get(`/workspaces/${world.home}/media${query}`);
    const elapsed = performance.now() - started;
    expect(res.status).toBe(200);
    const body = await json<{ total: number; items: unknown[] }>(res);
    expect(body.total).toBeGreaterThan(0);
    expect(elapsed).toBeLessThan(BUDGET_MS);
  });
});
