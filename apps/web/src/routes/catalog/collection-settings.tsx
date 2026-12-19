/** The catalogue's settings of a collection (owners only): the currency of purchase prices. */
import { Card, Select, Stack, Text, Title } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { api } from "../../api.ts";
import { useFormat } from "../../i18n/format.ts";
import { settingsKey, settingsQuery } from "./catalog-api.ts";

export function CollectionSettingsCard({ workspaceId }: { workspaceId: string }) {
  const { t } = useTranslation();
  const { locale } = useFormat();
  const queryClient = useQueryClient();
  const settings = useQuery(settingsQuery(workspaceId));

  const currencies = useMemo(() => {
    const names = new Intl.DisplayNames([locale], { type: "currency" });
    return Intl.supportedValuesOf("currency")
      .map((code) => ({ value: code, label: `${code} – ${names.of(code) ?? code}` }))
      .sort((a, b) => a.value.localeCompare(b.value));
  }, [locale]);

  const save = useMutation({
    mutationFn: async (currency: string) => {
      const res = await api.workspaces[":workspaceId"]["collection-settings"].$put({
        param: { workspaceId },
        json: { currency },
      });
      if (!res.ok) throw new Error(t("edition.saveFailed"));
      return res.json();
    },
    onSuccess: (data) => {
      queryClient.setQueryData(settingsKey(workspaceId), data);
      notifications.show({ color: "success", message: t("catalogSettings.saved") });
    },
    onError: (error) => notifications.show({ color: "danger", message: error.message }),
  });

  return (
    <Card withBorder padding="lg">
      <Stack gap="md">
        <Title order={4}>{t("catalogSettings.title")}</Title>
        <Select
          label={t("catalogSettings.currency")}
          description={t("catalogSettings.currencyHint")}
          searchable
          allowDeselect={false}
          maw={360}
          disabled={!settings.data || save.isPending}
          value={settings.data?.currency ?? null}
          data={currencies}
          onChange={(currency) => currency && save.mutate(currency)}
        />
        {settings.isError && (
          <Text fw={500} size="sm">
            {t("edition.saveFailed")}
          </Text>
        )}
      </Stack>
    </Card>
  );
}
