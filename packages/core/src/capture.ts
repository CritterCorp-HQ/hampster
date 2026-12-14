/**
 * Capture through stored scans (HAM-3, ADR 0106): the states of a scan and the copy defaults that
 * apply to everything a capture session adds.
 */
import { z } from "zod";
import { copyInputSchema } from "./catalog.ts";
import { SOURCED_TYPES } from "./lookup.ts";

/**
 * - `waiting`, `processing`: not decided yet (the background worker is on it).
 * - `added`: edition and copy exist.
 * - `no_data`, `exists`, `unreachable`, `ambiguous`: in the queue "Zu klären", each with its own
 *   actions (`ambiguous`: several releases fit, a person picks one, HAM-5).
 * - `resolved`: a queue entry that was dealt with (added by hand, another copy, …).
 * - `discarded`, `undone`: dropped from the queue / taken back from the list of last scans.
 */
export const SCAN_STATUSES = [
  "waiting",
  "processing",
  "added",
  "no_data",
  "exists",
  "unreachable",
  "ambiguous",
  "resolved",
  "discarded",
  "undone",
] as const;
export type ScanStatus = (typeof SCAN_STATUSES)[number];

/** The states of the queue: they need a decision and are kept until someone makes it. */
export const QUEUE_STATUSES = [
  "no_data",
  "exists",
  "unreachable",
  "ambiguous",
] as const satisfies readonly ScanStatus[];
export type QueueStatus = (typeof QUEUE_STATUSES)[number];

/** Scans the worker still has to process. */
export const OPEN_STATUSES = ["waiting", "processing"] as const satisfies readonly ScanStatus[];

/** Finished scans are deleted after this many days; the queue is never cleaned up. */
export const SCAN_RETENTION_DAYS = 30;

export const isQueueStatus = (status: string): status is QueueStatus =>
  (QUEUE_STATUSES as readonly string[]).includes(status);

/** "Für alle Exemplare": condition and purchase date, nothing else (no price, no location). */
export const copyDefaultsSchema = copyInputSchema.pick({ condition: true, acquiredOn: true });
export type CopyDefaults = z.output<typeof copyDefaultsSchema>;

/**
 * The type choice of the capture screen (ADR 0107): `auto` routes by the code (an ISBN to the
 * book sources, any other EAN to the others), a fixed type asks only that type's sources.
 */
export const SCAN_TYPES = ["auto", ...SOURCED_TYPES] as const;
export const scanTypeSchema = z.enum(SCAN_TYPES);
export type ScanType = z.infer<typeof scanTypeSchema>;

/** Candidates an `ambiguous` scan lists at most; more are found through the search. */
export const MAX_SCAN_CANDIDATES = 10;
