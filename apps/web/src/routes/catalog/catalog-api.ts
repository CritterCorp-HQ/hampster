/** Queries, mutations and helpers of the catalogue screens (docs/domain/catalog.md). */
import type { Copy, Edition, Wish, WishPriority } from "@hampster/core";
import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "../../api.ts";

export const MEDIA_SORTS = ["added", "title", "creator", "year"] as const;
export type MediaSort = (typeof MEDIA_SORTS)[number];

/** The media list's state in the URL (`?q=…&type=…`). */
export interface MediaSearch {
  q?: string | undefined;
  type?: string | undefined;
  format?: string | undefined;
  sort?: MediaSort | undefined;
  page?: number | undefined;
}

export function parseMediaSearch(search: Record<string, unknown>): MediaSearch {
  const text = (value: unknown) =>
    typeof value === "string" && value.trim() !== "" ? value : undefined;
  const result: MediaSearch = {};
  const q = text(search.q);
  const type = text(search.type);
  const format = text(search.format);
  const sort = MEDIA_SORTS.find((s) => s === search.sort);
  const page = Number(search.page);
  if (q) result.q = q;
  if (type) result.type = type;
  if (format) result.format = format;
  if (sort && sort !== "added") result.sort = sort;
  if (Number.isInteger(page) && page > 1) result.page = page;
  return result;
}

/** Thrown for answers the screens show as a message; `code` is the API's `error`. */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly body: Record<string, unknown>;

  constructor(status: number, code: string, body: Record<string, unknown> = {}) {
    super(code);
    this.status = status;
    this.code = code;
    this.body = body;
  }
}

async function failure(res: Response): Promise<never> {
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  throw new ApiError(res.status, typeof body.error === "string" ? body.error : "failed", body);
}

export const mediaKey = (workspaceId: string) => ["workspaces", workspaceId, "media"] as const;
export const editionKey = (workspaceId: string, editionId: string) =>
  ["workspaces", workspaceId, "editions", editionId] as const;
export const wishesKey = (workspaceId: string) => ["workspaces", workspaceId, "wishes"] as const;
export const settingsKey = (workspaceId: string) =>
  ["workspaces", workspaceId, "collection-settings"] as const;

export const mediaQuery = (workspaceId: string, search: MediaSearch) =>
  queryOptions({
    queryKey: [...mediaKey(workspaceId), search],
    queryFn: async () => {
      const res = await api.workspaces[":workspaceId"].media.$get({
        param: { workspaceId },
        query: {
          ...(search.q && { q: search.q }),
          ...(search.type && { type: search.type as "book" }),
          ...(search.format && { format: search.format }),
          sort: search.sort ?? "added",
          page: String(search.page ?? 1),
        },
      });
      if (!res.ok) return failure(res);
      return res.json();
    },
    placeholderData: (previous) => previous,
  });

/** The wishlist's state in the URL: the media list's, plus the priority and who wants it. */
export interface WishSearch extends MediaSearch {
  priority?: WishPriority | undefined;
  wantedBy?: string | undefined;
}

export const WISH_SORTS = MEDIA_SORTS;

export function parseWishSearch(search: Record<string, unknown>): WishSearch {
  const result: WishSearch = parseMediaSearch(search);
  const priority = (["high", "normal", "low"] as const).find((p) => p === search.priority);
  if (priority) result.priority = priority;
  if (typeof search.wantedBy === "string" && search.wantedBy !== "")
    result.wantedBy = search.wantedBy;
  return result;
}

export const wishesQuery = (workspaceId: string, search: WishSearch) =>
  queryOptions({
    queryKey: [...wishesKey(workspaceId), search],
    queryFn: async () => {
      const res = await api.workspaces[":workspaceId"].wishes.$get({
        param: { workspaceId },
        query: {
          ...(search.q && { q: search.q }),
          ...(search.type && { type: search.type as "book" }),
          ...(search.format && { format: search.format }),
          ...(search.priority && { priority: search.priority }),
          ...(search.wantedBy && { wantedBy: search.wantedBy }),
          sort: search.sort ?? "added",
          page: String(search.page ?? 1),
        },
      });
      if (!res.ok) return failure(res);
      return res.json();
    },
    placeholderData: (previous) => previous,
  });

