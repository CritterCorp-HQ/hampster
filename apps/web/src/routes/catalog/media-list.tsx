/** The start page of a collection: its media as a table or a cover grid, searchable and paged. */
import { FORMATS, MEDIA_TYPES, type MediaType } from "@hampster/core";
import {
  Alert,
  Anchor,
  Box,
  Button,
  Center,
  CloseButton,
  Group,
  Loader,
  Pagination,
  SegmentedControl,
  Select,
  SimpleGrid,
  Stack,
  Table,
  Text,
  TextInput,
  Title,
  UnstyledButton,
} from "@mantine/core";
import { useDebouncedValue } from "@mantine/hooks";
import {
  IconAlertTriangle,
  IconLayoutGrid,
  IconList,
  IconPlus,
  IconScan,
  IconSearch,
} from "@tabler/icons-react";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import styles from "../../app.module.css";
import emptyCollection from "../../assets/illustrations/empty-collection.png";
import noResults from "../../assets/illustrations/no-results.png";
import { Scene } from "../../scene.tsx";
import { useCurrentWorkspace, useWorkspaceId } from "../workspaces.tsx";
import {
  MEDIA_SORTS,
  type MediaItem,
  type MediaSearch,
  type MediaSort,
  mediaQuery,
  parseMediaSearch,
} from "./catalog-api.ts";
import { Cover } from "./cover.tsx";
import { Tag } from "./tag.tsx";

type View = "table" | "grid";
const VIEW_KEY = "hampster.mediaView";

function readView(): View {
  try {
    return localStorage.getItem(VIEW_KEY) === "grid" ? "grid" : "table";
  } catch {
    return "table";
  }
}
function rememberView(view: View) {
  try {
    localStorage.setItem(VIEW_KEY, view);
  } catch {
    // Not essential: the table is the default.
  }
}

/** "Terry Pratchett, Stephen Briggs" */
const creatorNames = (item: { creators: { name: string }[] }) =>
  item.creators.map((creator) => creator.name).join(", ");

function useTypeFormat() {
  const { t } = useTranslation();
  return (item: { type: string; format: string | null }) =>
    [
      t(`mediaTypes.${item.type as MediaType}`),
      item.format && t(`formats.${item.format as "other"}`),
    ]
      .filter(Boolean)
      .join(" · ");
}

