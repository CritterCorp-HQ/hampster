/** The wishlist (HAM-6): what the collection would like to have, most wanted first. */
import { FORMATS, MEDIA_TYPES, type MediaType, WISH_PRIORITIES } from "@hampster/core";
import {
  Alert,
  Anchor,
  Badge,
  Box,
  Button,
  Center,
  CloseButton,
  Group,
  Loader,
  Modal,
  Pagination,
  Select,
  Stack,
  Table,
  Text,
  TextInput,
  Title,
  UnstyledButton,
} from "@mantine/core";
import { useDebouncedValue } from "@mantine/hooks";
import { notifications } from "@mantine/notifications";
import { IconAlertTriangle, IconFlag, IconPlus, IconSearch } from "@tabler/icons-react";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { type FormEvent, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import styles from "../../app.module.css";
import emptyWishlist from "../../assets/illustrations/empty-wishlist.png";
import noResults from "../../assets/illustrations/no-results.png";
import { useFormat } from "../../i18n/format.ts";
import { Scene } from "../../scene.tsx";
import { useCurrentWorkspace, useWorkspaceId } from "../workspaces.tsx";
import {
  MEDIA_SORTS,
  type MediaSort,
  membersQuery,
  parseWishSearch,
  settingsQuery,
  useCatalogMutations,
  type WishItem,
  type WishSearch,
  wishesQuery,
} from "./catalog-api.ts";
import { Cover } from "./cover.tsx";
import { CopyFields, copyFromDraft, emptyCopy } from "./edition-form.tsx";

const PRIORITY_COLORS = { high: "warning", normal: "info", low: "info" } as const;

const creatorNames = (item: { creators: { name: string }[] }) =>
  item.creators.map((creator) => creator.name).join(", ");

export function PriorityBadge({ priority }: { priority: string }) {
  const { t } = useTranslation();
  const known = priority as keyof typeof PRIORITY_COLORS;
  return (
    <Badge leftSection={<IconFlag size={12} />} color={PRIORITY_COLORS[known] ?? "info"} size="sm">
      {t(`wish.priorities.${known}`)}
    </Badge>
  );
}

export function WishlistPage() {
  const { t } = useTranslation();
  const workspaceId = useWorkspaceId();
  const workspace = useCurrentWorkspace();
  const navigate = useNavigate();
  const search = parseWishSearch(useSearch({ strict: false }) as Record<string, unknown>);
  const [query, setQuery] = useState(search.q ?? "");
  const [debounced] = useDebouncedValue(query, 250);
  const [buying, setBuying] = useState<WishItem | null>(null);
  const canEdit = workspace?.role === "owner" || workspace?.role === "editor";
  const members = useQuery(membersQuery(workspaceId));

  const setSearch = (patch: Partial<WishSearch>, keepPage = false) =>
    navigate({
      to: ".",
      search: parseWishSearch({
        ...search,
        ...(!keepPage && { page: undefined }),
        ...patch,
      }) as Record<string, unknown>,
      replace: true,
    });

  // The search field writes to the URL once typing pauses.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only the debounced text triggers this
  useEffect(() => {
    if ((search.q ?? "") !== debounced.trim()) void setSearch({ q: debounced.trim() });
  }, [debounced]);

  const wishes = useQuery(wishesQuery(workspaceId, search));
  const data = wishes.data;
  const filtered = Boolean(
    search.q || search.type || search.format || search.priority || search.wantedBy,
  );
  const formats = search.type ? (FORMATS[search.type as MediaType] as readonly string[]) : [];
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  if (!workspace) return null;
  return (
    <Stack gap="md">
      <Group justify="space-between" align="center">
        <Group gap="sm" align="baseline">
          <Title order={2}>{t("wish.title")}</Title>
          {data && (
            <Text c="dimmed" size="sm">
              {t("wish.total", { count: data.total })}
            </Text>
          )}
        </Group>
        {canEdit && (
          <Button
            leftSection={<IconPlus size={16} />}
            renderRoot={(props) => (
              <Link
                to="/workspaces/$workspaceId/media/new"
                params={{ workspaceId }}
                search={{ mode: "wish" }}
                {...props}
              />
            )}
          >
            {t("wish.add")}
          </Button>
        )}
      </Group>

      <Group gap="sm" align="flex-end" wrap="wrap">
        <TextInput
          aria-label={t("media.search")}
          placeholder={t("media.searchPlaceholder")}
          leftSection={<IconSearch size={16} />}
          rightSection={
            query ? (
              <CloseButton
                aria-label={t("media.resetFilters")}
                size="sm"
                onClick={() => setQuery("")}
              />
            ) : null
          }
          value={query}
          onChange={(e) => setQuery(e.currentTarget.value)}
          style={{ flex: "1 1 260px" }}
        />
        <Select
          aria-label={t("media.type")}
          placeholder={t("media.allTypes")}
          clearable
          w={150}
          value={search.type ?? null}
          data={MEDIA_TYPES.map((type) => ({ value: type, label: t(`mediaTypes.${type}`) }))}
          onChange={(type) => setSearch({ type: type ?? undefined, format: undefined })}
        />
        {formats.length > 0 && (
          <Select
            aria-label={t("media.format")}
            placeholder={t("media.allFormats")}
            clearable
            w={160}
            value={search.format ?? null}
            data={formats.map((format) => ({
              value: format,
              label: t(`formats.${format as "other"}`),
            }))}
            onChange={(format) => setSearch({ format: format ?? undefined })}
          />
        )}
        <Select
          aria-label={t("wish.priority")}
          placeholder={t("wish.anyPriority")}
          clearable
          w={170}
          value={search.priority ?? null}
          data={WISH_PRIORITIES.map((priority) => ({
            value: priority,
            label: t(`wish.priorities.${priority}`),
          }))}
          onChange={(priority) =>
            setSearch({ priority: (priority ?? undefined) as WishSearch["priority"] })
          }
        />
        <Select
          aria-label={t("wish.wantedBy")}
          placeholder={t("wish.anyPerson")}
          clearable
          w={170}
          value={search.wantedBy ?? null}
          data={(members.data ?? []).map((member) => ({
            value: member.userId,
            label: member.name,
          }))}
          onChange={(wantedBy) => setSearch({ wantedBy: wantedBy ?? undefined })}
        />
        <Select
          aria-label={t("media.sort")}
          allowDeselect={false}
          w={190}
          value={search.sort ?? "added"}
          data={MEDIA_SORTS.map((sort) => ({ value: sort, label: t(`media.sorts.${sort}`) }))}
          onChange={(sort) => setSearch({ sort: (sort ?? "added") as MediaSort })}
        />
      </Group>

      {wishes.isError && (
        <Alert color="danger" icon={<IconAlertTriangle size={16} />}>
          {t("wish.loadFailed")}
        </Alert>
      )}
      {wishes.isPending && (
        <Center py="xl">
          <Loader />
        </Center>
      )}
      {data && data.total === 0 && (
        <Scene compact art={filtered ? noResults : emptyWishlist}>
          <Stack gap="xs" align="center">
            <Text>{filtered ? t("wish.noResults") : t("wish.empty")}</Text>
            {filtered ? (
              <Button
                variant="subtle"
                onClick={() => {
                  setQuery("");
                  void navigate({ to: ".", search: {}, replace: true });
                }}
              >
                {t("media.resetFilters")}
              </Button>
            ) : (
              canEdit && <Text c="dimmed">{t("wish.emptyHint")}</Text>
            )}
          </Stack>
        </Scene>
      )}
      {data && data.items.length > 0 && (
        <Box style={{ opacity: wishes.isPlaceholderData ? 0.6 : 1 }}>
          <WishTable
            workspaceId={workspaceId}
            items={data.items}
            canEdit={canEdit}
            onBuy={setBuying}
          />
        </Box>
      )}
      {data && pages > 1 && (
        <Center>
          <Pagination
            total={pages}
            value={search.page ?? 1}
            onChange={(page) => {
              void setSearch({ page }, true);
              window.scrollTo({ top: 0 });
            }}
          />
        </Center>
      )}
      <PurchaseDialog workspaceId={workspaceId} wish={buying} onClose={() => setBuying(null)} />
    </Stack>
  );
}

function WishTable({
  workspaceId,
  items,
  canEdit,
  onBuy,
}: {
  workspaceId: string;
  items: WishItem[];
  canEdit: boolean;
  onBuy: (item: WishItem) => void;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const open = (editionId: string) =>
    navigate({
      to: "/workspaces/$workspaceId/media/$editionId",
      params: { workspaceId, editionId },
    });
  const buy = (item: WishItem) =>
    canEdit ? (
      <Button
        size="compact-sm"
        variant="light"
        onClick={(event) => {
          event.stopPropagation();
          onBuy(item);
        }}
      >
        {t("wish.purchased")}
      </Button>
    ) : null;
  const cover = (item: WishItem, width: number) => (
    <Cover
      workspaceId={workspaceId}
      editionId={item.id}
      hash={item.cover}
      type={item.type}
      size="thumb"
      width={width}
    />
  );

  return (
    <>
      {/* Wide screens: a table. */}
      <Table highlightOnHover verticalSpacing="xs" visibleFrom="sm">
        <Table.Thead>
          <Table.Tr>
            <Table.Th w={52} />
            <Table.Th>{t("media.columnTitle")}</Table.Th>
            <Table.Th>{t("media.columnCreators")}</Table.Th>
            <Table.Th>{t("wish.columnPriority")}</Table.Th>
            <Table.Th>{t("wish.columnWantedBy")}</Table.Th>
            <Table.Th />
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {items.map((item) => (
            <Table.Tr key={item.id} style={{ cursor: "pointer" }} onClick={() => open(item.id)}>
              <Table.Td>{cover(item, 36)}</Table.Td>
              <Table.Td>
                <Anchor
                  fw={500}
                  c="inherit"
                  renderRoot={(props) => (
                    <Link
                      to="/workspaces/$workspaceId/media/$editionId"
                      params={{ workspaceId, editionId: item.id }}
                      {...props}
                    />
                  )}
                >
                  {item.title}
                </Anchor>
                {item.subtitle && (
                  <Text size="sm" c="dimmed" lineClamp={1}>
                    {item.subtitle}
                  </Text>
                )}
                {item.note && (
                  <Text size="xs" c="dimmed" lineClamp={1}>
                    {item.note}
                  </Text>
                )}
              </Table.Td>
              <Table.Td>{creatorNames(item)}</Table.Td>
              <Table.Td>
                <PriorityBadge priority={item.priority} />
              </Table.Td>
              <Table.Td>{item.wantedByName}</Table.Td>
              <Table.Td ta="right">{buy(item)}</Table.Td>
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>

      {/* Phones: a compact list. */}
      <Stack gap="sm" hiddenFrom="sm">
        {items.map((item) => (
          <UnstyledButton
            className={styles.tile}
            key={item.id}
            onClick={() => open(item.id)}
            py="xs"
          >
            <Group gap="sm" wrap="nowrap" align="flex-start">
              {cover(item, 40)}
              <Box style={{ minWidth: 0, flex: 1 }}>
                <Text fw={500} lineClamp={2}>
                  {item.title}
                </Text>
                {item.creators.length > 0 && (
                  <Text size="sm" lineClamp={1}>
                    {creatorNames(item)}
                  </Text>
                )}
                <Group gap="xs">
                  <PriorityBadge priority={item.priority} />
                  {item.wantedByName && (
                    <Text size="xs" c="dimmed">
                      {item.wantedByName}
                    </Text>
                  )}
                </Group>
              </Box>
              {buy(item)}
            </Group>
          </UnstyledButton>
        ))}
      </Stack>
    </>
  );
}

/** "Gekauft": the first copy of the wished edition, which ends the wish. */
function PurchaseDialog({
  workspaceId,
  wish,
  onClose,
}: {
  workspaceId: string;
  wish: WishItem | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { locale } = useFormat();
  const settings = useQuery(settingsQuery(workspaceId));
  const currency = settings.data?.currency ?? "EUR";
  const { addCopy } = useCatalogMutations(workspaceId);
  const today = () => new Date().toISOString().slice(0, 10);
  const [copy, setCopy] = useState(() => ({ ...emptyCopy(), acquiredOn: today() }));
  const [priceError, setPriceError] = useState(false);

  // Every wish starts from a fresh form, with today as the date.
  // biome-ignore lint/correctness/useExhaustiveDependencies: reset when another wish is chosen
  useEffect(() => {
    setCopy({ ...emptyCopy(), acquiredOn: today() });
    setPriceError(false);
    addCopy.reset();
  }, [wish?.id]);

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (!wish) return;
    const parsed = copyFromDraft(copy, currency, locale);
    setPriceError("errors" in parsed);
    if ("errors" in parsed) return;
    await addCopy.mutateAsync({ editionId: wish.id, copy: parsed.copy });
    notifications.show({
      color: "success",
      message: t("wish.purchasedDone", { title: wish.title }),
    });
    onClose();
  };

  return (
    <Modal
      opened={wish !== null}
      onClose={onClose}
      title={wish ? t("wish.purchasedTitle", { title: wish.title }) : ""}
      size="lg"
    >
      <form onSubmit={save}>
        <Stack gap="md">
          <Text size="sm" c="dimmed">
            {t("wish.purchasedHint")}
          </Text>
          <CopyFields draft={copy} onChange={setCopy} currency={currency} priceError={priceError} />
          {addCopy.isError && (
            <Alert color="danger" icon={<IconAlertTriangle size={16} />}>
              {t("edition.saveFailed")}
            </Alert>
          )}
          <Group>
            <Button type="submit" loading={addCopy.isPending}>
              {t("wish.purchasedSave")}
            </Button>
            <Button variant="default" onClick={onClose}>
              {t("edition.cancel")}
            </Button>
          </Group>
        </Stack>
      </form>
    </Modal>
  );
}
