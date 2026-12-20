/**
 * "Ohne Barcode suchen": finds releases without a barcode and lists them as candidates: records by
 * catalogue number or artist / title (HAM-5), films by title and year (HAM-14), books by title
 * and author (HAM-13). Used by "Medium hinzufügen" and by the refresh of media without a barcode.
 */
import {
  Alert,
  Anchor,
  Button,
  Group,
  Loader,
  NumberInput,
  SegmentedControl,
  Stack,
  Text,
  TextInput,
} from "@mantine/core";
import { IconAlertTriangle, IconSearch } from "@tabler/icons-react";
import { useMutation } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import noResults from "../../assets/illustrations/no-results.png";
import { Scene } from "../../scene.tsx";
import { useCurrentWorkspace } from "../workspaces.tsx";
import { CandidateList, type CandidateView } from "./candidate-list.tsx";
import { type ReleaseSearchQuery, searchReleases } from "./catalog-api.ts";

export type SearchType = ReleaseSearchQuery["type"];

/** What the search starts with: the fields of every type, the type itself. */
export interface SearchPrefill {
  type?: SearchType;
  catalogueNumber?: string;
  text?: string;
  title?: string;
  year?: string;
  author?: string;
}

export type SearchCandidate = CandidateView & { ids: Record<string, string> };

export function ReleaseSearch({
  workspaceId,
  initial,
  onPick,
  pending,
  pickLabel,
  ownedLabel,
}: {
  workspaceId: string;
  initial?: SearchPrefill;
  /** Gets the picked candidate (its IDs and, if the collection has it, the edition). */
  onPick: (candidate: SearchCandidate & { type?: string | undefined }) => void;
  pending?: number | null;
  pickLabel: string;
  ownedLabel?: string;
}) {
  const { t } = useTranslation();
  const workspace = useCurrentWorkspace();
  const [type, setType] = useState<SearchType>(initial?.type ?? "music");
  const [catalogueNumber, setCatalogueNumber] = useState(initial?.catalogueNumber ?? "");
  const [text, setText] = useState(initial?.text ?? "");
  const [title, setTitle] = useState(initial?.title ?? "");
  const [year, setYear] = useState(initial?.year ?? "");
  const [author, setAuthor] = useState(initial?.author ?? "");
  const [submitted, setSubmitted] = useState(false);

  /** What the fields of the chosen type say, or null while a required one is empty. */
  const query = (): ReleaseSearchQuery | null => {
    if (type === "music")
      return catalogueNumber.trim() || text.trim()
        ? {
            type,
            ...(catalogueNumber.trim() && { catalogueNumber: catalogueNumber.trim() }),
            ...(text.trim() && { text: text.trim() }),
          }
        : null;
    if (!title.trim()) return null;
    if (type === "book")
      return { type, title: title.trim(), ...(author.trim() && { author: author.trim() }) };
    const parsedYear = Number(year);
    return {
      type,
      title: title.trim(),
      ...(Number.isInteger(parsedYear) && parsedYear >= 1800 && { year: parsedYear }),
    };
  };

  const search = useMutation({
    mutationFn: (asked: ReleaseSearchQuery) => searchReleases(workspaceId, asked),
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    event.stopPropagation();
    setSubmitted(true);
    const asked = query();
    if (asked) search.mutate(asked);
  };
  const onEnter = (e: { key: string }) => e.key === "Enter" && submit(e as unknown as FormEvent);

  const switchType = (value: string) => {
    setType(value as SearchType);
    setSubmitted(false);
    search.reset();
  };

  const found = search.data;
  const candidates = (found?.candidates ?? []) as SearchCandidate[];
  const missing = submitted && query() === null && t("common.queryRequired");
  return (
    <Stack gap="sm">
      <SegmentedControl
        aria-label={t("releaseSearch.type")}
        style={{ alignSelf: "flex-start" }}
        value={type}
        onChange={switchType}
        data={[
          { value: "music", label: t("mediaTypes.music") },
          { value: "book", label: t("mediaTypes.book") },
          { value: "film", label: t("mediaTypes.film") },
        ]}
      />
      <Group align="flex-end" gap="sm" wrap="wrap">
        {type === "music" ? (
          <>
            <TextInput
              label={t("releaseSearch.catalogueNumber")}
              value={catalogueNumber}
              onChange={(e) => setCatalogueNumber(e.currentTarget.value)}
              onKeyDown={onEnter}
            />
            <TextInput
              style={{ flex: 1, minWidth: 200 }}
              label={t("releaseSearch.text")}
              description={t("releaseSearch.textHint")}
              error={missing}
              value={text}
              onChange={(e) => setText(e.currentTarget.value)}
              onKeyDown={onEnter}
            />
          </>
        ) : (
          <TextInput
            style={{ flex: 1, minWidth: 200 }}
            label={t("releaseSearch.title")}
            description={t(type === "film" ? "releaseSearch.filmHint" : "releaseSearch.bookHint")}
            error={missing}
            value={title}
            onChange={(e) => setTitle(e.currentTarget.value)}
            onKeyDown={onEnter}
          />
        )}
        {type === "film" && (
          <NumberInput
            w={110}
            label={t("releaseSearch.year")}
            hideControls
            allowDecimal={false}
            allowNegative={false}
            value={year}
            onChange={(value) => setYear(String(value))}
            onKeyDown={onEnter}
          />
        )}
        {type === "book" && (
          <TextInput
            style={{ minWidth: 200 }}
            label={t("releaseSearch.author")}
            value={author}
            onChange={(e) => setAuthor(e.currentTarget.value)}
            onKeyDown={onEnter}
          />
        )}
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
      {found?.unsupported && (
        <Text size="sm">
          {t(`releaseSearch.noSource_${type}`)}
          {workspace?.role === "owner" && (
            <>
              {" "}
              <Anchor
                size="sm"
                renderRoot={(props) => (
                  <Link
                    to="/workspaces/$workspaceId/settings"
                    params={{ workspaceId }}
                    {...props}
                  />
                )}
              >
                {t("releaseSearch.toSources")}
              </Anchor>
            </>
          )}
        </Text>
      )}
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
