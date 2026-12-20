/** One edition: its data and cover on top, its copies below; editing in place. */
import { DEFAULT_CREATOR_ROLE, formatMoney, type MediaType } from "@hampster/core";
import {
  ActionIcon,
  Alert,
  Anchor,
  Box,
  Button,
  Card,
  Center,
  Group,
  Loader,
  Stack,
  Table,
  Text,
  Title,
  Tooltip,
} from "@mantine/core";
import { notifications } from "@mantine/notifications";
import {
  IconAlertTriangle,
  IconArrowLeft,
  IconPencil,
  IconPlus,
  IconTrash,
} from "@tabler/icons-react";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
import { type FormEvent, type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import { useFormat } from "../../i18n/format.ts";
import { useCurrentWorkspace, useWorkspaceId } from "../workspaces.tsx";
import {
  ApiError,
  type CopyDetail,
  type EditionDetail,
  editionQuery,
  membersQuery,
  settingsQuery,
  useCatalogMutations,
} from "./catalog-api.ts";
import { CoverEditor } from "./cover-editor.tsx";
import {
  type CopyDraft,
  CopyFields,
  copyFromDraft,
  detailFields,
  draftFromCopy,
  draftFromEdition,
  type EditionDraft,
  type EditionErrors,
  EditionFields,
  editionFromDraft,
  emptyCopy,
  useLanguageName,
  validateEdition,
} from "./edition-form.tsx";
import { RefreshButton } from "./refresh-dialog.tsx";
import type { SearchPrefill } from "./release-search.tsx";
import { Tag } from "./tag.tsx";
import { draftFromWish, type WishDraft, WishFields, wishFromDraft } from "./wish-form.tsx";
import { PriorityBadge } from "./wishlist-page.tsx";

/** What the refresh's search starts with for a medium that has no barcode and no stored IDs. */
function searchPrefill(edition: EditionDetail): SearchPrefill {
  const creator = edition.creators[0]?.name;
  if (edition.type === "film")
    return {
      type: "film",
      title: edition.title,
      ...(edition.year && { year: String(edition.year) }),
    };
  if (edition.type === "book")
    return { type: "book", title: edition.title, ...(creator && { author: creator }) };
  return {
    type: "music",
    ...(typeof edition.details?.catalogueNumber === "string" && {
      catalogueNumber: edition.details.catalogueNumber,
    }),
    text: [creator, edition.title].filter(Boolean).join(" / "),
  };
}

export function EditionPage() {
  const { t } = useTranslation();
  const workspaceId = useWorkspaceId();
  const workspace = useCurrentWorkspace();
  const { editionId } = useParams({ strict: false }) as { editionId: string };
  const edition = useQuery(editionQuery(workspaceId, editionId));
  const canEdit = workspace?.role === "owner" || workspace?.role === "editor";

  const wished = Boolean(edition.data?.wish);
  const back = (
    <Anchor
      size="sm"
      renderRoot={(props) => (
        <Link
          to={wished ? "/workspaces/$workspaceId/wishes" : "/workspaces/$workspaceId"}
          params={{ workspaceId }}
          {...props}
        />
      )}
    >
      <Group gap={4}>
        <IconArrowLeft size={14} />
        {wished ? t("wish.back") : t("edition.back")}
      </Group>
    </Anchor>
  );

  if (edition.isPending)
    return (
      <Center py="xl">
        <Loader />
      </Center>
    );
  if (edition.isError)
    return (
      <Alert color="danger" icon={<IconAlertTriangle size={16} />}>
        {t("edition.saveFailed")}
      </Alert>
    );
  if (!edition.data)
    return (
      <Stack gap="md">
        {back}
        <Text>{t("edition.notFound")}</Text>
      </Stack>
    );

  return (
    <Stack gap="xl">
      {back}
      <EditionSection workspaceId={workspaceId} edition={edition.data} canEdit={canEdit} />
      {edition.data.wish && (
        <WishSection
          workspaceId={workspaceId}
          edition={edition.data}
          wish={edition.data.wish}
          canEdit={canEdit}
        />
      )}
      {!edition.data.wish && (
        <CopiesSection workspaceId={workspaceId} edition={edition.data} canEdit={canEdit} />
      )}
    </Stack>
  );
}

// --- The edition -----------------------------------------------------------------------------------

function EditionSection({
  workspaceId,
  edition,
  canEdit,
}: {
  workspaceId: string;
  edition: EditionDetail;
  canEdit: boolean;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { updateEdition, deleteEdition } = useCatalogMutations(workspaceId);
  const [draft, setDraft] = useState<EditionDraft | null>(null);
  const [errors, setErrors] = useState<EditionErrors>({});
  const [conflict, setConflict] = useState<{ editionId: string; title: string } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (!draft) return;
    const found = validateEdition(draft, t);
    setErrors(found);
    setConflict(null);
    if (Object.keys(found).length > 0) return;
    try {
      await updateEdition.mutateAsync({ editionId: edition.id, edition: editionFromDraft(draft) });
      setDraft(null);
    } catch (error) {
      if (error instanceof ApiError && error.code === "barcode_exists")
        setConflict({ editionId: String(error.body.editionId), title: String(error.body.title) });
    }
  };

  const remove = async () => {
    await deleteEdition.mutateAsync(edition.id);
    await navigate({
      to: edition.wish ? "/workspaces/$workspaceId/wishes" : "/workspaces/$workspaceId",
      params: { workspaceId },
    });
  };

  return (
    <Group align="flex-start" gap="xl" wrap="wrap">
      <CoverEditor
        workspaceId={workspaceId}
        editionId={edition.id}
        hash={edition.cover}
        type={edition.type}
        canEdit={canEdit}
      />
      <Box style={{ flex: "1 1 360px", minWidth: 0 }}>
        {draft ? (
          <form onSubmit={save}>
            <Stack gap="md">
              <EditionFields draft={draft} onChange={setDraft} errors={errors} />
              {conflict && (
                <Alert color="warning" icon={<IconAlertTriangle size={16} />}>
                  <Group gap="sm">
                    <Text size="sm">{t("edition.exists", { title: conflict.title })}</Text>
                    <Anchor
                      size="sm"
                      renderRoot={(props) => (
                        <Link
                          to="/workspaces/$workspaceId/media/$editionId"
                          params={{ workspaceId, editionId: conflict.editionId }}
                          {...props}
                        />
                      )}
                    >
                      {t("edition.openExisting")}
                    </Anchor>
                  </Group>
                </Alert>
              )}
              {updateEdition.isError && !conflict && (
                <Alert color="danger" icon={<IconAlertTriangle size={16} />}>
                  {t("edition.saveFailed")}
                </Alert>
              )}
              <Group>
                <Button type="submit" loading={updateEdition.isPending}>
                  {t("edition.save")}
                </Button>
                <Button variant="default" onClick={() => setDraft(null)}>
                  {t("edition.cancel")}
                </Button>
              </Group>
            </Stack>
          </form>
        ) : (
          <Stack gap="md">
            <EditionView edition={edition} />
            {canEdit && (
              <Stack gap="sm">
                <Group>
                  <Button
                    variant="default"
                    leftSection={<IconPencil size={16} />}
                    onClick={() => {
                      setErrors({});
                      setDraft(draftFromEdition(edition));
                    }}
                  >
                    {t("edition.edit")}
                  </Button>
                  {(edition.barcode ||
                    edition.type === "music" ||
                    edition.type === "film" ||
                    edition.type === "book") && (
                    <RefreshButton
                      workspaceId={workspaceId}
                      editionId={edition.id}
                      prefill={searchPrefill(edition)}
                    />
                  )}
                  {!confirmDelete && (
                    <Button
                      variant="subtle"
                      leftSection={<IconTrash size={16} />}
                      onClick={() => setConfirmDelete(true)}
                    >
                      {edition.wish ? t("wish.delete") : t("edition.delete")}
                    </Button>
                  )}
                </Group>
                {confirmDelete && (
                  <ConfirmDelete
                    message={
                      edition.wish
                        ? t("wish.deleteConfirm", { title: edition.title })
                        : t("edition.deleteConfirm", { title: edition.title })
                    }
                    confirm={edition.wish ? t("wish.deleteReally") : t("edition.deleteReally")}
                    pending={deleteEdition.isPending}
                    onConfirm={remove}
                    onCancel={() => setConfirmDelete(false)}
                  />
                )}
              </Stack>
            )}
          </Stack>
        )}
      </Box>
    </Group>
  );
}

function EditionView({ edition }: { edition: EditionDetail }) {
  const { t } = useTranslation();
  const format = useFormat();
  const languageName = useLanguageName();
  const type = edition.type as MediaType;
  const details = (edition.details ?? {}) as Record<string, unknown>;

  const rows: [string, ReactNode][] = [];
  const add = (label: string, value: ReactNode) => {
    if (value !== null && value !== undefined && value !== "") rows.push([label, value]);
  };
  add(t("edition.year"), edition.year);
  add(type === "music" ? t("edition.label") : t("edition.publisher"), edition.publisher);
  add(t("edition.language"), edition.language && languageName(edition.language));
  for (const field of detailFields(type)) {
    const value = details[field.key];
    if (value === null || value === undefined || value === "") continue;
    add(
      t(`edition.${field.label as "pages"}`),
      field.kind === "ageRating"
        ? t("edition.ageRatingValue", { rating: String(value) })
        : String(value),
    );
  }
  add(t("edition.barcode"), edition.barcode);

  return (
    <Stack gap="sm">
      <Box>
        <Title order={2}>{edition.title}</Title>
        {edition.subtitle && (
          <Text size="lg" c="dimmed">
            {edition.subtitle}
          </Text>
        )}
      </Box>
      {edition.creators.length > 0 && (
        <Text>
          {edition.creators
            .map((creator) =>
              creator.role === DEFAULT_CREATOR_ROLE[type]
                ? creator.name
                : `${creator.name} (${t(`creatorRoles.${creator.role as "other"}`)})`,
            )
            .join(", ")}
        </Text>
      )}
      <Group gap="xs">
        <Tag>{t(`mediaTypes.${type}`)}</Tag>
        {edition.format && <Tag>{t(`formats.${edition.format as "other"}`)}</Tag>}
      </Group>
      {rows.length > 0 && (
        <Table variant="vertical" layout="fixed" withTableBorder={false} maw={520}>
          <Table.Tbody>
            {rows.map(([label, value]) => (
              <Table.Tr key={label}>
                <Table.Th w={180} bg="transparent" fw={400} c="dimmed">
                  {label}
                </Table.Th>
                <Table.Td>{value}</Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}
      {edition.note && <Text style={{ whiteSpace: "pre-wrap" }}>{edition.note}</Text>}
      {edition.source && (
        <Text size="xs" c="dimmed">
          {t("attribution", {
            sources: edition.source.sources.map((id) => t(`sources.${id as "dnb"}`)).join(", "),
            date: format.date(edition.source.fetchedAt),
          })}
        </Text>
      )}
    </Stack>
  );
}

function ConfirmDelete({
  message,
  confirm,
  pending,
  onConfirm,
  onCancel,
  extra,
}: {
  message: string;
  confirm: string;
  pending: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  /** A third way out, e.g. "Als Wunsch behalten". */
  extra?: { label: string; onClick: () => void };
}) {
  const { t } = useTranslation();
  return (
    <Alert color="danger" icon={<IconAlertTriangle size={16} />}>
      <Stack gap="sm">
        <Text size="sm">{message}</Text>
        <Group>
          <Button color="danger" size="xs" loading={pending} onClick={onConfirm}>
            {confirm}
          </Button>
          {extra && (
            <Button variant="light" size="xs" disabled={pending} onClick={extra.onClick}>
              {extra.label}
            </Button>
          )}
          <Button variant="default" size="xs" onClick={onCancel}>
            {t("edition.cancel")}
          </Button>
        </Group>
      </Stack>
    </Alert>
  );
}

// --- The wish --------------------------------------------------------------------------------------

function WishSection({
  workspaceId,
  edition,
  wish,
  canEdit,
}: {
  workspaceId: string;
  edition: EditionDetail;
  wish: NonNullable<EditionDetail["wish"]>;
  canEdit: boolean;
}) {
  const { t } = useTranslation();
  const format = useFormat();
  const members = useQuery(membersQuery(workspaceId));
  const { updateWish } = useCatalogMutations(workspaceId);
  const [draft, setDraft] = useState<WishDraft | null>(null);
  const [buying, setBuying] = useState(false);
  const person = members.data?.find((member) => member.userId === wish.wantedBy)?.name;

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (!draft) return;
    await updateWish.mutateAsync({ editionId: edition.id, wish: wishFromDraft(draft) });
    setDraft(null);
  };

  return (
    <Stack gap="md">
      <Group justify="space-between">
        <Title order={3}>{t("wish.detailTitle")}</Title>
        {canEdit && !draft && !buying && (
          <Group gap="xs">
            <Button
              variant="default"
              size="xs"
              leftSection={<IconPencil size={14} />}
              onClick={() => setDraft(draftFromWish(wish))}
            >
              {t("wish.edit")}
            </Button>
            <Button size="xs" leftSection={<IconPlus size={14} />} onClick={() => setBuying(true)}>
              {t("wish.purchased")}
            </Button>
          </Group>
        )}
      </Group>
      <Card withBorder padding="md">
        {draft ? (
          <form onSubmit={save}>
            <Stack gap="md">
              <WishFields workspaceId={workspaceId} draft={draft} onChange={setDraft} />
              {updateWish.isError && (
                <Alert color="danger" icon={<IconAlertTriangle size={16} />}>
                  {t("edition.saveFailed")}
                </Alert>
              )}
              <Group>
                <Button type="submit" size="xs" loading={updateWish.isPending}>
                  {t("edition.save")}
                </Button>
                <Button variant="default" size="xs" onClick={() => setDraft(null)}>
                  {t("edition.cancel")}
                </Button>
              </Group>
            </Stack>
          </form>
        ) : buying ? (
          <Stack gap="md">
            <Text size="sm" c="dimmed">
              {t("wish.purchasedHint")}
            </Text>
            <CopyForm
              workspaceId={workspaceId}
              editionId={edition.id}
              initial={{ ...emptyCopy(), acquiredOn: new Date().toISOString().slice(0, 10) }}
              onDone={() => setBuying(false)}
            />
          </Stack>
        ) : (
          <Stack gap="xs">
            <Group gap="sm">
              <PriorityBadge priority={wish.priority} />
              {person && (
                <Text size="sm">
                  {t("wish.wantedBy")}: {person}
                </Text>
              )}
            </Group>
            {wish.note && (
              <Text size="sm" style={{ whiteSpace: "pre-wrap" }}>
                {wish.note}
              </Text>
            )}
            <Text size="xs" c="dimmed">
              {t("copy.addedOn", { date: format.date(wish.createdAt) })}
            </Text>
          </Stack>
        )}
      </Card>
    </Stack>
  );
}

// --- Copies ------------------------------------------------------------------------------------------

function CopiesSection({
  workspaceId,
  edition,
  canEdit,
}: {
  workspaceId: string;
  edition: EditionDetail;
  canEdit: boolean;
}) {
  const { t } = useTranslation();
  const [adding, setAdding] = useState(false);
  return (
    <Stack gap="md">
      <Group justify="space-between">
        <Title order={3}>{t("copy.title", { count: edition.copies.length })}</Title>
        {canEdit && !adding && (
          <Button
            variant="default"
            size="xs"
            leftSection={<IconPlus size={14} />}
            onClick={() => setAdding(true)}
          >
            {t("copy.add")}
          </Button>
        )}
      </Group>
      {edition.copies.map((copy, index) => (
        <CopyCard
          key={copy.id}
          workspaceId={workspaceId}
          edition={edition}
          copy={copy}
          number={index + 1}
          canEdit={canEdit}
        />
      ))}
      {adding && (
        <Card withBorder padding="md">
          <CopyForm
            workspaceId={workspaceId}
            editionId={edition.id}
            initial={emptyCopy()}
            onDone={() => setAdding(false)}
          />
        </Card>
      )}
    </Stack>
  );
}

function CopyCard({
  workspaceId,
  edition,
  copy,
  number,
  canEdit,
}: {
  workspaceId: string;
  edition: EditionDetail;
  copy: CopyDetail;
  number: number;
  canEdit: boolean;
}) {
  const { t } = useTranslation();
  const format = useFormat();
  const navigate = useNavigate();
  const { deleteCopy } = useCatalogMutations(workspaceId);
  const [editing, setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const last = edition.copies.length === 1;

  const remove = async (keepAsWish = false) => {
    const result = await deleteCopy.mutateAsync({
      editionId: edition.id,
      copyId: copy.id,
      keepAsWish,
    });
    // The last copy took the edition with it.
    if (result.editionDeleted)
      await navigate({ to: "/workspaces/$workspaceId", params: { workspaceId } });
    else if (result.wished)
      notifications.show({ color: "success", message: t("wish.kept", { title: edition.title }) });
  };

  if (editing)
    return (
      <Card withBorder padding="md">
        <CopyForm
          workspaceId={workspaceId}
          editionId={edition.id}
          copyId={copy.id}
          initial={draftFromCopy(copy, format.locale)}
          onDone={() => setEditing(false)}
        />
      </Card>
    );

  const facts = [
    copy.acquiredOn && `${t("copy.acquiredOn")} ${format.calendarDate(copy.acquiredOn)}`,
    copy.purchasePrice !== null &&
      copy.purchaseCurrency &&
      formatMoney(copy.purchasePrice, copy.purchaseCurrency, format.locale),
  ].filter(Boolean);

  return (
    <Card withBorder padding="md">
      <Stack gap="xs">
        <Group justify="space-between" wrap="nowrap" align="flex-start">
          <Group gap="sm">
            <Text fw={500}>{t("copy.number", { n: number })}</Text>
            {copy.condition ? (
              <Tag>{t(`conditions.${copy.condition as "good"}`)}</Tag>
            ) : (
              <Text size="sm" c="dimmed">
                {t("copy.noCondition")}
              </Text>
            )}
          </Group>
          {canEdit && (
            <Group gap={4} wrap="nowrap">
              <Tooltip label={t("copy.edit")}>
                <ActionIcon
                  variant="subtle"
                  aria-label={t("copy.edit")}
                  onClick={() => setEditing(true)}
                >
                  <IconPencil size={16} />
                </ActionIcon>
              </Tooltip>
              <Tooltip label={t("copy.delete")}>
                <ActionIcon
                  variant="subtle"
                  aria-label={t("copy.delete")}
                  onClick={() => setConfirmDelete(true)}
                >
                  <IconTrash size={16} />
                </ActionIcon>
              </Tooltip>
            </Group>
          )}
        </Group>
        {facts.length > 0 && <Text size="sm">{facts.join(" · ")}</Text>}
        {copy.note && (
          <Text size="sm" style={{ whiteSpace: "pre-wrap" }}>
            {copy.note}
          </Text>
        )}
        <Text size="xs" c="dimmed">
          {t("copy.addedOn", { date: format.date(copy.createdAt) })}
        </Text>
        {confirmDelete && (
          <ConfirmDelete
            message={
              last ? t("copy.deleteLastConfirm", { title: edition.title }) : t("copy.deleteConfirm")
            }
            confirm={t("copy.deleteReally")}
            pending={deleteCopy.isPending}
            onConfirm={() => remove()}
            onCancel={() => setConfirmDelete(false)}
            {...(last && { extra: { label: t("wish.keep"), onClick: () => remove(true) } })}
          />
        )}
      </Stack>
    </Card>
  );
}

function CopyForm({
  workspaceId,
  editionId,
  copyId,
  initial,
  onDone,
}: {
  workspaceId: string;
  editionId: string;
  copyId?: string;
  initial: CopyDraft;
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const { locale } = useFormat();
  const settings = useQuery(settingsQuery(workspaceId));
  const currency = settings.data?.currency ?? "EUR";
  const { addCopy, updateCopy } = useCatalogMutations(workspaceId);
  const [draft, setDraft] = useState(initial);
  const [priceError, setPriceError] = useState(false);
  const mutation = copyId ? updateCopy : addCopy;

  const save = async (event: FormEvent) => {
    event.preventDefault();
    const parsed = copyFromDraft(draft, currency, locale);
    setPriceError("errors" in parsed);
    if ("errors" in parsed) return;
    if (copyId) await updateCopy.mutateAsync({ editionId, copyId, copy: parsed.copy });
    else await addCopy.mutateAsync({ editionId, copy: parsed.copy });
    onDone();
  };

  return (
    <form onSubmit={save}>
      <Stack gap="md">
        <CopyFields draft={draft} onChange={setDraft} currency={currency} priceError={priceError} />
        {mutation.isError && (
          <Alert color="danger" icon={<IconAlertTriangle size={16} />}>
            {t("edition.saveFailed")}
          </Alert>
        )}
        <Group>
          <Button type="submit" size="xs" loading={mutation.isPending}>
            {t("edition.save")}
          </Button>
          <Button variant="default" size="xs" onClick={onDone}>
            {t("edition.cancel")}
          </Button>
        </Group>
      </Stack>
    </form>
  );
}
