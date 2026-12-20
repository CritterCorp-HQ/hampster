import { describe, expect, it } from "vitest";
import {
  type BookHit,
  bindingFormat,
  cleanTitle,
  compareCover,
  compareWithSource,
  creatorRole,
  emptyValues,
  languageCode,
  mergeBookHits,
  mergeEqualCandidates,
  mergeSources,
  musicFormat,
  naturalName,
  type SourceValues,
  sameRelease,
} from "./lookup.ts";

const values = (patch: Partial<SourceValues>): SourceValues => ({ ...emptyValues(), ...patch });

describe("cleaning up", () => {
  it("puts names in natural order and drops life dates", () => {
    expect(naturalName("Pratchett, Terry")).toBe("Terry Pratchett");
    expect(naturalName("Tolkien, J. R. R., 1892-1973")).toBe("J. R. R. Tolkien");
    expect(naturalName("Terry Pratchett")).toBe("Terry Pratchett");
    expect(naturalName("Krege, Wolfgang (Übersetzer)")).toBe("Wolfgang Krege");
  });

  it("removes non-sorting markers and splits a subtitle", () => {
    expect(cleanTitle("¬Der¬ Hobbit")).toEqual({ title: "Der Hobbit", subtitle: null });
    expect(cleanTitle("\u0098Der\u009c Hobbit")).toEqual({ title: "Der Hobbit", subtitle: null });
    expect(cleanTitle("Mort : a Discworld novel /")).toEqual({
      title: "Mort",
      subtitle: "a Discworld novel",
    });
    expect(cleanTitle("Mort : x", "Explicit")).toEqual({ title: "Mort : x", subtitle: "Explicit" });
  });

  it("maps languages to ISO 639-1 where one exists", () => {
    expect(languageCode("ger")).toBe("de");
    expect(languageCode("/languages/eng")).toBe("en");
    expect(languageCode("de")).toBe("de");
    expect(languageCode("gsw")).toBe("gsw");
    expect(languageCode("und")).toBeNull();
    expect(languageCode("")).toBeNull();
  });

  it("maps a binding only when unambiguous", () => {
    expect(bindingFormat("Gb.")).toBe("hardcover");
    expect(bindingFormat("Hardcover")).toBe("hardcover");
    expect(bindingFormat("Pb.")).toBe("paperback");
    expect(bindingFormat("Taschenbuch")).toBe("paperback");
    expect(bindingFormat("kart. : EUR 14.95 (DE)")).toBe("softcover");
    expect(bindingFormat("Broschur")).toBe("softcover");
    expect(bindingFormat("Paperback, kartoniert")).toBeNull();
    expect(bindingFormat("Spiralbindung")).toBeNull();
    expect(bindingFormat(undefined)).toBeNull();
  });

  it("maps roles, unknown ones to other", () => {
    expect(creatorRole("aut")).toBe("author");
    expect(creatorRole("trl")).toBe("translator");
    expect(creatorRole("Herausgeber")).toBe("editor");
    expect(creatorRole("Kartograf")).toBe("other");
  });
});

describe("merging", () => {
  const dnb = values({ title: "Der Hobbit", language: "de", publisher: "Klett-Cotta" });
  const ol = values({ title: "Hobbit", publisher: "Hobbit Presse", pages: 300, year: 2012 });
  const gb = values({ pages: 310, year: 2011, subtitle: "Oder hin und zurück" });

  it("takes German books from DNB first, per field", () => {
    const { values: merged, origin } = mergeSources({
      dnb,
      "open-library": ol,
      "google-books": gb,
    });
    expect(merged).toMatchObject({
      title: "Der Hobbit",
      publisher: "Klett-Cotta",
      pages: 300,
      year: 2012,
      subtitle: "Oder hin und zurück",
    });
    expect(origin).toMatchObject({ title: "dnb", pages: "open-library", subtitle: "google-books" });
  });

  it("puts DNB last for other languages", () => {
    const { values: merged } = mergeSources({
      dnb: values({ title: "Mort (DNB)", language: "en" }),
      "open-library": values({ title: "Mort" }),
    });
    expect(merged.title).toBe("Mort");
  });

  it("copes with missing sources", () => {
    expect(mergeSources({}).values).toEqual(emptyValues());
  });
});

