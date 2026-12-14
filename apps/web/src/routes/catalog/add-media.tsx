/** "Medium hinzufügen": a new edition with its first copy and, optionally, a cover. */
import type { MediaType } from "@hampster/core";
import {
  Accordion,
  Alert,
  Anchor,
  Button,
  Card,
  Checkbox,
  Group,
  Stack,
  Text,
  Title,
} from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { IconAlertTriangle, IconArrowLeft } from "@tabler/icons-react";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { type FormEvent, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useFormat } from "../../i18n/format.ts";
import { scanQuery, useCaptureMutations } from "../capture/capture-api.ts";
import { useCurrentWorkspace, useWorkspaceId } from "../workspaces.tsx";
import { CandidateList } from "./candidate-list.tsx";
import {
  ApiError,
  coverFile,
  type LookupResponse,
  type LookupSnapshot,
  lookupRelease,
  settingsQuery,
  useCatalogMutations,
} from "./catalog-api.ts";
import { CoverPicker } from "./cover-editor.tsx";
import {
  type CopyDraft,
  CopyFields,
  copyFromDraft,
  draftFromLookup,
  type EditionDraft,
  type EditionErrors,
  EditionFields,
  editionFromDraft,
  emptyCopy,
  emptyEdition,
  validateEdition,
} from "./edition-form.tsx";
import { LookupField, LookupNotice, type LookupOutcome } from "./lookup-field.tsx";
import { ReleaseSearch } from "./release-search.tsx";

const LAST_TYPE_KEY = "hampster.lastMediaType";

function readLastType(): MediaType {
  try {
    const stored = localStorage.getItem(LAST_TYPE_KEY);
    return stored === "film" || stored === "music" || stored === "other" ? stored : "book";
  } catch {
    return "book";
  }
}

