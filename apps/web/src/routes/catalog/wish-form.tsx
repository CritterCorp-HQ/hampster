/** The fields of a wish (HAM-6): how much it is wanted, who wants it, a note. */
import {
  DEFAULT_WISH_PRIORITY,
  WISH_PRIORITIES,
  type Wish,
  type WishPriority,
} from "@hampster/core";
import { Select, SimpleGrid, Stack, Textarea } from "@mantine/core";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { membersQuery, type WishDetail } from "./catalog-api.ts";

export interface WishDraft {
  priority: WishPriority;
  wantedBy: string | null;
  note: string;
}

export const emptyWish = (): WishDraft => ({
  priority: DEFAULT_WISH_PRIORITY,
  wantedBy: null,
  note: "",
});

export const draftFromWish = (wish: WishDetail): WishDraft => ({
  priority: wish.priority as WishPriority,
  wantedBy: wish.wantedBy,
  note: wish.note ?? "",
});

export const wishFromDraft = (draft: WishDraft): Wish => ({
  priority: draft.priority,
  wantedBy: draft.wantedBy,
  note: draft.note,
});

export function WishFields({
  workspaceId,
  draft,
  onChange,
}: {
  workspaceId: string;
  draft: WishDraft;
  onChange: (next: WishDraft) => void;
}) {
  const { t } = useTranslation();
  const members = useQuery(membersQuery(workspaceId));
  const set = (patch: Partial<WishDraft>) => onChange({ ...draft, ...patch });
  return (
    <Stack gap="md">
      <SimpleGrid cols={{ base: 1, xs: 2 }} spacing="md">
        <Select
          label={t("wish.priority")}
          allowDeselect={false}
          value={draft.priority}
          data={WISH_PRIORITIES.map((priority) => ({
            value: priority,
            label: t(`wish.priorities.${priority}`),
          }))}
          onChange={(priority) =>
            set({ priority: (priority ?? DEFAULT_WISH_PRIORITY) as WishPriority })
          }
        />
        <Select
          label={t("wish.wantedBy")}
          clearable
          placeholder={t("wish.wantedByNobody")}
          value={draft.wantedBy}
          data={(members.data ?? []).map((member) => ({
            value: member.userId,
            label: member.name,
          }))}
          onChange={(wantedBy) => set({ wantedBy })}
        />
      </SimpleGrid>
      <Textarea
        label={t("wish.note")}
        autosize
        minRows={1}
        value={draft.note}
        onChange={(e) => set({ note: e.currentTarget.value })}
      />
    </Stack>
  );
}