describe("corrections", () => {
  const snapshot = values({ title: "Mort", publisher: "Corgi", year: 1989 });

  it("preselects only uncorrected fields", () => {
    const current = values({ title: "Mort", publisher: "Corgi Books", year: 1989 });
    const source = values({ title: "Mort!", publisher: "Corgi", year: 1989, pages: 316 });
    const diffs = compareWithSource(current, source, snapshot);
    expect(diffs.map((d) => [d.field, d.corrected, d.selected])).toEqual([
      ["title", false, true],
      ["publisher", true, false],
      ["pages", false, true],
    ]);
  });

  it("never offers to blank a field", () => {
    expect(compareWithSource(values({ title: "A" }), values({}), snapshot)).toEqual([]);
  });

  it("without a snapshot, filled fields count as corrected and empty ones are preselected", () => {
    const diffs = compareWithSource(
      values({ title: "Mort" }),
      values({ title: "Mort (2)", pages: 316 }),
      null,
    );
    expect(diffs.map((d) => [d.field, d.corrected, d.selected])).toEqual([
      ["title", true, false],
      ["pages", false, true],
    ]);
  });

  it("treats the cover by hash with the same rule", () => {
    const snap = { source: "a", stored: "b" };
    expect(compareCover("b", "a", snap)).toEqual({
      offered: false,
      corrected: false,
      selected: false,
    });
    expect(compareCover("b", "c", snap)).toEqual({
      offered: true,
      corrected: false,
      selected: true,
    });
    expect(compareCover("upload", "a", snap)).toEqual({
      offered: true,
      corrected: true,
      selected: false,
    });
    expect(compareCover(null, "a", null)).toEqual({
      offered: true,
      corrected: false,
      selected: true,
    });
    expect(compareCover("upload", "a", null)).toEqual({
      offered: true,
      corrected: true,
      selected: false,
    });
    expect(compareCover("x", null, snap).offered).toBe(false);
  });
});

describe("records", () => {
  it("derives the format from the media and the release group", () => {
    expect(musicFormat(['12" Vinyl'], "Album")).toBe("lp");
    expect(musicFormat(["CD", "CD"], "Album")).toBe("cd");
    expect(musicFormat(["Cassette"], null)).toBe("cassette");
    expect(musicFormat(['7" Vinyl'], "Single")).toBe("single");
    expect(musicFormat(["CD"], "EP")).toBe("single");
    expect(musicFormat(["CD", "Vinyl"], "Album")).toBe("other");
    expect(musicFormat(["SACD"], "Album")).toBe("other");
  });

  it("merges candidates that are equal in every field we fill", () => {
    const a = {
      ids: { musicbrainz: "a" },
      values: values({ publisher: "Parlophone", catalogueNumber: "PCS 7088", year: 1969 }),
    };
    const b = {
      ids: { musicbrainz: "b" },
      values: values({ publisher: "parlophone", catalogueNumber: "PCS 7088", year: 1969 }),
    };
    const c = { ids: { musicbrainz: "c" }, values: values({ publisher: "Apple", year: 1969 }) };
    const merged = mergeEqualCandidates([a, b, c]);
    expect(merged.map((m) => m.ids.musicbrainz)).toEqual(["a", "c"]);
  });
});

describe("the same release at two sources", () => {
  it("compares the catalogue number and year, else title and label", () => {
    const mb = values({
      title: "Abbey Road",
      publisher: "Apple",
      catalogueNumber: "PCS 7088",
      year: 1969,
    });
    expect(sameRelease(mb, values({ catalogueNumber: "PCS-7088", year: 1969 }))).toBe(true);
    expect(sameRelease(mb, values({ catalogueNumber: "PCS 7088", year: 1987 }))).toBe(false);
    expect(sameRelease(mb, values({ catalogueNumber: "CDP 7 46446 2", year: 1969 }))).toBe(false);
    const bare = values({ title: "Nevermind", publisher: "DGC" });
    expect(sameRelease(bare, values({ title: "nevermind", publisher: "DGC", year: 1991 }))).toBe(
      true,
    );
    expect(sameRelease(bare, values({ title: "Nevermind", publisher: "Geffen" }))).toBe(false);
    expect(sameRelease(mb, bare)).toBe(false);
  });
});

describe("mergeBookHits", () => {
  const hit = (
    id: "dnb" | "open-library" | "google-books",
    key: string,
    isbn: string | null,
    values: Partial<SourceValues> = {},
  ): BookHit => ({
    ids: { [id]: key },
    values: { ...emptyValues(), title: `Titel ${key}`, ...values },
    isbn,
    coverUrl: null,
  });

  it("joins hits with the same ISBN, collects their IDs and fills gaps", () => {
    const { candidates, total } = mergeBookHits({
      dnb: [hit("dnb", "1", "9783608939811", { publisher: "Klett-Cotta", language: "de" })],
      "google-books": [hit("google-books", "g1", "9783608939811", { pages: 608, year: 2012 })],
    });
    expect(total).toBe(1);
    expect(candidates[0]).toMatchObject({
      ids: { dnb: "1", "google-books": "g1" },
      values: { title: "Titel 1", publisher: "Klett-Cotta", pages: 608, year: 2012 },
    });
  });

  it("keeps hits without ISBN apart, in the order of the sources' priority", () => {
    const { candidates } = mergeBookHits({
      "google-books": [hit("google-books", "g1", null)],
      dnb: [hit("dnb", "d1", null, { language: "de" }), hit("dnb", "d2", null)],
    });
    expect(candidates.map((c) => c.values.title)).toEqual(["Titel d1", "Titel d2", "Titel g1"]);
  });

  it("cuts the list but reports the total", () => {
    const hits = Array.from({ length: 25 }, (_, i) => hit("dnb", String(i), null));
    const { candidates, total } = mergeBookHits({ dnb: hits });
    expect(candidates).toHaveLength(20);
    expect(total).toBe(25);
  });
});