export type WishItem = Awaited<
  ReturnType<NonNullable<ReturnType<typeof wishesQuery>["queryFn"]>>
>["items"][number];

/** The members of a collection, for "who wants it". */
export const membersQuery = (workspaceId: string) =>
  queryOptions({
    queryKey: ["workspaces", workspaceId, "members"],
    queryFn: async () => {
      const res = await api.workspaces[":workspaceId"].members.$get({ param: { workspaceId } });
      if (!res.ok) return failure(res);
      return res.json();
    },
    staleTime: 60_000,
  });

export type MediaItem = Awaited<
  ReturnType<NonNullable<ReturnType<typeof mediaQuery>["queryFn"]>>
>["items"][number];

export const editionQuery = (workspaceId: string, editionId: string) =>
  queryOptions({
    queryKey: editionKey(workspaceId, editionId),
    queryFn: async () => {
      const res = await api.workspaces[":workspaceId"].editions[":editionId"].$get({
        param: { workspaceId, editionId },
      });
      if (res.status === 404) return null;
      if (!res.ok) return failure(res);
      return res.json();
    },
  });

export type EditionDetail = NonNullable<
  Awaited<ReturnType<NonNullable<ReturnType<typeof editionQuery>["queryFn"]>>>
>;
export type CopyDetail = EditionDetail["copies"][number];
export type WishDetail = NonNullable<EditionDetail["wish"]>;

export const settingsQuery = (workspaceId: string) =>
  queryOptions({
    queryKey: settingsKey(workspaceId),
    queryFn: async () => {
      const res = await api.workspaces[":workspaceId"]["collection-settings"].$get({
        param: { workspaceId },
      });
      if (!res.ok) return failure(res);
      return res.json();
    },
    staleTime: 60_000,
  });

/** URL of an edition's cover; the hash makes a changed cover a new URL. */
export function coverUrl(
  workspaceId: string,
  editionId: string,
  hash: string,
  size: "full" | "thumb",
) {
  return `/api/workspaces/${workspaceId}/editions/${editionId}/cover?v=${hash}&size=${size}`;
}

export const MAX_COVER_BYTES = 10 * 1024 * 1024;
export const COVER_TYPES = ["image/jpeg", "image/png", "image/webp", "image/avif"];

function base64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]*,/, ""));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

export async function uploadCover(
  workspaceId: string,
  editionId: string,
  file: File,
  sourceHash?: string,
) {
  if (file.size > MAX_COVER_BYTES) throw new ApiError(413, "too_large");
  const res = await api.workspaces[":workspaceId"].editions[":editionId"].cover.$put({
    param: { workspaceId, editionId },
    json: { data: await base64(file), ...(sourceHash && { sourceHash }) },
  });
  if (!res.ok) return failure(res);
  return res.json();
}

// --- Metadata from external sources (HAM-2) ---------------------------------------------------------

export const dataSourcesKey = (workspaceId: string) =>
  ["workspaces", workspaceId, "data-sources"] as const;

export const dataSourcesQuery = (workspaceId: string) =>
  queryOptions({
    queryKey: dataSourcesKey(workspaceId),
    queryFn: async () => {
      const res = await api.workspaces[":workspaceId"]["data-sources"].$get({
        param: { workspaceId },
      });
      if (!res.ok) return failure(res);
      return res.json();
    },
  });

export type LookupResponse = Awaited<ReturnType<typeof lookupIsbn>>;
export type LookupSnapshot = NonNullable<Extract<LookupResponse, { status: "found" }>["snapshot"]>;

/** Asks the collection's sources for a code; `signal` abandons the wait ("Ohne Daten weiter"). */
export async function lookupIsbn(workspaceId: string, code: string, signal?: AbortSignal) {
  const res = await api.workspaces[":workspaceId"].lookup.$post(
    { param: { workspaceId }, json: { code, type: "auto" } },
    { init: signal ? { signal } : {} },
  );
  if (!res.ok) return failure(res);
  return res.json();
}

