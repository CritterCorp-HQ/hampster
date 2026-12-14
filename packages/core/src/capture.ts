/**
 * Capture through stored scans (HAM-3, ADR 0106): the states of a scan and the copy defaults that
 * apply to everything a capture session adds.
 */
import type { z } from "zod";
import { copyInputSchema } from "./catalog.ts";

/**
 * - `waiting`, `processing`: not decided yet (the background worker is on it).
 * - `added`: edition and copy exist.
 * - `no_data`, `exists`, `unreachable`: in the queue "Zu klären", each with its own actions.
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
