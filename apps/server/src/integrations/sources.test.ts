import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { isAllowedCoverUrl } from "./covers.ts";
import { bindingOf, parseDnb } from "./dnb.ts";
import { parseGoogleBooks } from "./google-books.ts";
import { parseOpenLibrary } from "./open-library.ts";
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
