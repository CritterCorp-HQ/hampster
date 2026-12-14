import { describe, expect, it } from "vitest";
import {
  copyInputSchema,
  creatorSortKey,
  editionInputSchema,
  fold,
  normalizeBarcode,
  searchText,
  titleSortKey,
} from "./catalog.ts";

describe("normalizeBarcode", () => {
  it("keeps a valid EAN-13 and removes hyphens and spaces", () => {
    expect(normalizeBarcode("9783442485406")).toBe("9783442485406");
    expect(normalizeBarcode("978-3-442-48540-6")).toBe("9783442485406");
    expect(normalizeBarcode(" 978 3442 485406 ")).toBe("9783442485406");
  });

  it("converts ISBN-10, also with an X as check digit", () => {
    expect(normalizeBarcode("3-442-48540-1")).toBe("9783442485406");
    expect(normalizeBarcode("080442957X")).toBe("9780804429573");
    expect(normalizeBarcode("080442957x")).toBe("9780804429573");
  });

  it("turns UPC-A into EAN-13", () => {
    expect(normalizeBarcode("724384260927")).toBe("0724384260927");
  });

  it("rejects wrong check digits and anything else", () => {
    expect(normalizeBarcode("9783442485407")).toBeNull();
    expect(normalizeBarcode("3-442-48540-8")).toBeNull();
    expect(normalizeBarcode("12345")).toBeNull();
    expect(normalizeBarcode("Discworld")).toBeNull();
    expect(normalizeBarcode("")).toBeNull();
  });
});

describe("sort keys", () => {
  it("ignores a leading German or English article", () => {
    expect(titleSortKey("Der Hobbit")).toBe("hobbit");
    expect(titleSortKey("The Wall")).toBe("wall");
    expect(titleSortKey("Eine kurze Geschichte der Zeit")).toBe("kurze geschichte der zeit");
    expect(titleSortKey("A")).toBe("a");
  });

  it("folds case, diacritics and ß", () => {
    expect(titleSortKey("Über den Fluß")).toBe("uber den fluss");
    expect(fold("  Ärger   im  Paradies ")).toBe("arger im paradies");
  });

  it("uses an explicit sort title as written", () => {
    expect(titleSortKey("Die Hard", "Die Hard")).toBe("die hard");
    expect(titleSortKey("Die Hard", "  ")).toBe("hard");
  });

  it("sorts by the first creator", () => {
    expect(creatorSortKey([{ name: "The Beatles" }, { name: "George Martin" }])).toBe("beatles");
    expect(creatorSortKey([])).toBe("");
  });
});

describe("searchText", () => {
  it("contains title, creators, publisher, catalogue number and barcode, folded", () => {
    expect(
      searchText({
        title: "Wish You Were Here",
        subtitle: null,
        creators: [{ name: "Pink Floyd" }],
        publisher: "Harvest",
        barcode: "0724382975427",
        details: { catalogueNumber: "SHVL 814", country: "UK" },
      }),
    ).toBe("wish you were here pink floyd harvest shvl 814 0724382975427");
  });
});

describe("editionInputSchema", () => {
  it("accepts a minimal edition and fills the defaults", () => {
    expect(editionInputSchema.parse({ type: "book", title: "  Mort " })).toEqual({
      type: "book",
      title: "Mort",
      subtitle: null,
      creators: [],
      year: undefined,
      format: null,
      publisher: null,
      language: null,
      barcode: null,
      note: null,
      sortTitle: null,
      details: { pages: undefined },
    });
  });

  it("requires a title", () => {
    expect(editionInputSchema.safeParse({ type: "book", title: "  " }).success).toBe(false);
  });

  it("checks the format and the details against the type", () => {
    expect(
      editionInputSchema.safeParse({ type: "film", title: "Mad Max", format: "uhd" }).success,
    ).toBe(true);
    expect(
      editionInputSchema.safeParse({ type: "book", title: "Mort", format: "uhd" }).success,
    ).toBe(false);
    expect(
      editionInputSchema.safeParse({ type: "book", title: "Mort", details: { discs: 2 } }).success,
    ).toBe(false);
    expect(
      editionInputSchema.safeParse({
        type: "music",
        title: "Animals",
        details: { catalogueNumber: "SHVL 815", discs: 1 },
      }).success,
    ).toBe(true);
  });

  it("normalizes the barcode and rejects an invalid one", () => {
    expect(
      editionInputSchema.parse({ type: "book", title: "Mort", barcode: "3-442-48540-1" }).barcode,
    ).toBe("9783442485406");
    const invalid = editionInputSchema.safeParse({
      type: "book",
      title: "Mort",
      barcode: "3-442-48540-8",
    });
    expect(invalid.success).toBe(false);
    expect(invalid.error?.issues[0]?.message).toBe("invalid_barcode");
  });

  it("rejects an unknown type", () => {
    expect(editionInputSchema.safeParse({ type: "game", title: "Catan" }).success).toBe(false);
  });
});

describe("copyInputSchema", () => {
  it("accepts an empty copy", () => {
    expect(copyInputSchema.parse({})).toEqual({
      condition: null,
      acquiredOn: null,
      purchasePrice: null,
      purchaseCurrency: null,
      note: null,
    });
  });

  it("checks condition, date and price", () => {
    expect(copyInputSchema.safeParse({ condition: "very_good" }).success).toBe(true);
    expect(copyInputSchema.safeParse({ condition: "VG+" }).success).toBe(false);
    expect(copyInputSchema.safeParse({ acquiredOn: "2026-02-30" }).success).toBe(false);
    expect(copyInputSchema.safeParse({ purchasePrice: 12.5 }).success).toBe(false);
    expect(copyInputSchema.safeParse({ purchasePrice: -1 }).success).toBe(false);
    expect(copyInputSchema.safeParse({ purchaseCurrency: "GBP" }).success).toBe(true);
    expect(copyInputSchema.safeParse({ purchaseCurrency: "XYZ" }).success).toBe(false);
  });
});