/** One release the person picked from a candidate list (HAM-5). */
export async function lookupRelease(
  workspaceId: string,
  code: string | null,
  releaseIds: Record<string, string>,
  type: "music" | "film" | "book" = "music",
) {
  const res = await api.workspaces[":workspaceId"].lookup.release.$post({
    param: { workspaceId },
    json: { code, releaseIds, type },
  });
  if (!res.ok) return failure(res);
  return res.json();
}

/** What "Ohne Barcode suchen" asks, by type (HAM-5, HAM-14, HAM-13). */
export type ReleaseSearchQuery =
  | { type: "music"; catalogueNumber?: string; text?: string }
  | { type: "film"; title: string; year?: number }
  | { type: "book"; title: string; author?: string };

/** Releases without a barcode: records by catalogue number or artist / title, films and books by title. */
export async function searchReleases(workspaceId: string, query: ReleaseSearchQuery) {
  const res = await api.workspaces[":workspaceId"].lookup.search.$post({
    param: { workspaceId },
    json: query,
  });
  if (!res.ok) return failure(res);
  return res.json();
}

/** A cover from a lookup as a file, the way the form keeps a chosen cover. */
export function coverFile(data: string): File {
  const bytes = Uint8Array.from(atob(data), (char) => char.charCodeAt(0));
  return new File([bytes], "cover.webp", { type: "image/webp" });
}

/** `releaseIds`: the release the person picked when several fit. */
export async function previewRefresh(
  workspaceId: string,
  editionId: string,
  releaseIds?: Record<string, string>,
) {
  const res = await api.workspaces[":workspaceId"].editions[":editionId"].refresh.$post(
    { param: { workspaceId, editionId } },
    {
      init: {
        headers: { "content-type": "application/json" },
        body: JSON.stringify(releaseIds ? { releaseIds } : {}),
      },
    },
  );
  if (!res.ok) return failure(res);
  return res.json();
}
export type RefreshPreview = Awaited<ReturnType<typeof previewRefresh>>;