export function MediaListPage() {
  const { t } = useTranslation();
  const workspaceId = useWorkspaceId();
  const workspace = useCurrentWorkspace();
  const navigate = useNavigate();
  const search = parseMediaSearch(useSearch({ strict: false }) as Record<string, unknown>);
  const [view, setView] = useState<View>(readView);
  const [query, setQuery] = useState(search.q ?? "");
  const [debounced] = useDebouncedValue(query, 250);
  const canEdit = workspace?.role === "owner" || workspace?.role === "editor";

  const setSearch = (patch: Partial<MediaSearch>, keepPage = false) =>
    navigate({
      to: ".",
      search: parseMediaSearch({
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

  const media = useQuery(mediaQuery(workspaceId, search));
  const data = media.data;
  const filtered = Boolean(search.q || search.type || search.format);
  const formats = search.type ? (FORMATS[search.type as MediaType] as readonly string[]) : [];
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  if (!workspace) return null;
  return (
    <Stack gap="md">
      <Group justify="space-between" align="center">
        <Group gap="sm" align="baseline">
          <Title order={2}>{t("media.title")}</Title>
          {data && (
            <Text c="dimmed" size="sm">
              {t("media.total", { count: data.total })}
            </Text>
          )}
        </Group>
        {canEdit && (
          <Group gap="sm">
            <Button
              variant="default"
              leftSection={<IconScan size={16} />}
              renderRoot={(props) => (
                <Link to="/workspaces/$workspaceId/capture" params={{ workspaceId }} {...props} />
              )}
            >
              {t("capture.nav")}
            </Button>
            <Button
              leftSection={<IconPlus size={16} />}
              renderRoot={(props) => (
                <Link to="/workspaces/$workspaceId/media/new" params={{ workspaceId }} {...props} />
              )}
            >
              {t("media.add")}
            </Button>
          </Group>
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
          aria-label={t("media.sort")}
          allowDeselect={false}
          w={190}
          value={search.sort ?? "added"}
          data={MEDIA_SORTS.map((sort) => ({ value: sort, label: t(`media.sorts.${sort}`) }))}
          onChange={(sort) => setSearch({ sort: (sort ?? "added") as MediaSort })}
        />
        <SegmentedControl
          aria-label={t("media.view")}
          value={view}
          onChange={(value) => {
            setView(value as View);
            rememberView(value as View);
          }}
          data={[
            {
              value: "table",
              label: (
                <Center>
                  <IconList size={16} aria-label={t("media.viewTable")} />
                </Center>
              ),
            },
            {
              value: "grid",
              label: (
                <Center>
                  <IconLayoutGrid size={16} aria-label={t("media.viewGrid")} />
                </Center>
              ),
            },
          ]}
        />
      </Group>

      {media.isError && (
        <Alert color="danger" icon={<IconAlertTriangle size={16} />}>
          {t("media.loadFailed")}
        </Alert>
      )}
      {media.isPending && (
        <Center py="xl">
          <Loader />
        </Center>
      )}
      {data && data.total === 0 && (
        <Scene compact art={filtered ? noResults : emptyCollection}>
          <Stack gap="xs" align="center">
            <Text>{filtered ? t("media.noResults") : t("media.empty")}</Text>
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
              canEdit && <Text c="dimmed">{t("media.emptyHint")}</Text>
            )}
          </Stack>
        </Scene>
      )}
      {data && data.items.length > 0 && (
        <Box style={{ opacity: media.isPlaceholderData ? 0.6 : 1 }}>
          {view === "grid" ? (
            <MediaGrid workspaceId={workspaceId} items={data.items} />
          ) : (
            <MediaTable workspaceId={workspaceId} items={data.items} />
          )}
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
    </Stack>
  );
}

function EditionLink({
  workspaceId,
  editionId,
  children,
}: {
  workspaceId: string;
  editionId: string;
  children: React.ReactNode;
}) {
  return (
    <Anchor
      fw={500}
      c="inherit"
      renderRoot={(props) => (
        <Link
          to="/workspaces/$workspaceId/media/$editionId"
          params={{ workspaceId, editionId }}
          {...props}
        />
      )}
    >
      {children}
    </Anchor>
  );
}

function CopiesBadge({ count }: { count: number }) {
  const { t } = useTranslation();
  if (count <= 1) return null;
  return <Tag>{t("media.copies", { count })}</Tag>;
}

function MediaTable({ workspaceId, items }: { workspaceId: string; items: MediaItem[] }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const typeFormat = useTypeFormat();
  const open = (editionId: string) =>
    navigate({
      to: "/workspaces/$workspaceId/media/$editionId",
      params: { workspaceId, editionId },
    });

  return (
    <>
      {/* Wide screens: a table. */}
      <Table highlightOnHover verticalSpacing="xs" visibleFrom="sm">
        <Table.Thead>
          <Table.Tr>
            <Table.Th w={52} />
            <Table.Th>{t("media.columnTitle")}</Table.Th>
            <Table.Th>{t("media.columnCreators")}</Table.Th>
            <Table.Th>{t("media.columnType")}</Table.Th>
            <Table.Th ta="right">{t("media.columnYear")}</Table.Th>
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {items.map((item) => (
            <Table.Tr key={item.id} style={{ cursor: "pointer" }} onClick={() => open(item.id)}>
              <Table.Td>
                <Cover
                  workspaceId={workspaceId}
                  editionId={item.id}
                  hash={item.cover}
                  type={item.type}
                  size="thumb"
                  width={36}
                />
              </Table.Td>
              <Table.Td>
                <Group gap="xs" wrap="nowrap">
                  <Box>
                    <EditionLink workspaceId={workspaceId} editionId={item.id}>
                      {item.title}
                    </EditionLink>
                    {item.subtitle && (
                      <Text size="sm" c="dimmed" lineClamp={1}>
                        {item.subtitle}
                      </Text>
                    )}
                  </Box>
                  <CopiesBadge count={item.copies} />
                </Group>
              </Table.Td>
              <Table.Td>{creatorNames(item)}</Table.Td>
              <Table.Td>
                <Text size="sm" c="dimmed">
                  {typeFormat(item)}
                </Text>
              </Table.Td>
              <Table.Td ta="right">{item.year}</Table.Td>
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
              <Cover
                workspaceId={workspaceId}
                editionId={item.id}
                hash={item.cover}
                type={item.type}
                size="thumb"
                width={40}
              />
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
                  <Text size="xs" c="dimmed">
                    {[typeFormat(item), item.year].filter(Boolean).join(" · ")}
                  </Text>
                  <CopiesBadge count={item.copies} />
                </Group>
              </Box>
            </Group>
          </UnstyledButton>
        ))}
      </Stack>
    </>
  );
}

function MediaGrid({ workspaceId, items }: { workspaceId: string; items: MediaItem[] }) {
  return (
    <SimpleGrid cols={{ base: 2, xs: 3, md: 4, lg: 6 }} spacing="md" verticalSpacing="lg">
      {items.map((item) => (
        <UnstyledButton
          className={styles.tile}
          key={item.id}
          renderRoot={(props) => (
            <Link
              to="/workspaces/$workspaceId/media/$editionId"
              params={{ workspaceId, editionId: item.id }}
              {...props}
            />
          )}
        >
          <Stack gap={6}>
            <Cover
              workspaceId={workspaceId}
              editionId={item.id}
              hash={item.cover}
              type={item.type}
              size="full"
              width="100%"
            />
            <Box>
              <Text fw={500} size="sm" lineClamp={2}>
                {item.title}
              </Text>
              {item.creators.length > 0 && (
                <Text size="xs" c="dimmed" lineClamp={1}>
                  {creatorNames(item)}
                </Text>
              )}
              <CopiesBadge count={item.copies} />
            </Box>
          </Stack>
        </UnstyledButton>
      ))}
    </SimpleGrid>
  );
}
