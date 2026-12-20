/**
 * Database schema. Conventions (see docs/platform.md#conventions):
 * - Everything a user can see belongs to exactly one workspace.
 * - Platform tables (users, auth, workspaces, invitations) come first, domain tables after them.
 */
import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  customType,
  date,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

const id = () => uuid().primaryKey().default(sql`gen_random_uuid()`);
const createdAt = () => timestamp({ withTimezone: true }).notNull().defaultNow();
const updatedAt = () =>
  timestamp({ withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date());

// --- Users & sharing ---------------------------------------------------------

/** `owner` administers the whole installation (system page, updates); there is exactly one. */
export const instanceRole = pgEnum("instance_role", ["owner", "member"]);

/**
 * Matches better-auth's core `user` model (ADR 0007) plus `instanceRole`. The first
 * account created on a fresh installation becomes the instance owner; the partial
 * unique index makes "exactly one owner" race-safe at the database level.
 */
export const users = pgTable(
  "users",
  {
    id: text().primaryKey(),
    name: text().notNull(),
    email: text().notNull().unique(),
    emailVerified: boolean().notNull().default(false),
    image: text(),
    instanceRole: instanceRole().notNull().default("member"),
    /** better-auth's two-factor plugin (ADR 0021): true once a TOTP secret was verified. */
    twoFactorEnabled: boolean().notNull().default(false),
    /**
     * Set when the instance owner disabled the account (ADR 0024): no sign-in, no valid session.
     * Reversible; the data stays. `null` = active.
     */
    disabledAt: timestamp({ withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("users_one_instance_owner")
      .on(t.instanceRole)
      .where(sql`${t.instanceRole} = 'owner'`),
  ],
);

// better-auth's session, account (login methods, incl. the password hash) and verification tables.
export const sessions = pgTable(
  "sessions",
  {
    id: text().primaryKey(),
    userId: text()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    token: text().notNull().unique(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    ipAddress: text(),
    userAgent: text(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index().on(t.userId)],
);

/** Login methods of a user (better-auth calls this "account"; ours are money accounts). */
export const authAccounts = pgTable(
  "auth_accounts",
  {
    id: text().primaryKey(),
    userId: text()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** The user's id at the provider; for email + password this is the user id itself. */
    accountId: text().notNull(),
    /** `credential` for email + password, later the OIDC provider's id. */
    providerId: text().notNull(),
    accessToken: text(),
    refreshToken: text(),
    idToken: text(),
    accessTokenExpiresAt: timestamp({ withTimezone: true }),
    refreshTokenExpiresAt: timestamp({ withTimezone: true }),
    scope: text(),
    /** scrypt hash, never the password. */
    password: text(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index().on(t.userId)],
);

export const verifications = pgTable(
  "verifications",
  {
    id: text().primaryKey(),
    identifier: text().notNull(),
    value: text().notNull(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index().on(t.identifier)],
);

/**
 * TOTP secret and backup codes of a user (better-auth `twoFactor` plugin, ADR 0021). Both are
 * stored encrypted with `APP_SECRET`. A row with `verified = false` is a setup in progress; sign-in
 * only asks for the second factor once the user's `two_factor_enabled` is true.
 */
export const twoFactors = pgTable(
  "two_factors",
  {
    id: text().primaryKey(),
    userId: text()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    secret: text().notNull(),
    backupCodes: text().notNull(),
    verified: boolean().notNull().default(true),
    failedVerificationCount: integer().notNull().default(0),
    lockedUntil: timestamp({ withTimezone: true }),
  },
  (t) => [index().on(t.userId)],
);

// Session id identifies the issuing login for remote revocation. Recognition survives logout.
export const knownDevices = pgTable(
  "known_devices",
  {
    tokenHash: text().primaryKey(),
    userId: text()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    sessionId: text().notNull(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    failures: integer().notNull().default(0),
    lockedUntil: timestamp({ withTimezone: true }),
    updatedAt: updatedAt(),
  },
  (t) => [index().on(t.userId)],
);

/**
 * Wrong-password counter per account (ADR 0023), keyed by the lower-cased sign-in email — also
 * for emails without an account, so unknown and known emails behave the same. Not a foreign key
 * for that reason. Rows are removed on a successful sign-in.
 */
export const signInAttempts = pgTable("sign_in_attempts", {
  email: text().primaryKey(),
  failures: integer().notNull().default(0),
  lockedUntil: timestamp({ withTimezone: true }),
  updatedAt: updatedAt(),
});

export const workspaces = pgTable("workspaces", {
  id: id(),
  name: text().notNull(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const memberRole = pgEnum("member_role", ["owner", "editor", "viewer"]);

export const workspaceMembers = pgTable(
  "workspace_members",
  {
    workspaceId: uuid()
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    userId: text()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: memberRole().notNull().default("editor"),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.workspaceId, t.userId] })],
);

/** One-time link that lets a person join a workspace (and sign up, once the instance is closed). */
export const invitations = pgTable(
  "invitations",
  {
    id: id(),
    workspaceId: uuid()
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    role: memberRole().notNull(),
    /** If set, only this address (case-insensitive) can accept. */
    email: text(),
    /** SHA-256 of the token in the link; the token itself is never stored. */
    tokenHash: text().notNull().unique(),
    createdBy: text()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    acceptedAt: timestamp({ withTimezone: true }),
    acceptedBy: text().references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.workspaceId)],
);

// --- Domain ------------------------------------------------------------------
//
// The app's own tables go here; each one belongs to a workspace (`workspaceId`, cascade).

const bytea = customType<{ data: Uint8Array; driverData: Uint8Array }>({
  dataType: () => "bytea",
});

/**
 * Settings of a collection (the workspace, ADR 0100) that only Hampster has. A missing row means
 * the defaults.
 */
export const collectionSettings = pgTable("collection_settings", {
  workspaceId: uuid()
    .primaryKey()
    .references(() => workspaces.id, { onDelete: "cascade" }),
  /** ISO 4217; purchase prices are entered in it (ADR 0102). */
  currency: text().notNull().default("EUR"),
  updatedAt: updatedAt(),
});

/**
 * What has a barcode and metadata (ADR 0103): common columns plus `details`, the type-specific
 * fields validated by `DETAILS_SCHEMAS` in `@hampster/core`. The sort keys and the search text are
 * derived from the other columns on every write (`titleSortKey`, `creatorSortKey`, `searchText`).
 */
export const editions = pgTable(
  "editions",
  {
    id: id(),
    workspaceId: uuid()
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    /** `MediaType`: book, film, music, other. */
    type: text().notNull(),
    format: text(),
    title: text().notNull(),
    subtitle: text(),
    /** Ordered `{ name, role }[]`. */
    creators: jsonb().$type<{ name: string; role: string }[]>().notNull().default([]),
    year: integer(),
    publisher: text(),
    language: text(),
    /** EAN-13; unique per collection when set. */
    barcode: text(),
    note: text(),
    /** Overrides the computed sort key, as the person typed it. */
    sortTitle: text(),
    details: jsonb().$type<Record<string, unknown>>().notNull().default({}),
    titleSortKey: text().notNull(),
    creatorSortKey: text().notNull().default(""),
    searchText: text().notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("editions_barcode_per_workspace")
      .on(t.workspaceId, t.barcode)
      .where(sql`${t.barcode} is not null`),
    index().on(t.workspaceId, t.titleSortKey),
    index().on(t.workspaceId, t.creatorSortKey),
    index().on(t.workspaceId, t.createdAt),
    index().on(t.workspaceId, t.type, t.format),
    index("editions_search_text_trgm").using("gin", t.searchText.op("gin_trgm_ops")),
  ],
);

/** A physical piece of an edition in the collection. */
export const copies = pgTable(
  "copies",
  {
    id: id(),
    editionId: uuid()
      .notNull()
      .references(() => editions.id, { onDelete: "cascade" }),
    /** `Condition`, or null if not graded. */
    condition: text(),
    acquiredOn: date({ mode: "string" }),
    /** Minor units of `purchaseCurrency` (ADR 0102). */
    purchasePrice: bigint({ mode: "number" }),
    purchaseCurrency: text(),
    note: text(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index().on(t.editionId)],
);

/**
 * An edition the collection wishes for and has no copy of yet (HAM-6, ADR 0110). Adding the first
 * copy deletes the row; the edition stays.
 */
export const wishes = pgTable(
  "wishes",
  {
    editionId: uuid()
      .primaryKey()
      .references(() => editions.id, { onDelete: "cascade" }),
    /** `WishPriority`. */
    priority: text().notNull().default("normal"),
    note: text(),
    /** A member of the collection; not a constraint beyond the user, the API checks the membership. */
    wantedBy: text().references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index().on(t.priority)],
);

/** An edition's cover (ADR 0104): WebP, at most 600 px, plus a 120 px thumbnail. */
export const editionCovers = pgTable("edition_covers", {
  editionId: uuid()
    .primaryKey()
    .references(() => editions.id, { onDelete: "cascade" }),
  image: bytea().notNull(),
  thumbnail: bytea().notNull(),
  /** Content hash: the `ETag` and the cache-busting part of the URL. */
  hash: text().notNull(),
  updatedAt: updatedAt(),
});

/**
 * Where an edition's data came from (ADR 0105): the normalised values the sources delivered, their
 * raw responses and the cover hashes. A field counts as corrected when the edition's value differs
 * from `values`. Belongs to the edition (cascading delete); a changed barcode discards it.
 */
export const editionSnapshots = pgTable("edition_snapshots", {
  editionId: uuid()
    .primaryKey()
    .references(() => editions.id, { onDelete: "cascade" }),
  /** The barcode that was looked up; null for a release picked from a search without barcode. */
  barcode: text(),
  /** `SourceId[]` that contributed. */
  sources: jsonb().$type<string[]>().notNull(),
  fetchedAt: timestamp({ withTimezone: true }).notNull(),
  /** `SourceValues` as merged. */
  values: jsonb().$type<Record<string, unknown>>().notNull(),
  /** The responses by source id. */
  raw: jsonb().$type<Record<string, string>>().notNull().default({}),
  /** Hash of the processed cover the source delivered. */
  coverSourceHash: text(),
  /** Hash of the cover as stored from it. */
  coverStoredHash: text(),
  /** The sources' release IDs (`ReleaseIds`); a refresh asks for these before the barcode. */
  releaseIds: jsonb().$type<Record<string, string>>().notNull().default({}),
});

/** A collection's switch and last outcomes per data source; a missing row means enabled. */
export const dataSources = pgTable(
  "data_sources",
  {
    workspaceId: uuid()
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    /** `SourceId`. */
    source: text().notNull(),
    enabled: boolean().notNull().default(true),
    lastSuccessAt: timestamp({ withTimezone: true }),
    lastErrorAt: timestamp({ withTimezone: true }),
    lastError: text(),
    /** The source's credential (a token), sealed with `SecretBox`; null: not set up. */
    credentials: text(),
  },
  (t) => [primaryKey({ columns: [t.workspaceId, t.source] })],
);

/**
 * A recognised or typed barcode of the capture screen (HAM-3, ADR 0106). It is stored first and
 * processed in the background; the open ones of the queue ("Zu klären") live here until someone
 * decides. Finished scans are deleted after 30 days.
 */
export const scans = pgTable(
  "scans",
  {
    id: id(),
    workspaceId: uuid()
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    /** Who scanned it; the list of last scans shows one's own. */
    createdBy: text().references(() => users.id, { onDelete: "set null" }),
    /** Normalised EAN-13. */
    code: text().notNull(),
    /** The "Für alle Exemplare" values of that moment. */
    condition: text(),
    acquiredOn: date({ mode: "string" }),
    /** `ScanStatus`. */
    status: text().notNull().default("waiting"),
    /** The edition this scan added or ran into (`exists`). */
    editionId: uuid().references(() => editions.id, { onDelete: "set null" }),
    /** The copy this scan created, for "Rückgängig". */
    copyId: uuid().references(() => copies.id, { onDelete: "set null" }),
    /** Whether this scan created the edition (undo then removes it with its last copy). */
    createdEdition: boolean().notNull().default(false),
    /** The title at that moment, for the lists when the edition is gone. */
    title: text(),
    /** The type choice of that moment (`ScanType`): `auto`, `book`, `music`. */
    mediaType: text().notNull().default("auto"),
    /** The sources' errors for `unreachable`, for the queue. */
    detail: text(),
    /** The merged releases an `ambiguous` scan lists (`ScanCandidate`), at most ten of `total`. */
    candidates: jsonb().$type<{ items: unknown[]; total: number }>(),
    createdAt: createdAt(),
    /** Set when the scan reaches a final state (added, discarded, undone, resolved). */
    finishedAt: timestamp({ withTimezone: true }),
  },
  (t) => [
    index().on(t.workspaceId, t.status),
    index().on(t.workspaceId, t.createdBy, t.createdAt),
    index().on(t.status, t.createdAt),
    index().on(t.finishedAt),
  ],
);