/** Mutations of one collection's catalogue; each refreshes what it changed. */
export function useCatalogMutations(workspaceId: string) {
  const queryClient = useQueryClient();
  const refresh = (editionId?: string) =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: mediaKey(workspaceId) }),
      queryClient.invalidateQueries({ queryKey: wishesKey(workspaceId) }),
      editionId && queryClient.invalidateQueries({ queryKey: editionKey(workspaceId, editionId) }),
    ]);
  const param = (editionId: string) => ({ workspaceId, editionId });

  return {
    createEdition: useMutation({
      mutationFn: async (input: {
        edition: Edition;
        copy: Copy;
        cover?: File | null;
        /** From the ISBN lookup; `coverSourceHash` is set while the cover is still the source's. */
        snapshot?: LookupSnapshot | null;
        coverSourceHash?: string | null;
      }) => {
        const res = await api.workspaces[":workspaceId"].editions.$post({
          param: { workspaceId },
          json: {
            edition: input.edition,
            copy: input.copy,
            // The client types a partial record of raw responses with `undefined` holes.
            ...(input.snapshot && { snapshot: input.snapshot as never }),
          },
        });
        if (!res.ok) return failure(res);
        const { id } = await res.json();
        // The edition exists even if the cover fails: report it, don't fail the whole save.
        let coverFailed = false;
        if (input.cover) {
          try {
            await uploadCover(workspaceId, id, input.cover, input.coverSourceHash ?? undefined);
          } catch {
            coverFailed = true;
          }
        }
        return { id, coverFailed };
      },
      onSettled: () => refresh(),
    }),
    createWish: useMutation({
      mutationFn: async (input: {
        edition: Edition;
        wish: Wish;
        cover?: File | null;
        snapshot?: LookupSnapshot | null;
        coverSourceHash?: string | null;
      }) => {
        const res = await api.workspaces[":workspaceId"].wishes.$post({
          param: { workspaceId },
          json: {
            edition: input.edition,
            wish: input.wish,
            ...(input.snapshot && { snapshot: input.snapshot as never }),
          },
        });
        if (!res.ok) return failure(res);
        const { id } = await res.json();
        let coverFailed = false;
        if (input.cover) {
          try {
            await uploadCover(workspaceId, id, input.cover, input.coverSourceHash ?? undefined);
          } catch {
            coverFailed = true;
          }
        }
        return { id, coverFailed };
      },
      onSettled: () => refresh(),
    }),
    updateWish: useMutation({
      mutationFn: async ({ editionId, wish }: { editionId: string; wish: Wish }) => {
        const res = await api.workspaces[":workspaceId"].editions[":editionId"].wish.$put({
          param: param(editionId),
          json: wish,
        });
        if (!res.ok) return failure(res);
      },
      onSettled: (_, __, { editionId }) => refresh(editionId),
    }),
    updateEdition: useMutation({
      mutationFn: async ({ editionId, edition }: { editionId: string; edition: Edition }) => {
        const res = await api.workspaces[":workspaceId"].editions[":editionId"].$put({
          param: param(editionId),
          json: edition,
        });
        if (!res.ok) return failure(res);
      },
      onSettled: (_, __, { editionId }) => refresh(editionId),
    }),
    deleteEdition: useMutation({
      mutationFn: async (editionId: string) => {
        const res = await api.workspaces[":workspaceId"].editions[":editionId"].$delete({
          param: param(editionId),
        });
        if (!res.ok) return failure(res);
      },
      onSettled: () => refresh(),
    }),
    addCopy: useMutation({
      mutationFn: async ({ editionId, copy }: { editionId: string; copy: Copy }) => {
        const res = await api.workspaces[":workspaceId"].editions[":editionId"].copies.$post({
          param: param(editionId),
          json: copy,
        });
        if (!res.ok) return failure(res);
      },
      onSettled: (_, __, { editionId }) => refresh(editionId),
    }),
    updateCopy: useMutation({
      mutationFn: async ({
        editionId,
        copyId,
        copy,
      }: {
        editionId: string;
        copyId: string;
        copy: Copy;
      }) => {
        const res = await api.workspaces[":workspaceId"].editions[":editionId"].copies[
          ":copyId"
        ].$put({ param: { ...param(editionId), copyId }, json: copy });
        if (!res.ok) return failure(res);
      },
      onSettled: (_, __, { editionId }) => refresh(editionId),
    }),
    deleteCopy: useMutation({
      mutationFn: async ({
        editionId,
        copyId,
        keepAsWish = false,
      }: {
        editionId: string;
        copyId: string;
        /** The last copy: keep the edition as a wish instead of deleting it. */
        keepAsWish?: boolean;
      }) => {
        const res = await api.workspaces[":workspaceId"].editions[":editionId"].copies[
          ":copyId"
        ].$delete({
          param: { ...param(editionId), copyId },
          query: { keepAsWish: keepAsWish ? "true" : "false" },
        });
        if (!res.ok) return failure(res);
        return res.json();
      },
      onSettled: (_, __, { editionId }) => refresh(editionId),
    }),
    setCover: useMutation({
      mutationFn: ({ editionId, file }: { editionId: string; file: File }) =>
        uploadCover(workspaceId, editionId, file),
      onSettled: (_, __, { editionId }) => refresh(editionId),
    }),
    applyRefresh: useMutation({
      mutationFn: async ({
        editionId,
        ...body
      }: {
        editionId: string;
        fields: Record<string, unknown>;
        snapshot: Extract<RefreshPreview, { snapshot: unknown }>["snapshot"];
        cover?: { data: string; sourceHash: string } | undefined;
      }) => {
        const res = await api.workspaces[":workspaceId"].editions[":editionId"].refresh.apply.$post(
          { param: param(editionId), json: body as never },
        );
        if (!res.ok) return failure(res);
      },
      onSettled: (_, __, { editionId }) => refresh(editionId),
    }),
    removeCover: useMutation({
      mutationFn: async (editionId: string) => {
        const res = await api.workspaces[":workspaceId"].editions[":editionId"].cover.$delete({
          param: param(editionId),
        });
        if (!res.ok) return failure(res);
      },
      onSettled: (_, __, editionId) => refresh(editionId),
    }),
  };
}
