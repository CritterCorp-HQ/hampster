import { describe, expect, it } from "vitest";
import { parseMediaSearch } from "./catalog-api.ts";
import {
  copyFromDraft,
  draftFromCopy,
  draftFromLookup,
  editionFromDraft,
  emptyCopy,
  emptyEdition,
  validateEdition,
} from "./edition-form.tsx";

const t = ((key: string) => key) as Parameters<typeof validateEdition>[1];

describe("edition drafts", () => {
  it("become the API's shape: trimmed, empty as null, numbers parsed, barcode normalized", () => {
    const draft = {
      ...emptyEdition("music"),
      title: "  Animals ",
      creators: [
        { name: "Pink Floyd", role: "artist" as const },
        { name: "  ", role: "artist" as const },
      ],
      year: "1977",
      format: "lp",
      barcode: "724384260927",
      details: { catalogueNumber: " SHVL 815 ", discs: "1", country: "" },
    };
    expect(validateEdition(draft, t)).toEqual({});
    expect(editionFromDraft(draft)).toMatchObject({
      type: "music",
      title: "Animals",
      subtitle: null,
      creators: [{ name: "Pink Floyd", role: "artist" }],
      year: 1977,
      format: "lp",
      barcode: "0724384260927",
      details: { catalogueNumber: "SHVL 815", discs: 1, country: null, specialFeatures: null },
    });
  });

  it("points at the fields the server would refuse", () => {
    const draft = {
      ...emptyEdition("book"),
      year: "87",
      barcode: "3-442-48540-8",
      details: { pages: "many" },
    };
    expect(Object.keys(validateEdition(draft, t)).sort()).toEqual([
      "barcode",
      "pages",
      "title",
      "year",
    ]);
  });
});

describe("copy drafts", () => {
  it("parse the price as typed in the locale, in the collection's currency", () => {
    const result = copyFromDraft(
      { ...emptyCopy(), price: "12,50", condition: "good" },
      "EUR",
      "de-DE",
    );
    expect(result).toEqual({
      copy: {
        condition: "good",
        acquiredOn: null,
        purchasePrice: 1250,
        purchaseCurrency: "EUR",
        note: null,
      },
    });
    expect(copyFromDraft({ ...emptyCopy(), price: "zwölf" }, "EUR", "de-DE")).toEqual({
      errors: { price: true },
    });
  });

  it("keep the currency a stored price has", () => {
    const draft = draftFromCopy(
      {
        id: "c",
        condition: null,
        acquiredOn: null,
        purchasePrice: 1999,
        purchaseCurrency: "GBP",
        note: null,
        createdAt: "2026-01-01T00:00:00Z",
      },
      "de-DE",
    );
    expect(draft.price).toBe("19,99");
    expect(copyFromDraft(draft, "EUR", "de-DE")).toMatchObject({
      copy: { purchasePrice: 1999, purchaseCurrency: "GBP" },
    });
  });
});

describe("the list's search parameters", () => {
  it("keep only what is set and differs from the defaults", () => {
    expect(parseMediaSearch({ q: "  ", sort: "added", page: "1" })).toEqual({});
    expect(parseMediaSearch({ q: "mort", type: "book", sort: "title", page: "3" })).toEqual({
      q: "mort",
      type: "book",
      sort: "title",
      page: 3,
    });
    expect(parseMediaSearch({ sort: "nonsense", page: "-2" })).toEqual({});
  });
});

describe("lookup drafts", () => {
  it("fill a book from the merged values and survive the round trip to the API's shape", () => {
    const draft = draftFromLookup(
      {
        title: "Mort",
        subtitle: null,
        creators: [{ name: "Terry Pratchett", role: "author" }],
        year: 1989,
        publisher: "Corgi",
        language: "en",
        pages: 316,
        format: "paperback",
      },
      "9780552131063",
    );
    expect(validateEdition(draft, t)).toEqual({});
    expect(editionFromDraft(draft)).toMatchObject({
      type: "book",
      title: "Mort",
      subtitle: null,
      year: 1989,
      format: "paperback",
      barcode: "9780552131063",
      details: { pages: 316 },
    });
  });

  it("keeps an empty creator row when the sources know no creators", () => {
    const draft = draftFromLookup(
      {
        title: "Mort",
        subtitle: null,
        creators: [],
        year: null,
        publisher: null,
        language: null,
        pages: null,
        format: null,
      },
      "9780552131063",
    );
    expect(draft.creators).toEqual([{ name: "", role: "author" }]);
  });
});
