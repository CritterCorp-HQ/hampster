/** "Zu klären": what the capture could not decide alone, for the whole collection (HAM-3). */
import type { QueueStatus } from "@hampster/core";
import { Alert, Button, Card, Group, Loader, Stack, Text, Title } from "@mantine/core";
import { IconAlertTriangle } from "@tabler/icons-react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import emptyQueue from "../../assets/illustrations/empty-queue.png";
import { useFormat } from "../../i18n/format.ts";
import { Scene } from "../../scene.tsx";
import { CandidateList, type CandidateView } from "../catalog/candidate-list.tsx";
import { Cover } from "../catalog/cover.tsx";
import { useCurrentWorkspace, useWorkspaceId } from "../workspaces.tsx";
import { queueQuery, type ScanItem, useCaptureMutations } from "./capture-api.ts";
import { ScanStatusBadge } from "./scan-status.tsx";

export function QueuePage() {
  const { t } = useTranslation();
  const workspaceId = useWorkspaceId();
  const workspace = useCurrentWorkspace();
  const queue = useQuery(queueQuery(workspaceId));
  const actions = useCaptureMutations(workspaceId);

  if (workspace?.role === "viewer") return null;
  const items = queue.data?.items ?? [];
  const failed =
    actions.discard.isError ||
    actions.retry.isError ||
    actions.anotherCopy.isError ||
    actions.pick.isError;
  return (
    <Stack gap="lg" maw={760}>
      <Title order={2}>{t("queue.title")}</Title>
      {queue.isLoading && <Loader size="sm" />}
      {queue.isError && (
        <Alert color="danger" icon={<IconAlertTriangle size={16} />}>
          {t("queue.loadFailed")}
        </Alert>
      )}
      {failed && (
        <Alert color="danger" icon={<IconAlertTriangle size={16} />}>
          {t("queue.actionFailed")}
        </Alert>
      )}
      {queue.data && items.length === 0 && (
        <Scene compact art={emptyQueue}>
          <Text>{t("queue.empty")}</Text>
        </Scene>
      )}
      {items.map((item) => (
        <QueueEntry key={item.id} item={item} workspaceId={workspaceId} actions={actions} />
      ))}
    </Stack>
  );
}

function QueueEntry({
  item,
  workspaceId,
  actions,
}: {
  item: ScanItem;
  workspaceId: string;
  actions: ReturnType<typeof useCaptureMutations>;
}) {
  const { t } = useTranslation();
  const { dateTime } = useFormat();
  const busy = (mutation: { isPending: boolean; variables?: unknown }) =>
    mutation.isPending && mutation.variables === item.id;
  const addByHand = (
    <Button
      size="xs"
      renderRoot={(props) => (
        <Link
          to="/workspaces/$workspaceId/media/new"
          params={{ workspaceId }}
          search={{ scan: item.id }}
          {...props}
        />
      )}
    >
      {item.status === "unreachable" ? t("queue.withoutData") : t("queue.capture")}
    </Button>
  );
  const discard = (
    <Button
      size="xs"
      variant="default"
      loading={busy(actions.discard)}
      onClick={() => actions.discard.mutate(item.id)}
    >
      {t("queue.discard")}
    </Button>
  );
  return (
    <Card withBorder padding="md">
      <Stack gap="sm">
        <Group wrap="nowrap" align="flex-start" gap="md">
          <Cover
            workspaceId={workspaceId}
            editionId={item.editionId ?? ""}
            hash={item.editionId ? item.cover : null}
            type="book"
            size="thumb"
            width={48}
          />
          <Stack gap={2} style={{ flex: 1, minWidth: 0 }}>
            <Group gap="xs">
              <Text fw={500}>{item.title ?? item.code}</Text>
              <ScanStatusBadge status={item.status} />
            </Group>
            <Text size="sm" c="dimmed">
              {item.code}
              {" · "}
              {t("queue.scannedBy", {
                name: item.createdByName ?? "–",
                date: dateTime(item.createdAt),
              })}
            </Text>
            <Text size="sm">
              {t(`queue.hint.${item.status as QueueStatus}`, { title: item.title })}
            </Text>
            {item.detail && (
              <Text size="xs" c="dimmed">
                {item.detail}
              </Text>
            )}
          </Stack>
        </Group>
        {item.status === "ambiguous" && item.candidates && (
          <CandidateList
            candidates={item.candidates.items as unknown as CandidateView[]}
            total={item.candidates.total}
            pickLabel={t("queue.pick")}
            ownedLabel={t("queue.anotherCopy")}
            pending={
              actions.pick.isPending && actions.pick.variables?.scanId === item.id
                ? actions.pick.variables.index
                : null
            }
            onPick={(index) => actions.pick.mutate({ scanId: item.id, index })}
          />
        )}
        <Group gap="xs">
          {(item.status === "no_data" || item.status === "ambiguous") && addByHand}
          {item.status === "exists" && (
            <>
              <Button
                size="xs"
                loading={busy(actions.anotherCopy)}
                onClick={() => actions.anotherCopy.mutate(item.id)}
              >
                {t("queue.anotherCopy")}
              </Button>
              {item.editionId && (
                <Button
                  size="xs"
                  variant="default"
                  renderRoot={(props) => (
                    <Link
                      to="/workspaces/$workspaceId/media/$editionId"
                      params={{ workspaceId, editionId: item.editionId ?? "" }}
                      {...props}
                    />
                  )}
                >
                  {t("queue.toEdition")}
                </Button>
              )}
            </>
          )}
          {item.status === "unreachable" && (
            <>
              <Button
                size="xs"
                loading={busy(actions.retry)}
                onClick={() => actions.retry.mutate(item.id)}
              >
                {t("queue.retry")}
              </Button>
              {addByHand}
            </>
          )}
          {discard}
        </Group>
      </Stack>
    </Card>
  );
}
