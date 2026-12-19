/**
 * "Ohne Barcode suchen": finds releases by catalogue number or artist / title and lists them as
 * candidates (HAM-5). Used by "Medium hinzufügen" and by the refresh of records without a barcode.
 */
import { Alert, Button, Group, Loader, Stack, Text, TextInput } from "@mantine/core";
import { IconAlertTriangle, IconSearch } from "@tabler/icons-react";
import { useMutation } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import noResults from "../../assets/illustrations/no-results.png";
import { Scene } from "../../scene.tsx";
import { CandidateList, type CandidateView } from "./candidate-list.tsx";
import { searchReleases } from "./catalog-api.ts";

export function ReleaseSearch({
  workspaceId,
  initial,
  onPick,
  pending,
  pickLabel,
  ownedLabel,
}: {
  workspaceId: string;
  initial?: { catalogueNumber?: string; text?: string };
  /** Gets the picked candidate (its IDs and, if the collection has it, the edition). */
  onPick: (candidate: CandidateView & { ids: Record<string, string> }) => void;
  pending?: number | null;
  pickLabel: string;
  ownedLabel?: string;
}) {
  const { t } = useTranslation();
  const [catalogueNumber, setCatalogueNumber] = useState(initial?.catalogueNumber ?? "");
  const [text, setText] = useState(initial?.text ?? "");
  const [submitted, setSubmitted] = useState(false);
  const search = useMutation({
    mutationFn: () =>
      searchReleases(workspaceId, {
        ...(catalogueNumber.trim() && { catalogueNumber: catalogueNumber.trim() }),
        ...(text.trim() && { text: text.trim() }),
      }),
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setSubmitted(true);
    event.stopPropagation();
    if (catalogueNumber.trim() || text.trim()) search.mutate();
  };

  const found = search.data;
  const candidates = (found?.candidates ?? []) as (CandidateView & {
    ids: Record<string, string>;
  })[];
  return (
    <Stack gap="sm">
      <Group align="flex-end" gap="sm" wrap="wrap">
        <TextInput
          label={t("releaseSearch.catalogueNumber")}
          value={catalogueNumber}
          onChange={(e) => setCatalogueNumber(e.currentTarget.value)}
          onKeyDown={(e) => e.key === "Enter" && submit(e as unknown as FormEvent)}
        />
        <TextInput
          style={{ flex: 1, minWidth: 200 }}
          label={t("releaseSearch.text")}
          description={t("releaseSearch.textHint")}
          error={submitted && !catalogueNumber.trim() && !text.trim() && t("common.queryRequired")}
          value={text}
          onChange={(e) => setText(e.currentTarget.value)}
          onKeyDown={(e) => e.key === "Enter" && submit(e as unknown as FormEvent)}
        />
        <Button leftSection={<IconSearch size={16} />} loading={search.isPending} onClick={submit}>
          {t("releaseSearch.search")}
        </Button>
      </Group>
      {search.isPending && <Loader size="sm" />}
      {search.isError && (
        <Alert color="danger" icon={<IconAlertTriangle size={16} />}>
          {t("lookup.failed")}
        </Alert>
      )}
      {found?.unsupported && <Text size="sm">{t("releaseSearch.noSource")}</Text>}
      {found && !found.unsupported && candidates.length === 0 && (
        <Scene compact art={noResults}>
          <Text size="sm">{t("releaseSearch.none")}</Text>
        </Scene>
      )}
      {candidates.length > 0 && (
        <CandidateList
          candidates={candidates}
          total={found?.total}
          pending={pending ?? null}
          pickLabel={pickLabel}
          {...(ownedLabel && { ownedLabel })}
          onPick={(index) => {
            const candidate = candidates[index];
            if (candidate) onPick(candidate);
          }}
        />
      )}
    </Stack>
  );
}
