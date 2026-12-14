import { creatorSortKey, type Edition, searchText, titleSortKey } from "@hampster/core";

/** The columns of an edition that come from the input, plus the derived sort and search keys. */
export function editionRow(edition: Edition) {
  return {
    type: edition.type,
    format: edition.format,
    title: edition.title,
    subtitle: edition.subtitle,
    creators: edition.creators,
    year: edition.year ?? null,
    publisher: edition.publisher,
    language: edition.language,
    barcode: edition.barcode,
    note: edition.note,
    sortTitle: edition.sortTitle,
    details: edition.details as Record<string, unknown>,
    titleSortKey: titleSortKey(edition.title, edition.sortTitle),
    creatorSortKey: creatorSortKey(edition.creators),
    searchText: searchText(edition),
  };
}
