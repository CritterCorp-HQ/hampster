/** What copies and wishes have to do with each other (HAM-6, ADR 0110). */
import type { Copy } from "@hampster/core";
import { eq, sql } from "drizzle-orm";
import type { Database } from "../db/client.ts";
import { copies, wishes } from "../db/schema.ts";

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];

/** Adds a copy; the edition stops being a wish, because it is owned now. */
export async function insertCopy(
  tx: Tx,
  editionId: string,
  values: Partial<Omit<typeof copies.$inferInsert, "editionId">> | Copy,
) {
  const [created] = await tx
    .insert(copies)
    .values({ editionId, ...values })
    .returning({ id: copies.id });
  await tx.delete(wishes).where(eq(wishes.editionId, editionId));
  return created;
}

/** The number of copies of an edition, for a query on `editions`. */
// `editions.id` is written out: without a join drizzle leaves it unqualified, and it would read as `copies.id`.
export const copyCount = sql<number>`(select count(*)::int from ${copies} where ${copies.editionId} = "editions"."id")`;
