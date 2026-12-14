/** The collection's data sources (owners): each on or off, with its last success and error. */
import { Badge, Card, Group, Stack, Switch, Text, Title } from "@mantine/core";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { api } from "../../api.ts";
import { useFormat } from "../../i18n/format.ts";
import { dataSourcesKey, dataSourcesQuery } from "./catalog-api.ts";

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
              <Switch
                aria-label={t(`sources.${source.id}`)}
                checked={source.enabled}
                disabled={toggle.isPending}
                onChange={(e) => toggle.mutate({ id: source.id, enabled: e.currentTarget.checked })}
              />
            </Group>
          );
        })}
      </Stack>
    </Card>
  );
}
