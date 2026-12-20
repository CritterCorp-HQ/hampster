import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { isAllowedCoverUrl } from "./covers.ts";
import { bindingOf, parseDnb, parseDnbSearch } from "./dnb.ts";
import { parseGoogleBooks, parseGoogleSearch, parseGoogleVolume } from "./google-books.ts";
import { barcodeQuery, parseRelease, parseSearch } from "./musicbrainz.ts";
import {
  parseOpenLibrary,
  parseOpenLibraryEdition,
  parseOpenLibrarySearch,
} from "./open-library.ts";
import { SourceError } from "./types.ts";

const fixture = (path: string) =>
  readFileSync(new URL(`./fixtures/${path}`, import.meta.url), "utf8");

describe("DNB", () => {
  const xml = fixture("dnb/9783608939811.xml");

  it("reads a German book from MARC 21", () => {
    const result = parseDnb(xml);
    expect(result?.values).toMatchObject({
      title: "Der Herr der Ringe Teil 1. Die Gefährten",
      subtitle: null,
      creators: [{ name: "J. R. R. Tolkien", role: "author" }],
      year: 2012,
      publisher: "Klett-Cotta",
      language: "de",
      pages: 608,
    });
    expect(result?.raw).toBe(xml);
  });

  it("maps the binding of the requested ISBN only", () => {
    expect(bindingOf(xml, "9783608939811")).toBe("softcover");
    expect(bindingOf(xml, "9783608987010")).toBe("softcover");
    expect(bindingOf(xml, "9780000000000")).toBeNull();
  });

  it("knows nothing for an unknown ISBN", () => {
    expect(parseDnb(fixture("dnb/not-found.xml"))).toBeNull();
  });
});

describe("Open Library", () => {
  it("reads an English book", () => {
    const result = parseOpenLibrary(fixture("open-library/9780552131063.json"), "9780552131063");
    expect(result?.values).toMatchObject({
      title: "Mort",
      publisher: "Corgi Books",
      year: 1989,
      language: "en",
      pages: 316,
      format: "paperback",
    });
  });

  it("knows nothing for an unknown ISBN and rejects garbage", () => {
    expect(parseOpenLibrary(fixture("open-library/not-found.json"), "9781234567897")).toBeNull();
    expect(() => parseOpenLibrary("<html>", "9781234567897")).toThrow(SourceError);
  });
});

describe("Google Books", () => {
  it("reads a book and upgrades its cover URL", () => {
    const result = parseGoogleBooks(fixture("google-books/9780552131063.json"));
    expect(result?.values).toMatchObject({
      title: "Mort",
      subtitle: "A Discworld Novel",
      creators: [{ name: "Terry Pratchett", role: "author" }],
      year: 1989,
      language: "en",
      pages: 316,
    });
    expect(result?.coverUrls[0]).toMatch(/^https:\/\/books\.google\.com\/.*zoom=2/);
    expect(result?.coverUrls[0]).not.toContain("edge=curl");
  });

  it("knows nothing for an unknown ISBN", () => {
    expect(parseGoogleBooks(fixture("google-books/not-found.json"))).toBeNull();
  });
});

describe("cover hosts", () => {
  const hosts = ["covers.openlibrary.org", "*.archive.org"];
  it("allows only https on the known hosts", () => {
    expect(isAllowedCoverUrl("https://covers.openlibrary.org/b/id/1-L.jpg", hosts)).toBe(true);
    expect(isAllowedCoverUrl("https://ia800.us.archive.org/x.jpg", hosts)).toBe(true);
    expect(isAllowedCoverUrl("http://covers.openlibrary.org/b/id/1-L.jpg", hosts)).toBe(false);
    expect(isAllowedCoverUrl("https://archive.org/x.jpg", hosts)).toBe(false);
    expect(isAllowedCoverUrl("https://evil.example/x.jpg", hosts)).toBe(false);
    expect(isAllowedCoverUrl("https://covers.openlibrary.org.evil.example/x", hosts)).toBe(false);
    expect(isAllowedCoverUrl("https://covers.openlibrary.org@evil.example/x", hosts)).toBe(false);
    expect(isAllowedCoverUrl("https://127.0.0.1/x.jpg", hosts)).toBe(false);
    expect(isAllowedCoverUrl("https://covers.openlibrary.org:8443/x", hosts)).toBe(false);
    expect(isAllowedCoverUrl("not a url", hosts)).toBe(false);
  });
});

