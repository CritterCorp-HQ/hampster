/**
 * The form fields of an edition and of a copy, used by "add media" and the detail page. The forms
 * keep everything as strings (what the inputs hold) and convert to the API's shapes on submit.
 */
import {
  AGE_RATINGS,
  CONDITIONS,
  type Copy,
  CREATOR_ROLES,
  type CreatorRole,
  currencyExponent,
  DEFAULT_CREATOR_ROLE,
  type Edition,
  FORMATS,
  MEDIA_TYPES,
  type MediaType,
  normalizeBarcode,
  parseAmountInput,
} from "@hampster/core";
import {
  ActionIcon,
  Button,
  Group,
  SegmentedControl,
  Select,
  SimpleGrid,
  Stack,
  Text,
  Textarea,
  TextInput,
  Tooltip,
} from "@mantine/core";
import { IconPlus, IconX } from "@tabler/icons-react";
import type { TFunction } from "i18next";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { useFormat } from "../../i18n/format.ts";
import type { CopyDetail, EditionDetail } from "./catalog-api.ts";

// --- Edition --------------------------------------------------------------------------------------

export interface EditionDraft {
  type: MediaType;
  title: string;
  subtitle: string;
  creators: { name: string; role: CreatorRole }[];
  year: string;
  format: string | null;
  publisher: string;
  language: string | null;
  barcode: string;
  note: string;
  sortTitle: string;
  /** Type-specific fields by key, as typed. */
  details: Record<string, string>;
}

type DetailField = { key: string; kind: "text" | "int" | "ageRating"; label: string };

/** The type-specific fields of each type (labels are i18n keys under `edition`). */
const DETAIL_FIELDS: Record<MediaType, DetailField[]> = {
  book: [{ key: "pages", kind: "int", label: "pages" }],
  film: [
    { key: "editionName", kind: "text", label: "editionName" },
    { key: "runningTime", kind: "int", label: "runningTime" },
    { key: "ageRating", kind: "ageRating", label: "ageRating" },
    { key: "discs", kind: "int", label: "discs" },
  ],
  music: [
    { key: "catalogueNumber", kind: "text", label: "catalogueNumber" },
    { key: "country", kind: "text", label: "country" },
    { key: "discs", kind: "int", label: "discsMusic" },
    { key: "specialFeatures", kind: "text", label: "specialFeatures" },
  ],
  other: [],
};

export function detailFields(type: string): DetailField[] {
  return DETAIL_FIELDS[type as MediaType] ?? [];
}

export function emptyEdition(type: MediaType): EditionDraft {
  return {
    type,
    title: "",
    subtitle: "",
    creators: [{ name: "", role: DEFAULT_CREATOR_ROLE[type] }],
    year: "",
    format: null,
    publisher: "",
    language: null,
    barcode: "",
    note: "",
    sortTitle: "",
    details: {},
  };
}

/** A draft filled from a lookup's merged values. */
export function draftFromLookup(
  values: {
    title: string | null;
    subtitle: string | null;
    creators: { name: string; role: string }[];
    year: number | null;
    publisher: string | null;
    language: string | null;
    pages: number | null;
    format: string | null;
    catalogueNumber?: string | null | undefined;
    country?: string | null | undefined;
    discs?: number | null | undefined;
    editionName?: string | null | undefined;
    runningTime?: number | null | undefined;
    ageRating?: string | null | undefined;
  },
  barcode: string,
  type: MediaType = "book",
): EditionDraft {
  const draft = emptyEdition(type);
  return {
    ...draft,
    title: values.title ?? "",
    subtitle: values.subtitle ?? "",
    creators:
      values.creators.length > 0
        ? values.creators.map((c) => ({ name: c.name, role: c.role as CreatorRole }))
        : draft.creators,
    year: values.year === null ? "" : String(values.year),
    publisher: values.publisher ?? "",
    language: values.language,
    format: values.format,
    barcode,
    details: Object.fromEntries(
      (type === "music"
        ? [
            ["catalogueNumber", values.catalogueNumber],
            ["country", values.country],
            ["discs", values.discs],
          ]
        : type === "film"
          ? [
              ["editionName", values.editionName],
              ["runningTime", values.runningTime],
              ["ageRating", values.ageRating],
              ["discs", values.discs],
            ]
          : [["pages", values.pages]]
      )
        .filter(([, value]) => value !== null && value !== undefined)
        .map(([key, value]) => [key, String(value)]),
    ),
  };
}

