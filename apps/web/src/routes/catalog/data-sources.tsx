/** The collection's data sources (owners): each on or off, with its last success and error. */
import {
  Badge,
  Button,
  Card,
  Group,
  Image,
  PasswordInput,
  Stack,
  Switch,
  Text,
  Title,
} from "@mantine/core";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { api } from "../../api.ts";
import { useFormat } from "../../i18n/format.ts";
import { ApiError, dataSourcesKey, dataSourcesQuery } from "./catalog-api.ts";

export function DataSourcesCard({ workspaceId }: { workspaceId: string }) {
  const { t } = useTranslation();
  const format = useFormat();
  const queryClient = useQueryClient();
  const sources = useQuery(dataSourcesQuery(workspaceId));

  const toggle = useMutation({
    mutationFn: async ({ id, enabled }: { id: string; enabled: boolean }) => {
      const res = await api.workspaces[":workspaceId"]["data-sources"][":source"].$put({
        param: { workspaceId, source: id },
        json: { enabled },
      });
      if (!res.ok) throw new Error("failed");
      return res.json();
    },
    onSuccess: (data) => queryClient.setQueryData(dataSourcesKey(workspaceId), data),
  });

  const saveToken = useMutation({
    mutationFn: async ({ id, token }: { id: string; token: string | null }) => {
      const param = { workspaceId, source: id };
      const res =
        token === null
          ? await api.workspaces[":workspaceId"]["data-sources"][":source"].credentials.$delete({
              param,
            })
          : await api.workspaces[":workspaceId"]["data-sources"][":source"].credentials.$put({
              param,
              json: { token },
            });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new ApiError(res.status, body.error ?? "failed", body);
      }
      return res.json();
    },
    onSuccess: (data) => queryClient.setQueryData(dataSourcesKey(workspaceId), data),
  });

  return (
    <Card withBorder padding="lg">
      <Stack gap="md">
        <Title order={4}>{t("dataSources.title")}</Title>
        <Text size="sm" c="dimmed">
          {t("dataSources.hint")}
        </Text>
        {sources.data?.sources.map((source) => {
          const success = source.lastSuccessAt ? new Date(source.lastSuccessAt) : null;
          const failure = source.lastErrorAt ? new Date(source.lastErrorAt) : null;
          // Green: the last thing that happened was a success; yellow: an error some time ago
          // but a success since; red: the last attempt failed; grey: not used yet.
          const lastFailed = failure && (!success || failure >= success);
          const color =
            !success && !failure ? "gray" : lastFailed ? "red" : failure ? "yellow" : "teal";
          return (
            <Group key={source.id} justify="space-between" align="flex-start" wrap="nowrap">
              <Stack gap={2}>
                <Group gap="xs">
                  <Badge color={color} variant="dot">
                    {t(`sources.${source.id}`)}
                  </Badge>
                </Group>
                {source.id === "tmdb" && (
                  <Group gap="xs" wrap="nowrap" align="center">
                    <Image src="/tmdb-logo.svg" alt="TMDb" h={10} w="auto" />
                    <Text size="xs" c="dimmed">
                      {t("dataSources.tmdbNotice")}
                    </Text>
                  </Group>
                )}
                {!success && !failure && (
                  <Text size="xs" c="dimmed">
                    {t("dataSources.never")}
                  </Text>
                )}
                {success && (
                  <Text size="xs" c="dimmed">
                    {t("dataSources.lastSuccess", { date: format.dateTime(success) })}
                  </Text>
                )}
                {failure && (
                  <Text size="xs" c={lastFailed ? "red" : "dimmed"}>
                    {t("dataSources.lastError", {
                      message: source.lastError ?? "",
                      date: format.dateTime(failure),
                    })}
                  </Text>
                )}
              </Stack>
              <Stack gap="xs" align="flex-end">
                <Switch
                  aria-label={t(`sources.${source.id}`)}
                  checked={source.enabled}
                  disabled={toggle.isPending}
                  onChange={(e) =>
                    toggle.mutate({ id: source.id, enabled: e.currentTarget.checked })
                  }
                />
                {source.needsCredentials && (
                  <TokenField
                    label={t(`sources.${source.id}`)}
                    hint={source.tokenHint}
                    pending={saveToken.isPending}
                    error={
                      saveToken.error instanceof ApiError && saveToken.variables?.id === source.id
                        ? saveToken.error.code
                        : null
                    }
                    onSave={(token) => saveToken.mutate({ id: source.id, token })}
                  />
                )}
              </Stack>
            </Group>
          );
        })}
      </Stack>
    </Card>
  );
}

/** A source's token: "nicht eingerichtet" until an owner enters one; shown masked afterwards. */
function TokenField({
  label,
  hint,
  pending,
  error,
  onSave,
}: {
  label: string;
  hint: string | null;
  pending: boolean;
  error: string | null;
  onSave: (token: string | null) => void;
}) {
  const { t } = useTranslation();
  const [editing, setEditing] = useState(false);
  const [token, setToken] = useState("");

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!token.trim()) return;
    onSave(token.trim());
    setToken("");
    setEditing(false);
  };

  if (editing)
    return (
      <form onSubmit={submit}>
        <Stack gap="xs">
          <PasswordInput
            size="xs"
            aria-label={t("dataSources.token", { source: label })}
            placeholder={t("dataSources.tokenPlaceholder")}
            autoComplete="off"
            value={token}
            onChange={(e) => setToken(e.currentTarget.value)}
          />
          <Group gap="xs" justify="flex-end">
            <Button size="compact-xs" variant="default" onClick={() => setEditing(false)}>
              {t("edition.cancel")}
            </Button>
            <Button size="compact-xs" type="submit" disabled={!token.trim()}>
              {t("dataSources.tokenSave")}
            </Button>
          </Group>
        </Stack>
      </form>
    );
  return (
    <Stack gap={2} align="flex-end">
      {hint ? (
        <Text size="xs" c="dimmed">
          {t("dataSources.tokenSet", { hint })}
        </Text>
      ) : (
        <Badge size="xs" variant="light" color="gray">
          {t("dataSources.notSetUp")}
        </Badge>
      )}
      {error && (
        <Text size="xs" c="red">
          {t(
            error === "invalid_credentials"
              ? "dataSources.tokenInvalid"
              : "dataSources.tokenFailed",
          )}
        </Text>
      )}
      <Group gap="xs">
        <Button
          size="compact-xs"
          variant="default"
          loading={pending}
          onClick={() => setEditing(true)}
        >
          {hint ? t("dataSources.tokenChange") : t("dataSources.tokenEnter")}
        </Button>
        {hint && (
          <Button size="compact-xs" variant="subtle" color="red" onClick={() => onSave(null)}>
            {t("dataSources.tokenRemove")}
          </Button>
        )}
      </Group>
    </Stack>
  );
}