describe("MusicBrainz", () => {
  it("reads the releases of a search", () => {
    const [release] = parseSearch(fixture("musicbrainz/6025479247712.json"));
    expect(release?.ids).toEqual({ musicbrainz: "11111111-1111-4111-8111-111111111111" });
    expect(release?.values).toMatchObject({
      title: "Abbey Road",
      creators: [{ name: "The Beatles", role: "artist" }],
      publisher: "Apple Records",
      catalogueNumber: "PCS 7088",
      year: 1969,
      country: "GB",
      format: "lp",
      discs: 1,
    });
    expect(release?.coverUrls).toEqual([
      "https://coverartarchive.org/release/11111111-1111-4111-8111-111111111111/front-500",
    ]);
  });

  it("knows nothing for an unknown barcode and rejects garbage", () => {
    expect(parseSearch(fixture("musicbrainz/not-found.json"))).toEqual([]);
    expect(() => parseSearch("<html>")).toThrow(SourceError);
  });

  it("leaves out what MusicBrainz marks as missing", () => {
    const release = parseRelease(
      {
        id: "x",
        title: "Untitled",
        date: "1991-05",
        country: "XW",
        "label-info": [{ "catalog-number": "[none]", label: null }],
        "cover-art-archive": { front: false },
      },
      "{}",
    );
    expect(release?.values).toMatchObject({
      catalogueNumber: null,
      publisher: null,
      year: 1991,
      country: "Worldwide",
      format: null,
      discs: null,
    });
    expect(release?.coverUrls).toEqual([]);
  });

  it("also searches the UPC-A form of an EAN with a leading zero", () => {
    expect(barcodeQuery("0946382416216")).toBe("barcode:(0946382416216 OR 946382416216)");
    expect(barcodeQuery("6025479247712")).toBe("barcode:6025479247712");
  });
});

describe("title search (HAM-13)", () => {
  it("reads the DNB records with their number, ISBN-13 and binding", () => {
    const hits = parseDnbSearch(fixture("dnb/search-ring.xml"));
    expect(hits.map((hit) => [hit.ids.dnb, hit.isbn, hit.values.format])).toEqual([
      ["1022340093", "9783608939811", "softcover"],
      ["450000001", null, null],
    ]);
    expect(hits[0]?.values).toMatchObject({ title: "Der Herr der Ringe", year: 2012, pages: 608 });
    expect(parseDnbSearch(fixture("dnb/not-found.xml"))).toEqual([]);
    expect(() => parseDnbSearch("<diagnostic/>")).toThrow(SourceError);
  });

  it("reads Open Library's works by an edition key, and drops hits without one", () => {
    const hits = parseOpenLibrarySearch(fixture("open-library/search-ring.json"));
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({
      ids: { "open-library": "OL7353617M" },
      isbn: "9780618640157",
      values: { title: "The Lord of the Rings", year: 1954, pages: 1178, language: "en" },
      coverUrl: "https://covers.openlibrary.org/b/id/8474-S.jpg",
    });
    expect(
      parseOpenLibraryEdition(fixture("open-library/edition-OL7353617M.json"), "OL7353617M")
        ?.values,
    ).toMatchObject({ title: "The Lord of the Rings", format: "hardcover" });
  });

  it("reads Google's volumes with their ID and ISBN-13, and a single volume", () => {
    const hits = parseGoogleSearch(fixture("google-books/search-ring.json"));
    expect(hits.map((hit) => [hit.ids["google-books"], hit.isbn])).toEqual([
      ["gbRing1", "9783608939811"],
      ["gbRing2", null],
    ]);
    expect(hits[0]?.coverUrl).toBe("https://books.google.com/books/content?id=gbRing1&zoom=2");
    expect(parseGoogleVolume(fixture("google-books/volume-gbRing2.json"))?.values).toMatchObject({
      title: "Der Herr der Ringe (Sammelband)",
      pages: 1200,
    });
  });
});