export function draftFromEdition(edition: EditionDetail): EditionDraft {
  const details: Record<string, string> = {};
  for (const [key, value] of Object.entries(edition.details ?? {})) {
    if (value !== null && value !== undefined) details[key] = String(value);
  }
  return {
    type: (MEDIA_TYPES as readonly string[]).includes(edition.type)
      ? (edition.type as MediaType)
      : "other",
    title: edition.title,
    subtitle: edition.subtitle ?? "",
    creators: edition.creators.map((creator) => ({
      name: creator.name,
      role: creator.role as CreatorRole,
    })),
    year: edition.year === null ? "" : String(edition.year),
    format: edition.format,
    publisher: edition.publisher ?? "",
    language: edition.language,
    barcode: edition.barcode ?? "",
    note: edition.note ?? "",
    sortTitle: edition.sortTitle ?? "",
    details,
  };
}

const text = (value: string) => (value.trim() === "" ? null : value.trim());
const int = (value: string | undefined) => {
  if (!value?.trim()) return null;
  const n = Number(value.trim());
  return Number.isInteger(n) ? n : Number.NaN;
};

export type EditionErrors = Partial<Record<string, string>>;

/** Checks what the server would refuse, so the form can point at the field. */
export function validateEdition(draft: EditionDraft, t: TFunction): EditionErrors {
  const errors: EditionErrors = {};
  if (!draft.title.trim()) errors.title = t("edition.invalid");
  const year = int(draft.year);
  if (year !== null && !(year >= 1000 && year <= 2999)) errors.year = t("edition.invalid");
  if (draft.barcode.trim() && !normalizeBarcode(draft.barcode))
    errors.barcode = t("edition.invalidBarcode");
  for (const field of detailFields(draft.type)) {
    if (field.kind !== "int") continue;
    const value = int(draft.details[field.key]);
    if (value !== null && !(value >= 1 && value <= 100_000))
      errors[field.key] = t("edition.invalid");
  }
  return errors;
}

/** The draft as the API takes it (after `validateEdition` found nothing). */
export function editionFromDraft(draft: EditionDraft): Edition {
  const details: Record<string, string | number | null> = {};
  for (const field of detailFields(draft.type)) {
    const raw = draft.details[field.key] ?? "";
    details[field.key] = field.kind === "int" ? int(raw) : text(raw);
  }
  return {
    type: draft.type,
    format: draft.type === "other" ? null : draft.format,
    title: draft.title.trim(),
    subtitle: text(draft.subtitle),
    creators: draft.creators
      .filter((creator) => creator.name.trim() !== "")
      .map((creator) => ({ name: creator.name.trim(), role: creator.role })),
    year: int(draft.year),
    publisher: text(draft.publisher),
    language: draft.language,
    barcode: draft.barcode.trim() ? normalizeBarcode(draft.barcode) : null,
    note: text(draft.note),
    sortTitle: text(draft.sortTitle),
    details,
  } as Edition;
}

/** Languages offered for an edition (ISO 639-1); others can't be picked, but are shown. */
const LANGUAGES = [
  "de",
  "en",
  "fr",
  "es",
  "it",
  "nl",
  "sv",
  "da",
  "no",
  "fi",
  "pl",
  "cs",
  "pt",
  "ru",
  "ja",
  "zh",
  "ko",
  "la",
];

export function useLanguageName() {
  const { locale } = useFormat();
  return useMemo(() => {
    const names = new Intl.DisplayNames([locale], { type: "language" });
    return (code: string) => names.of(code) ?? code;
  }, [locale]);
}

