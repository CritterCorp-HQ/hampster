/**
 * The releases a lookup found for one code, to pick from: shared by the queue's `ambiguous`
 * entries, the refresh and the lookup of "Medium hinzufügen" (HAM-5; HAM-13 reuses it).
 */
import type { SourceValues } from "@hampster/core";
import { Badge, Button, Group, Image, Stack, Text } from "@mantine/core";
import { IconCheck, IconDisc } from "@tabler/icons-react";
import { useTranslation } from "react-i18next";
import { Tag } from "./tag.tsx";

export interface CandidateView {
  values: Partial<SourceValues> & Pick<SourceValues, "title">;
  coverUrl: string | null;
  /** Which family of sources found it, when a code can be several things. */
  type?: string | undefined;
  /** The edition of this collection that already has this release. */
  owned?: { editionId: string; title: string } | null;
}

export function CandidateList({
  candidates,
  total,
  onPick,
  pending,
  pickLabel,
  ownedLabel,
}: {
  candidates: readonly CandidateView[];
  /** How many releases there were, when the list is cut. */
  total?: number | undefined;
  onPick: (index: number) => void;
  /** The index being picked right now, if any. */
  pending?: number | null;
  pickLabel: string;
  /** The action for a release the collection already has ("Noch ein Exemplar"); without it the release is only marked. */
  ownedLabel?: string;
}) {
  const { t } = useTranslation();
  return (
    <Stack gap="xs">
      {candidates.map((candidate, index) => {
        const { values } = candidate;
        const facts = [
          values.publisher,
          values.editionName,
          values.catalogueNumber,
          values.country,
          values.year,
          values.format ? t(`formats.${values.format as "other"}`) : null,
          values.discs && values.discs > 1 ? t("candidates.discs", { count: values.discs }) : null,
        ].filter((fact) => fact !== null && fact !== undefined && fact !== "");
        return (
          <Group
            // The order is the list's; it never changes while it is shown.
            // biome-ignore lint/suspicious/noArrayIndexKey: see above
            key={index}
            style={{ borderTop: "var(--cc-rule)", paddingTop: "var(--cc-space-sm)" }}
            wrap="nowrap"
            align="flex-start"
            gap="sm"
          >
            {candidate.coverUrl ? (
              <Image
                src={candidate.coverUrl}
                alt=""
                w={48}
                h={48}
                radius="sm"
                fit="contain"
                style={{ border: "var(--cc-rule)" }}
                referrerPolicy="no-referrer"
                fallbackSrc="data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw=="
              />
            ) : (
              <IconDisc size={48} stroke={1} />
            )}
            <Stack gap={0} style={{ flex: 1, minWidth: 0 }}>
              <Group gap={6} wrap="nowrap">
                <Text size="sm" fw={500}>
                  {values.title}
                </Text>
                {candidate.type && (
                  <Tag size="xs">{t(`mediaTypes.${candidate.type as "film"}`)}</Tag>
                )}
              </Group>
              <Text size="xs" c="dimmed">
                {facts.join(" · ")}
              </Text>
              {candidate.owned && (
                <Badge
                  size="xs"
                  leftSection={<IconCheck size={12} />}
                  color="success"
                  w="fit-content"
                  mt={2}
                >
                  {t("candidates.owned", { title: candidate.owned.title })}
                </Badge>
              )}
            </Stack>
            <Button
              size="xs"
              loading={pending === index}
              disabled={pending !== null && pending !== undefined && pending !== index}
              onClick={() => onPick(index)}
            >
              {candidate.owned && ownedLabel ? ownedLabel : pickLabel}
            </Button>
          </Group>
        );
      })}
      {total !== undefined && total > candidates.length && (
        <Text size="xs" c="dimmed">
          {t("candidates.more", { count: total - candidates.length })}
        </Text>
      )}
    </Stack>
  );
}
