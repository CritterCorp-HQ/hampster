/** "Daten aktualisieren": compares an edition with its sources, field by field (HAM-2, ADR 0105). */
import type { ValueField } from "@hampster/core";
import {
  Alert,
  Badge,
  Button,
  Checkbox,
  Group,
  Image,
  Loader,
  Modal,
  Stack,
  Table,
  Text,
} from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { IconAlertTriangle, IconRefresh } from "@tabler/icons-react";
import { useMutation } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { CandidateList } from "./candidate-list.tsx";
import {
  ApiError,
  previewRefresh,
  type RefreshPreview,
  useCatalogMutations,
} from "./catalog-api.ts";
import { useLanguageName } from "./edition-form.tsx";
import { ReleaseSearch } from "./release-search.tsx";

type Preview = Extract<RefreshPreview, { status: "differences" | "current" }>;

const FIELD_LABEL = {
  title: "edition.title",
  subtitle: "edition.subtitle",
  creators: "edition.creators",
  year: "edition.year",
  publisher: "edition.publisher",
  language: "edition.language",
  pages: "edition.pages",
  format: "edition.format",
  catalogueNumber: "edition.catalogueNumber",
  country: "edition.country",
  discs: "edition.discs",
  editionName: "edition.editionName",
  runningTime: "edition.runningTime",
  ageRating: "edition.ageRating",
} as const;

