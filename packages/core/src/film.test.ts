import { describe, expect, it } from "vitest";
import { cleanRetailTitle, looksLikeFilm, matchKey } from "./film.ts";

describe("cleaning a retail title", () => {
  it("takes format, discs and edition out of a mediabook title", () => {
    expect(
      cleanRetailTitle("Blu-ray - Stan & Ollie (+ DVD) (Limited 3-Disc Collector's Edition)"),
    ).toEqual({
      title: "Stan & Ollie",
      format: "bluray",
      discs: 3,
      editionName: "Limited Collector's Edition",
    });
  });

  it("reads a plain title with the format in brackets", () => {
    expect(cleanRetailTitle("Mad Max: Fury Road [Blu-ray]")).toEqual({
      title: "Mad Max: Fury Road",
      format: "bluray",
      discs: null,
      editionName: null,
    });
  });

  it("takes the highest format", () => {
    expect(cleanRetailTitle("Dune (4K Ultra HD) (+ Blu-ray)")).toMatchObject({
      title: "Dune",
      format: "uhd",
    });
    expect(cleanRetailTitle("Alien - Director's Cut [Blu-ray] [DVD]")).toMatchObject({
      title: "Alien",
      format: "bluray",
      editionName: "Director's Cut",
    });
    expect(cleanRetailTitle("DVD Matrix Reloaded")).toMatchObject({
      title: "Matrix Reloaded",
      format: "dvd",
    });
  });

  it("finds edition names outside brackets", () => {
    expect(
      cleanRetailTitle("Der Herr der Ringe - Die Gefährten Extended Edition 4K UHD Blu-ray"),
    ).toEqual({
      title: "Der Herr der Ringe - Die Gefährten",
      format: "uhd",
      discs: null,
      editionName: "Extended Edition",
    });
    expect(cleanRetailTitle("Das Boot - Steelbook (Blu-ray)")).toMatchObject({
      title: "Das Boot",
      editionName: "Steelbook",
    });
  });

  it("drops the year and counts discs written as words or with a number", () => {
    expect(cleanRetailTitle("Alien (1979) [DVD]")).toMatchObject({ title: "Alien", format: "dvd" });
    expect(cleanRetailTitle("Titanic Doppel-DVD")).toMatchObject({ title: "Titanic", discs: 2 });
    expect(cleanRetailTitle("Heat 2 Discs Blu-ray")).toMatchObject({ title: "Heat", discs: 2 });
  });

  it("keeps a bracket that says nothing about the release", () => {
    expect(cleanRetailTitle("Die Band - Dritte Welle (Audio CD)").title).toBe(
      "Die Band - Dritte Welle (Audio CD)",
    );
  });

  it("keeps a title with no format as it is", () => {
    expect(cleanRetailTitle("Abbey Road")).toEqual({
      title: "Abbey Road",
      format: null,
      discs: null,
      editionName: null,
    });
  });
});

describe("films and other products", () => {
  it("knows a film on disc by its title or category", () => {
    expect(looksLikeFilm("Stan & Ollie [Blu-ray]")).toBe(true);
    expect(looksLikeFilm("Stan & Ollie", "Media > DVDs & Movies")).toBe(true);
    expect(looksLikeFilm("The Beatles - Abbey Road", "Media > Music")).toBe(false);
  });

  it("matches titles regardless of punctuation and case", () => {
    expect(matchKey("Stan & Ollie")).toBe(matchKey("Stan and Ollie"));
    expect(matchKey("Mad Max: Fury Road")).toBe(matchKey("mad max - fury road"));
    expect(matchKey("Amélie")).toBe("amelie");
  });
});