export function EditionFields({
  draft,
  onChange,
  errors,
  autoFocus = false,
}: {
  draft: EditionDraft;
  onChange: (next: EditionDraft) => void;
  errors: EditionErrors;
  autoFocus?: boolean;
}) {
  const { t } = useTranslation();
  const languageName = useLanguageName();
  const set = (patch: Partial<EditionDraft>) => onChange({ ...draft, ...patch });
  const setDetail = (key: string, value: string) =>
    set({ details: { ...draft.details, [key]: value } });

  const changeType = (type: MediaType) => {
    // Creators keep their names; the default role and the format follow the new type.
    const creators = draft.creators.map((creator) =>
      creator.role === DEFAULT_CREATOR_ROLE[draft.type]
        ? { ...creator, role: DEFAULT_CREATOR_ROLE[type] }
        : creator,
    );
    set({ type, creators, format: null });
  };

  const formats = FORMATS[draft.type] as readonly string[];
  const languages = [...new Set([...LANGUAGES, ...(draft.language ? [draft.language] : [])])]
    .map((code) => ({ value: code, label: languageName(code) }))
    .sort((a, b) => a.label.localeCompare(b.label));

  return (
    <Stack gap="md">
      <SegmentedControl
        aria-label={t("edition.type")}
        value={draft.type}
        onChange={(value) => changeType(value as MediaType)}
        data={MEDIA_TYPES.map((type) => ({ value: type, label: t(`mediaTypes.${type}`) }))}
        fullWidth
      />
      <TextInput
        label={t("edition.title")}
        required
        data-autofocus={autoFocus || undefined}
        autoFocus={autoFocus}
        value={draft.title}
        error={errors.title}
        onChange={(e) => set({ title: e.currentTarget.value })}
      />
      <TextInput
        label={t("edition.subtitle")}
        value={draft.subtitle}
        onChange={(e) => set({ subtitle: e.currentTarget.value })}
      />

      <Stack gap={6}>
        <Text size="sm" fw={500}>
          {t("edition.creators")}
        </Text>
        {draft.creators.map((creator, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: rows have no identity; order is the data
          <Group key={index} gap="xs" wrap="nowrap" align="flex-start">
            <TextInput
              aria-label={t("edition.creatorName")}
              placeholder={t("edition.creatorName")}
              value={creator.name}
              style={{ flex: 1 }}
              onChange={(e) => {
                const creators = [...draft.creators];
                creators[index] = { ...creator, name: e.currentTarget.value };
                set({ creators });
              }}
            />
            <Select
              aria-label={t("edition.creatorRole")}
              w={150}
              allowDeselect={false}
              value={creator.role}
              data={CREATOR_ROLES.map((role) => ({
                value: role,
                label: t(`creatorRoles.${role}`),
              }))}
              onChange={(role) => {
                if (!role) return;
                const creators = [...draft.creators];
                creators[index] = { ...creator, role: role as CreatorRole };
                set({ creators });
              }}
            />
            <Tooltip label={t("edition.removeCreator")}>
              <ActionIcon
                variant="subtle"
                color="gray"
                size="lg"
                aria-label={t("edition.removeCreator")}
                onClick={() => set({ creators: draft.creators.filter((_, i) => i !== index) })}
              >
                <IconX size={16} />
              </ActionIcon>
            </Tooltip>
          </Group>
        ))}
        <Group>
          <Button
            variant="subtle"
            size="compact-sm"
            leftSection={<IconPlus size={14} />}
            onClick={() =>
              set({
                creators: [...draft.creators, { name: "", role: DEFAULT_CREATOR_ROLE[draft.type] }],
              })
            }
          >
            {t("edition.addCreator")}
          </Button>
        </Group>
      </Stack>

      <SimpleGrid cols={{ base: 1, xs: 2 }} spacing="md">
        {formats.length > 0 && (
          <Select
            label={t("edition.format")}
            clearable
            value={draft.format}
            data={formats.map((format) => ({
              value: format,
              label: t(`formats.${format as "other"}`),
            }))}
            onChange={(format) => set({ format })}
          />
        )}
        <TextInput
          label={t("edition.year")}
          inputMode="numeric"
          value={draft.year}
          error={errors.year}
          onChange={(e) => set({ year: e.currentTarget.value })}
        />
        <TextInput
          label={draft.type === "music" ? t("edition.label") : t("edition.publisher")}
          value={draft.publisher}
          onChange={(e) => set({ publisher: e.currentTarget.value })}
        />
        <Select
          label={t("edition.language")}
          clearable
          searchable
          value={draft.language}
          data={languages}
          onChange={(language) => set({ language })}
        />
        <TextInput
          label={t("edition.barcode")}
          description={t("edition.barcodeHint")}
          inputMode="numeric"
          value={draft.barcode}
          error={errors.barcode}
          onChange={(e) => set({ barcode: e.currentTarget.value })}
        />
        {detailFields(draft.type).map((field) =>
          field.kind === "ageRating" ? (
            <Select
              key={field.key}
              label={t(`edition.${field.label as "ageRating"}`)}
              clearable
              value={draft.details[field.key] ?? null}
              data={AGE_RATINGS.map((rating) => ({
                value: rating,
                label: t("edition.ageRatingValue", { rating }),
              }))}
              onChange={(value) => setDetail(field.key, value ?? "")}
            />
          ) : (
            <TextInput
              key={field.key}
              label={t(`edition.${field.label as "pages"}`)}
              inputMode={field.kind === "int" ? "numeric" : undefined}
              placeholder={
                field.key === "editionName"
                  ? t("edition.editionNamePlaceholder")
                  : field.key === "specialFeatures"
                    ? t("edition.specialFeaturesPlaceholder")
                    : undefined
              }
              value={draft.details[field.key] ?? ""}
              error={errors[field.key]}
              onChange={(e) => setDetail(field.key, e.currentTarget.value)}
            />
          ),
        )}
      </SimpleGrid>

      <Textarea
        label={t("edition.note")}
        autosize
        minRows={2}
        value={draft.note}
        onChange={(e) => set({ note: e.currentTarget.value })}
      />
      <TextInput
        label={t("edition.sortTitle")}
        description={t("edition.sortTitleHint")}
        value={draft.sortTitle}
        onChange={(e) => set({ sortTitle: e.currentTarget.value })}
      />
    </Stack>
  );
}