export function AddMediaPage() {
  const { t } = useTranslation();
  const { locale } = useFormat();
  const workspaceId = useWorkspaceId();
  const workspace = useCurrentWorkspace();
  const navigate = useNavigate();
  const settings = useQuery(settingsQuery(workspaceId));
  const currency = settings.data?.currency ?? "EUR";
  const { createEdition, addCopy } = useCatalogMutations(workspaceId);
  // Coming from the queue "Zu klären": barcode and copy defaults of the scan, and the entry to
  // resolve once the medium is saved (HAM-3).
  const { scan: scanId } = useSearch({ strict: false }) as { scan?: string };
  const queued = useQuery({ ...scanQuery(workspaceId, scanId ?? ""), enabled: Boolean(scanId) });
  const { resolve } = useCaptureMutations(workspaceId);

  const [edition, setEdition] = useState<EditionDraft>(() => emptyEdition(readLastType()));
  const [copy, setCopy] = useState<CopyDraft>(emptyCopy);
  const [cover, setCover] = useState<File | null>(null);
  const [errors, setErrors] = useState<EditionErrors>({});
  const [priceError, setPriceError] = useState(false);
  const [another, setAnother] = useState(false);
  // Bumped to remount the form (focus on the title) for the next item.
  const [round, setRound] = useState(0);
  const [existing, setExisting] = useState<{ editionId: string; title: string } | null>(null);
  // The barcode lookup (HAM-2): what it found, to be saved with the edition as its snapshot.
  const [fromLookup, setFromLookup] = useState(false);
  const [notice, setNotice] = useState<{
    found: boolean;
    outcomes: LookupOutcome;
    unsupported: boolean;
  } | null>(null);
  const [snapshot, setSnapshot] = useState<LookupSnapshot | null>(null);
  // Several releases fit the code: the person picks one (HAM-5).
  const [candidates, setCandidates] = useState<Extract<
    LookupResponse,
    { status: "ambiguous" }
  > | null>(null);
  // The source's cover as a file: while it is still the chosen cover, it counts as the source's.
  const [sourceCover, setSourceCover] = useState<{ file: File; hash: string } | null>(null);

  const [prefilled, setPrefilled] = useState(false);
  useEffect(() => {
    const entry = queued.data;
    if (!entry || prefilled) return;
    setPrefilled(true);
    const isbn = entry.code.startsWith("978") || entry.code.startsWith("979");
    setEdition({ ...emptyEdition(isbn ? "book" : edition.type), barcode: entry.code });
    setCopy({ ...emptyCopy(), condition: entry.condition, acquiredOn: entry.acquiredOn ?? "" });
    setRound((n) => n + 1);
  }, [queued.data, prefilled, edition.type]);

  const [searching, setSearching] = useState(false);

  const resetLookup = () => {
    setSearching(false);
    setCandidates(null);
    setFromLookup(false);
    setNotice(null);
    setSnapshot(null);
    setSourceCover(null);
  };

  const onLookup = (result: LookupResponse) => {
    resetLookup();
    setExisting(null);
    if (result.status === "exists") {
      setFromLookup(true);
      setExisting({ editionId: result.editionId, title: result.title });
      return;
    }
    if (result.status === "ambiguous") {
      setCandidates(result);
      // Films: the retail title's values fill the form meanwhile; "Keiner davon" keeps them.
      const base = result.base;
      if (base) {
        setEdition(draftFromLookup(base.values, result.barcode ?? "", result.type));
        const file = base.cover ? coverFile(base.cover.data) : null;
        setCover(file);
        if (file && base.cover) setSourceCover({ file, hash: base.cover.hash });
        setSnapshot(base.snapshot);
        setNotice({ found: true, outcomes: base.outcomes, unsupported: false });
        setErrors({});
        setRound((n) => n + 1);
      }
      return;
    }
    const isbn = Boolean(result.barcode?.startsWith("978") || result.barcode?.startsWith("979"));
    if (result.status === "found") {
      setEdition(draftFromLookup(result.values, result.barcode ?? "", result.type));
      const file = result.cover ? coverFile(result.cover.data) : null;
      setCover(file);
      if (file && result.cover) setSourceCover({ file, hash: result.cover.hash });
      setSnapshot(result.snapshot);
      setNotice({ found: true, outcomes: result.outcomes, unsupported: false });
    } else {
      setEdition({ ...emptyEdition(isbn ? "book" : edition.type), barcode: result.barcode ?? "" });
      setCover(null);
      setNotice({ found: false, outcomes: result.outcomes, unsupported: result.unsupported });
    }
    setErrors({});
    setRound((n) => n + 1);
  };

  const done = async (editionId: string, title: string, coverFailed = false) => {
    if (scanId) await resolve.mutateAsync({ scanId, editionId }).catch(() => undefined);
    notifications.show({ color: "teal", message: t("edition.saved", { title }) });
    if (coverFailed) notifications.show({ color: "red", message: t("edition.coverFailed") });
    if (another) {
      // The type stays, everything else starts over.
      setEdition(emptyEdition(edition.type));
      setCopy(emptyCopy());
      setCover(null);
      setExisting(null);
      resetLookup();
      setRound((n) => n + 1);
      window.scrollTo({ top: 0 });
    } else {
      await navigate({
        to: "/workspaces/$workspaceId/media/$editionId",
        params: { workspaceId, editionId },
      });
    }
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setExisting(null);
    const found = validateEdition(edition, t);
    const parsed = copyFromDraft(copy, currency, locale);
    setErrors(found);
    setPriceError("errors" in parsed);
    if (Object.keys(found).length > 0 || "errors" in parsed) return;
    try {
      localStorage.setItem(LAST_TYPE_KEY, edition.type);
    } catch {
      // Only a convenience.
    }
    const input = editionFromDraft(edition);
    try {
      const created = await createEdition.mutateAsync({
        edition: input,
        copy: parsed.copy,
        cover,
        snapshot,
        coverSourceHash: cover && sourceCover?.file === cover ? sourceCover.hash : null,
      });
      await done(created.id, input.title, created.coverFailed);
    } catch (error) {
      if (error instanceof ApiError && error.code === "barcode_exists") {
        setExisting({
          editionId: String(error.body.editionId),
          title: String(error.body.title),
        });
      }
    }
  };

  const addCopyInstead = async () => {
    if (!existing) return;
    const parsed = copyFromDraft(copy, currency, locale);
    if ("errors" in parsed) return setPriceError(true);
    await addCopy.mutateAsync({ editionId: existing.editionId, copy: parsed.copy });
    await done(existing.editionId, existing.title);
  };

  const error = createEdition.error ?? addCopy.error;
  const errorMessage =
    error && !(error instanceof ApiError && error.code === "barcode_exists")
      ? t("edition.saveFailed")
      : null;

  if (workspace && workspace.role === "viewer") return null;
  return (
    <Stack gap="lg" maw={760}>
      <Anchor
        size="sm"
        renderRoot={(props) => (
          <Link to="/workspaces/$workspaceId" params={{ workspaceId }} {...props} />
        )}
      >
        <Group gap={4}>
          <IconArrowLeft size={14} />
          {t("edition.back")}
        </Group>
      </Anchor>
      <Title order={2}>{t("edition.addTitle")}</Title>

      <Card withBorder padding="lg">
        <Stack gap="md">
          <LookupField workspaceId={workspaceId} onResult={onLookup} />
          <Anchor
            component="button"
            type="button"
            size="sm"
            style={{ alignSelf: "flex-start" }}
            onClick={() => setSearching((open) => !open)}
          >
            {t("releaseSearch.link")}
          </Anchor>
          {searching && (
            <ReleaseSearch
              workspaceId={workspaceId}
              pickLabel={t("candidates.pick")}
              ownedLabel={t("edition.addCopyInstead")}
              onPick={async (candidate) => {
                if (candidate.owned) {
                  const parsed = copyFromDraft(copy, currency, locale);
                  if ("errors" in parsed) return setPriceError(true);
                  await addCopy.mutateAsync({
                    editionId: candidate.owned.editionId,
                    copy: parsed.copy,
                  });
                  return done(candidate.owned.editionId, candidate.owned.title);
                }
                const result = await lookupRelease(workspaceId, null, candidate.ids);
                setSearching(false);
                onLookup(result);
              }}
            />
          )}
          {notice && <LookupNotice {...notice} />}
          {candidates && (
            <Stack gap="xs">
              <Text size="sm" fw={500}>
                {t("candidates.title")}
              </Text>
              <CandidateList
                candidates={candidates.candidates}
                total={candidates.total}
                pickLabel={t("candidates.pick")}
                onPick={async (index) => {
                  const ids = candidates.candidates[index]?.ids as Record<string, string>;
                  onLookup(
                    await lookupRelease(
                      workspaceId,
                      candidates.barcode,
                      ids,
                      candidates.type === "film" ? "film" : "music",
                    ),
                  );
                }}
              />
              {candidates.base && (
                <Button
                  variant="subtle"
                  size="compact-sm"
                  style={{ alignSelf: "flex-start" }}
                  onClick={() => setCandidates(null)}
                >
                  {t("candidates.none")}
                </Button>
              )}
            </Stack>
          )}
          {existing && fromLookup && (
            <Alert color="yellow" icon={<IconAlertTriangle size={16} />}>
              <Stack gap="sm">
                <Text size="sm">{t("edition.exists", { title: existing.title })}</Text>
                <Group>
                  <Button size="xs" loading={addCopy.isPending} onClick={addCopyInstead}>
                    {t("edition.addCopyInstead")}
                  </Button>
                  <Button
                    size="xs"
                    variant="default"
                    renderRoot={(props) => (
                      <Link
                        to="/workspaces/$workspaceId/media/$editionId"
                        params={{ workspaceId, editionId: existing.editionId }}
                        {...props}
                      />
                    )}
                  >
                    {t("edition.openExisting")}
                  </Button>
                </Group>
              </Stack>
            </Alert>
          )}
        </Stack>
      </Card>

      <form onSubmit={submit} key={round}>
        <Stack gap="lg">
          <Card withBorder padding="lg">
            <Group align="flex-start" gap="lg" wrap="wrap">
              <CoverPicker file={cover} onChange={setCover} type={edition.type} />
              <div style={{ flex: "1 1 320px", minWidth: 0 }}>
                <EditionFields draft={edition} onChange={setEdition} errors={errors} autoFocus />
              </div>
            </Group>
          </Card>

          <Accordion variant="contained" defaultValue={null}>
            <Accordion.Item value="copy">
              <Accordion.Control>
                <Text fw={500}>{t("edition.firstCopy")}</Text>
                <Text size="sm" c="dimmed">
                  {t("edition.firstCopyHint")}
                </Text>
              </Accordion.Control>
              <Accordion.Panel>
                <CopyFields
                  draft={copy}
                  onChange={setCopy}
                  currency={currency}
                  priceError={priceError}
                />
              </Accordion.Panel>
            </Accordion.Item>
          </Accordion>

          {Object.keys(errors).length > 0 && (
            <Alert color="red" icon={<IconAlertTriangle size={16} />}>
              {t("edition.invalid")}
            </Alert>
          )}
          {priceError && (
            <Alert color="red" icon={<IconAlertTriangle size={16} />}>
              {t("copy.invalidPrice")}
            </Alert>
          )}
          {errorMessage && (
            <Alert color="red" icon={<IconAlertTriangle size={16} />}>
              {errorMessage}
            </Alert>
          )}
          {existing && !fromLookup && (
            <Alert color="yellow" icon={<IconAlertTriangle size={16} />}>
              <Stack gap="sm">
                <Text size="sm">{t("edition.exists", { title: existing.title })}</Text>
                <Group>
                  <Button size="xs" loading={addCopy.isPending} onClick={addCopyInstead}>
                    {t("edition.addCopyInstead")}
                  </Button>
                  <Button
                    size="xs"
                    variant="default"
                    renderRoot={(props) => (
                      <Link
                        to="/workspaces/$workspaceId/media/$editionId"
                        params={{ workspaceId, editionId: existing.editionId }}
                        {...props}
                      />
                    )}
                  >
                    {t("edition.openExisting")}
                  </Button>
                </Group>
              </Stack>
            </Alert>
          )}

          <Group justify="space-between">
            <Checkbox
              label={t("edition.addAnother")}
              checked={another}
              onChange={(e) => setAnother(e.currentTarget.checked)}
            />
            <Group>
              <Button
                variant="default"
                renderRoot={(props) => (
                  <Link to="/workspaces/$workspaceId" params={{ workspaceId }} {...props} />
                )}
              >
                {t("edition.cancel")}
              </Button>
              <Button type="submit" loading={createEdition.isPending}>
                {t("edition.save")}
              </Button>
            </Group>
          </Group>
        </Stack>
      </form>
    </Stack>
  );
}
