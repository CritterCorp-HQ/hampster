/** Queries and mutations of the capture screen and the queue "Zu klären" (HAM-3). */
import type { ScanType } from "@hampster/core";
import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "../../api.ts";
import { ApiError, mediaKey } from "../catalog/catalog-api.ts";

export const scansKey = (workspaceId: string) => ["workspaces", workspaceId, "scans"] as const;
export const queueKey = (workspaceId: string) => ["workspaces", workspaceId, "queue"] as const;

async function failure(res: Response): Promise<never> {
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  throw new ApiError(res.status, typeof body.error === "string" ? body.error : "failed", body);
}

const OPEN = ["waiting", "processing"];

/** The person's last scans; polls once a second while any is still being processed. */
export const scansQuery = (workspaceId: string) =>
  queryOptions({
    queryKey: scansKey(workspaceId),
    queryFn: async () => {
      const res = await api.workspaces[":workspaceId"].scans.$get({ param: { workspaceId } });
      if (!res.ok) return failure(res);
      return res.json();
    },
    refetchInterval: (query) =>
      query.state.data?.items.some((item) => OPEN.includes(item.status)) ? 1000 : false,
  });

export type ScanItem = NonNullable<
  Awaited<ReturnType<NonNullable<ReturnType<typeof scansQuery>["queryFn"]>>>
>["items"][number];

/** The queue of the whole collection; `enabled` is false for people who may not see it. */
export const queueQuery = (workspaceId: string, enabled = true) =>
  queryOptions({
    queryKey: queueKey(workspaceId),
    enabled,
    queryFn: async () => {
      const res = await api.workspaces[":workspaceId"].scans.queue.$get({ param: { workspaceId } });
      if (!res.ok) return failure(res);
      return res.json();
    },
    refetchInterval: 15_000,
  });

export const scanQuery = (workspaceId: string, scanId: string) =>
  queryOptions({
    queryKey: [...scansKey(workspaceId), scanId],
    queryFn: async () => {
      const res = await api.workspaces[":workspaceId"].scans[":scanId"].$get({
        param: { workspaceId, scanId },
      });
      if (res.status === 404) return null;
      if (!res.ok) return failure(res);
      return res.json();
    },
  });

export interface CopyDefaults {
  condition: string | null;
  acquiredOn: string | null;
}

export function useCaptureMutations(workspaceId: string) {
  const queryClient = useQueryClient();
  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: scansKey(workspaceId) }),
      queryClient.invalidateQueries({ queryKey: queueKey(workspaceId) }),
      queryClient.invalidateQueries({ queryKey: mediaKey(workspaceId) }),
    ]);
  const param = (scanId: string) => ({ workspaceId, scanId });
  const act = async (res: Response) => {
    if (!res.ok) return failure(res);
    return res.json();
  };

  return {
    scan: useMutation({
      mutationFn: async ({
        code,
        condition,
        acquiredOn,
        type,
      }: { code: string; type: ScanType } & CopyDefaults) => {
        const res = await api.workspaces[":workspaceId"].scans.$post({
          param: { workspaceId },
          json: { code, condition: condition as "good" | null, acquiredOn, type },
        });
        if (!res.ok) return failure(res);
        return res.json();
      },
      onSuccess: refresh,
    }),
    undo: useMutation({
      mutationFn: async (scanId: string) =>
        act(
          await api.workspaces[":workspaceId"].scans[":scanId"].undo.$post({
            param: param(scanId),
          }),
        ),
      onSuccess: refresh,
    }),
    discard: useMutation({
      mutationFn: async (scanId: string) =>
        act(
          await api.workspaces[":workspaceId"].scans[":scanId"].discard.$post({
            param: param(scanId),
          }),
        ),
      onSuccess: refresh,
    }),
    retry: useMutation({
      mutationFn: async (scanId: string) =>
        act(
          await api.workspaces[":workspaceId"].scans[":scanId"].retry.$post({
            param: param(scanId),
          }),
        ),
      onSuccess: refresh,
    }),
    anotherCopy: useMutation({
      mutationFn: async (scanId: string) =>
        act(
          await api.workspaces[":workspaceId"].scans[":scanId"].copy.$post({
            param: param(scanId),
          }),
        ),
      onSuccess: refresh,
    }),
    pick: useMutation({
      mutationFn: async ({ scanId, index }: { scanId: string; index: number }) =>
        act(
          await api.workspaces[":workspaceId"].scans[":scanId"].pick.$post({
            param: param(scanId),
            json: { index },
          }),
        ),
      onSuccess: refresh,
    }),
    resolve: useMutation({
      mutationFn: async ({ scanId, editionId }: { scanId: string; editionId: string }) =>
        act(
          await api.workspaces[":workspaceId"].scans[":scanId"].resolve.$post({
            param: param(scanId),
            json: { editionId },
          }),
        ),
      onSuccess: refresh,
    }),
  };
}