// --- Copy ------------------------------------------------------------------------------------------

export interface CopyDraft {
  condition: string | null;
  acquiredOn: string;
  price: string;
  /** The stored price's currency, sent back unchanged (null: the collection's). */
  currency: string | null;
  note: string;
}

export const emptyCopy = (): CopyDraft => ({
  condition: null,
  acquiredOn: "",
  price: "",
  currency: null,
  note: "",
});

/** An amount in minor units as a person would type it ("12,50"). */
export function amountText(minor: number, currency: string, locale: string): string {
  const exponent = currencyExponent(currency);
  return new Intl.NumberFormat(locale, {
    minimumFractionDigits: exponent,
    maximumFractionDigits: exponent,
    useGrouping: false,
  }).format(minor / 10 ** exponent);
}

export function draftFromCopy(copy: CopyDetail, locale: string): CopyDraft {
  return {
    condition: copy.condition,
    acquiredOn: copy.acquiredOn ?? "",
    price:
      copy.purchasePrice === null || !copy.purchaseCurrency
        ? ""
        : amountText(copy.purchasePrice, copy.purchaseCurrency, locale),
    currency: copy.purchaseCurrency,
    note: copy.note ?? "",
  };
}

/** The draft as the API takes it, or the field errors. */
export function copyFromDraft(
  draft: CopyDraft,
  collectionCurrency: string,
  locale: string,
): { copy: Copy } | { errors: Record<string, true> } {
  let purchasePrice: number | null = null;
  const currency = draft.currency ?? collectionCurrency;
  if (draft.price.trim()) {
    try {
      purchasePrice = parseAmountInput(draft.price, currency, locale);
    } catch {
      return { errors: { price: true } };
    }
    if (purchasePrice < 0) return { errors: { price: true } };
  }
  return {
    copy: {
      condition: draft.condition as Copy["condition"],
      acquiredOn: draft.acquiredOn || null,
      purchasePrice,
      purchaseCurrency: purchasePrice === null ? null : currency,
      note: text(draft.note),
    },
  };
}

export function CopyFields({
  draft,
  onChange,
  currency,
  priceError,
}: {
  draft: CopyDraft;
  onChange: (next: CopyDraft) => void;
  /** The currency the price is entered in. */
  currency: string;
  priceError: boolean;
}) {
  const { t } = useTranslation();
  const set = (patch: Partial<CopyDraft>) => onChange({ ...draft, ...patch });
  return (
    <Stack gap="md">
      <SimpleGrid cols={{ base: 1, xs: 3 }} spacing="md">
        <Select
          label={t("copy.condition")}
          clearable
          value={draft.condition}
          data={CONDITIONS.map((condition) => ({
            value: condition,
            label: t(`conditions.${condition}`),
          }))}
          onChange={(condition) => set({ condition })}
        />
        <TextInput
          label={t("copy.acquiredOn")}
          type="date"
          value={draft.acquiredOn}
          onChange={(e) => set({ acquiredOn: e.currentTarget.value })}
        />
        <TextInput
          label={t("copy.purchasePrice")}
          inputMode="decimal"
          rightSection={
            <Text size="xs" c="dimmed">
              {draft.currency ?? currency}
            </Text>
          }
          rightSectionWidth={48}
          value={draft.price}
          error={priceError ? t("copy.invalidPrice") : undefined}
          onChange={(e) => set({ price: e.currentTarget.value })}
        />
      </SimpleGrid>
      <Textarea
        label={t("copy.note")}
        autosize
        minRows={1}
        value={draft.note}
        onChange={(e) => set({ note: e.currentTarget.value })}
      />
    </Stack>
  );
}