export function RefreshButton({
  workspaceId,
  editionId,
  prefill,
}: {
  workspaceId: string;
  editionId: string;
  /** For a record without barcode and snapshot: what the search starts with. */
  prefill?: { catalogueNumber?: string; text?: string };
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const preview = useMutation({
    mutationFn: (releaseIds?: Record<string, string>) =>
      previewRefresh(workspaceId, editionId, releaseIds),
  });

  const start = () => {
    setOpen(true);
    preview.mutate(undefined);
  };
  const close = () => {
    setOpen(false);
    preview.reset();
  };

  const ambiguous = preview.data?.status === "ambiguous" ? preview.data : null;
  // Nothing to look it up by: the person finds the release through the search.
  const needsSearch = preview.error instanceof ApiError && preview.error.code === "no_barcode";

  // "Alles aktuell" needs no dialog, only a note.
  const current = preview.data?.status === "current";
  useEffect(() => {
    if (!current) return;
    notifications.show({ color: "success", message: t("refresh.current") });
    setOpen(false);
    preview.reset();
  }, [current, t, preview.reset]);

  return (
    <>
      <Button
        variant="default"
        leftSection={<IconRefresh size={16} />}
        loading={preview.isPending && !open}
        onClick={start}
      >
        {t("refresh.button")}
      </Button>
      <Modal opened={open && !current} onClose={close} title={t("refresh.title")} size="lg">
        {preview.isPending && (
          <Group gap="sm">
            <Loader size="sm" />
            <Text size="sm">{t("refresh.checking")}</Text>
          </Group>
        )}
        {preview.isError && !needsSearch && (
          <Alert color="danger" icon={<IconAlertTriangle size={16} />}>
            {t("refresh.failed")}
          </Alert>
        )}
        {needsSearch && (
          <Stack gap="sm">
            <Text size="sm">{t("releaseSearch.refreshHint")}</Text>
            <ReleaseSearch
              workspaceId={workspaceId}
              {...(prefill && { initial: prefill })}
              pickLabel={t("candidates.pick")}
              onPick={(candidate) => preview.mutate(candidate.ids)}
            />
          </Stack>
        )}
        {preview.data?.status === "no_data" && (
          <Alert color="warning" icon={<IconAlertTriangle size={16} />}>
            {t("refresh.noData")}
          </Alert>
        )}
        {ambiguous && (
          <Stack gap="sm">
            <Text size="sm">{t("refresh.ambiguous")}</Text>
            <CandidateList
              candidates={ambiguous.candidates}
              total={ambiguous.total}
              pickLabel={t("candidates.pick")}
              onPick={(index) =>
                preview.mutate(ambiguous.candidates[index]?.ids as Record<string, string>)
              }
            />
          </Stack>
        )}
        {preview.data?.status === "differences" && (
          <Differences
            workspaceId={workspaceId}
            editionId={editionId}
            preview={preview.data}
            onClose={close}
          />
        )}
      </Modal>
    </>
  );
}

function Differences({
  workspaceId,
  editionId,
  preview,
  onClose,
}: {
  workspaceId: string;
  editionId: string;
  preview: Preview;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const languageName = useLanguageName();
  const { applyRefresh } = useCatalogMutations(workspaceId);
  const [selected, setSelected] = useState(
    () => new Set(preview.differences.filter((d) => d.selected).map((d) => d.field)),
  );
  const [coverSelected, setCoverSelected] = useState(preview.cover?.selected ?? false);

  const show = (field: string, value: unknown) => {
    if (value === null || value === undefined || (Array.isArray(value) && value.length === 0))
      return (
        <Text size="sm" c="dimmed">
          {t("refresh.empty")}
        </Text>
      );
    if (field === "creators")
      return (value as { name: string }[]).map((creator) => creator.name).join(", ");
    if (field === "language") return languageName(String(value));
    if (field === "format") return t(`formats.${String(value) as "other"}`);
    return String(value);
  };

  const toggle = (field: ValueField, on: boolean) =>
    setSelected((current) => {
      const next = new Set(current);
      if (on) next.add(field);
      else next.delete(field);
      return next;
    });

  const [submitted, setSubmitted] = useState(false);
  const apply = async () => {
    setSubmitted(true);
    if (nothing) return;
    const fields = Object.fromEntries(
      preview.differences.filter((d) => selected.has(d.field)).map((d) => [d.field, d.source]),
    );
    try {
      await applyRefresh.mutateAsync({
        editionId,
        fields,
        snapshot: preview.snapshot,
        cover:
          coverSelected && preview.cover
            ? { data: preview.cover.data, sourceHash: preview.cover.hash }
            : undefined,
      });
      notifications.show({ color: "success", message: t("refresh.applied") });
      onClose();
    } catch {
      // The alert below shows it.
    }
  };

  const nothing = selected.size === 0 && !coverSelected;
  return (
    <Stack gap="md">
      <Text size="sm">{t("refresh.intro")}</Text>
      <Table verticalSpacing="xs" layout="fixed">
        <Table.Thead>
          <Table.Tr>
            <Table.Th w={40} />
            <Table.Th w={110}>{t("refresh.field")}</Table.Th>
            <Table.Th>{t("refresh.now")}</Table.Th>
            <Table.Th>{t("refresh.fromSource")}</Table.Th>
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {preview.differences.map((difference) => (
            <Table.Tr key={difference.field}>
              <Table.Td>
                <Checkbox
                  aria-label={t(FIELD_LABEL[difference.field as ValueField])}
                  checked={selected.has(difference.field)}
                  onChange={(e) => toggle(difference.field, e.currentTarget.checked)}
                />
              </Table.Td>
              <Table.Td>
                <Text size="sm">{t(FIELD_LABEL[difference.field as ValueField])}</Text>
                {difference.corrected && (
                  <Badge size="xs" leftSection={<IconAlertTriangle size={12} />} color="warning">
                    {t("refresh.corrected")}
                  </Badge>
                )}
              </Table.Td>
              <Table.Td style={{ overflowWrap: "anywhere" }}>
                {show(difference.field, difference.current)}
              </Table.Td>
              <Table.Td style={{ overflowWrap: "anywhere" }}>
                {show(difference.field, difference.source)}
              </Table.Td>
            </Table.Tr>
          ))}
          {preview.cover && (
            <Table.Tr>
              <Table.Td>
                <Checkbox
                  aria-label={t("refresh.cover")}
                  checked={coverSelected}
                  onChange={(e) => setCoverSelected(e.currentTarget.checked)}
                />
              </Table.Td>
              <Table.Td>
                <Text size="sm">{t("refresh.cover")}</Text>
                {preview.cover.corrected && (
                  <Badge size="xs" leftSection={<IconAlertTriangle size={12} />} color="warning">
                    {t("refresh.corrected")}
                  </Badge>
                )}
              </Table.Td>
              <Table.Td />
              <Table.Td>
                <Image
                  src={`data:image/webp;base64,${preview.cover.data}`}
                  alt=""
                  w={64}
                  radius="sm"
                />
              </Table.Td>
            </Table.Tr>
          )}
        </Table.Tbody>
      </Table>
      {applyRefresh.isError && (
        <Alert color="danger" icon={<IconAlertTriangle size={16} />}>
          {t("refresh.failed")}
        </Alert>
      )}
      <Group justify="flex-end">
        <Button variant="default" onClick={onClose}>
          {t("edition.cancel")}
        </Button>
        {submitted && nothing && <Text size="sm">{t("common.selectionRequired")}</Text>}
        <Button loading={applyRefresh.isPending} onClick={apply}>
          {t("refresh.apply")}
        </Button>
      </Group>
    </Stack>
  );
}
