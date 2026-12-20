/**
 * The demo data set (docs/development.md#demo-instance). Pure and deterministic: the same `today`
 * gives the same data, and every date is relative to it, so a fresh seed always looks current.
 * `seed.ts` loads it through the API.
 *
 * An app adds its domain data per workspace here (and loads it in `seed.ts`) instead of clicking
 * data together for screenshots or reviews.
 */
import type { CopyInput, EditionInput } from "@hampster/core";

/** An edition with its copies; `cover` gets a generated placeholder cover in that colour. */
export interface DemoMedia {
  edition: EditionInput;
  copies: CopyInput[];
  cover?: string;
}

/** An entry of the queue "Zu klären", one per case (HAM-3). */
export interface DemoQueueEntry {
  code: string;
  status: "no_data" | "exists" | "unreachable";
  /** For `exists`: the edition (by barcode) the code already belongs to. */
  existing?: string;
  condition?: "good";
  detail?: string;
  minutesAgo: number;
}

/** A wish: an edition without copies (HAM-6). `wantedBy` is the name of a person of the data set. */
export interface DemoWish {
  edition: EditionInput;
  priority: "high" | "normal" | "low";
  note?: string;
  wantedBy?: "owner" | "partner";
  cover?: string;
}

export interface DemoWorkspace {
  name: string;
  /** Entries of the capture queue, written as a finished background job would leave them. */
  queue?: DemoQueueEntry[];
  /** In the order they are added (the last one is the most recently added). */
  media: DemoMedia[];
  /** The wishlist. */
  wishes?: DemoWish[];
}

export interface DemoPerson {
  name: string;
  email: string;
  password: string;
}

export interface DemoDataset {
  /** Owner of the instance and of both workspaces. */
  owner: DemoPerson;
  /** Joins the main workspace as an editor (not in single-person mode). */
  partner: DemoPerson;
  /** An open invitation to the main workspace (not in single-person mode). */
  invitation: { email: string; role: "viewer" };
  /** In single-person mode: the owner's only workspace. */
  main: DemoWorkspace;
  /** Not in single-person mode. */
  second: DemoWorkspace;
}

export const DEMO_LOGIN = { email: "demo@example.com", password: "demo-demo-demo" } as const;

// --- Dates ("YYYY-MM-DD", UTC calendar arithmetic) ------------------------------------------

const parse = (date: string) => new Date(`${date}T00:00:00Z`);
const format = (date: Date) => date.toISOString().slice(0, 10);

export function addDays(date: string, days: number): string {
  const d = parse(date);
  d.setUTCDate(d.getUTCDate() + days);
  return format(d);
}

/** A valid EAN-13 from its first twelve digits (made up for the demo, not real products). */
function ean(twelve: string): string {
  let sum = 0;
  for (let i = 0; i < 12; i++) sum += Number(twelve[i]) * (i % 2 === 0 ? 1 : 3);
  return twelve + String((10 - (sum % 10)) % 10);
}

const author = (name: string) => ({ name, role: "author" as const });
const translator = (name: string) => ({ name, role: "translator" as const });
const director = (name: string) => ({ name, role: "director" as const });
const artist = (name: string) => ({ name, role: "artist" as const });

/** The household's shelf: books, films, records and a few other things. */
function shelf(today: string): DemoMedia[] {
  const bought = (daysAgo: number) => addDays(today, -daysAgo);
  return [
    {
      edition: {
        type: "book",
        title: "Die Farben der Magie",
        creators: [author("Terry Pratchett"), translator("Andreas Brandhorst")],
        year: 2004,
        format: "paperback",
        publisher: "Piper",
        language: "de",
        barcode: ean("978349228501"),
        details: { pages: 288 },
      },
      copies: [{ condition: "good", acquiredOn: bought(900), purchasePrice: 999 }],
      cover: "#2b8a3e",
    },
    {
      edition: {
        type: "book",
        title: "Gevatter Tod",
        creators: [author("Terry Pratchett"), translator("Andreas Brandhorst")],
        year: 2005,
        format: "paperback",
        publisher: "Piper",
        language: "de",
        barcode: ean("978349228502"),
        details: { pages: 320 },
      },
      copies: [{ condition: "very_good" }],
      cover: "#5f3dc4",
    },
    {
      edition: {
        type: "book",
        title: "Wachen! Wachen!",
        creators: [author("Terry Pratchett"), translator("Andreas Brandhorst")],
        year: 2005,
        format: "paperback",
        publisher: "Piper",
        language: "de",
        barcode: ean("978349228503"),
        details: { pages: 416 },
      },
      copies: [{ condition: "acceptable", note: "Rücken gebrochen, liest sich aber gut." }],
    },
    {
      edition: {
        type: "book",
        title: "Small Gods",
        creators: [author("Terry Pratchett")],
        year: 1993,
        format: "paperback",
        publisher: "Corgi",
        language: "en",
        barcode: ean("978055213890"),
        details: { pages: 400 },
      },
      copies: [{ condition: "good", acquiredOn: bought(2100), purchasePrice: 350 }],
      cover: "#e8590c",
    },
    {
      edition: {
        type: "book",
        title: "Der Hobbit",
        subtitle: "oder Hin und zurück",
        creators: [author("J. R. R. Tolkien"), translator("Wolfgang Krege")],
        year: 2013,
        format: "hardcover",
        publisher: "Klett-Cotta",
        language: "de",
        barcode: ean("978360896001"),
        details: { pages: 384 },
      },
      copies: [
        { condition: "like_new", acquiredOn: bought(400), purchasePrice: 2500 },
        { condition: "poor", note: "Aus der Kindheit, voller Eselsohren." },
      ],
      cover: "#a61e4d",
    },
    {
      edition: {
        type: "book",
        title: "Die Verwandlung",
        creators: [author("Franz Kafka")],
        year: 2001,
        format: "softcover",
        publisher: "Reclam",
        language: "de",
        barcode: ean("978315009900"),
        details: { pages: 80 },
      },
      copies: [{ condition: "good" }],
      cover: "#fab005",
    },
    {
      edition: {
        type: "book",
        title: "The Left Hand of Darkness",
        creators: [author("Ursula K. Le Guin")],
        year: 2018,
        format: "paperback",
        publisher: "Gollancz",
        language: "en",
        barcode: ean("978147322321"),
        details: { pages: 304 },
      },
      copies: [{ condition: "very_good", acquiredOn: bought(120), purchasePrice: 1199 }],
      cover: "#1864ab",
    },
    {
      edition: {
        type: "book",
        title: "Momo",
        creators: [author("Michael Ende")],
        year: 1973,
        format: "hardcover",
        publisher: "Thienemann",
        language: "de",
        barcode: ean("978352214280"),
        details: { pages: 304 },
      },
      copies: [{ condition: "acceptable", note: "Mit Widmung von Oma." }],
    },
    {
      edition: {
        type: "film",
        title: "Mad Max",
        creators: [director("George Miller")],
        year: 1979,
        format: "bluray",
        publisher: "Warner",
        language: "en",
        barcode: ean("505132700001"),
        details: { ageRating: "16", runningTime: 93, discs: 1 },
      },
      copies: [{ condition: "good" }],
      cover: "#495057",
    },
    {
      edition: {
        type: "film",
        title: "Mad Max II",
        subtitle: "Der Vollstrecker",
        creators: [director("George Miller")],
        year: 1981,
        format: "dvd",
        publisher: "Warner",
        language: "de",
        barcode: ean("505132700002"),
        details: { ageRating: "18", runningTime: 91, discs: 1 },
      },
      copies: [{ condition: "very_good", acquiredOn: bought(700), purchasePrice: 599 }],
    },
    {
      edition: {
        type: "film",
        title: "Mad Max: Fury Road",
        creators: [director("George Miller")],
        year: 2015,
        format: "uhd",
        publisher: "Warner",
        language: "en",
        barcode: ean("505132700003"),
        details: { editionName: "Steelbook", ageRating: "16", runningTime: 120, discs: 2 },
      },
      copies: [{ condition: "new", acquiredOn: bought(30), purchasePrice: 2999 }],
      cover: "#d9480f",
    },
    {
      edition: {
        type: "film",
        title: "Das Boot",
        creators: [director("Wolfgang Petersen")],
        year: 1981,
        format: "bluray",
        publisher: "Sony Pictures",
        language: "de",
        barcode: ean("403020100004"),
        details: { editionName: "Director's Cut", ageRating: "12", runningTime: 208, discs: 1 },
      },
      copies: [{ condition: "good" }],
      cover: "#0b7285",
    },
    {
      edition: {
        type: "film",
        title: "Chihiros Reise ins Zauberland",
        creators: [director("Hayao Miyazaki")],
        year: 2001,
        format: "bluray",
        publisher: "Universum",
        language: "ja",
        barcode: ean("404256400005"),
        details: { ageRating: "0", runningTime: 125, discs: 1 },
      },
      copies: [{ condition: "like_new", acquiredOn: bought(250), purchasePrice: 1499 }],
      cover: "#c2255c",
    },
    {
      edition: {
        type: "film",
        title: "Lola rennt",
        creators: [director("Tom Tykwer")],
        year: 1998,
        format: "dvd",
        publisher: "X Verleih",
        language: "de",
        details: { ageRating: "12", runningTime: 81 },
      },
      copies: [{ condition: "acceptable" }],
    },
    {
      edition: {
        type: "music",
        title: "The Dark Side of the Moon",
        creators: [artist("Pink Floyd")],
        year: 1973,
        format: "lp",
        publisher: "Harvest",
        barcode: ean("009463000001"),
        details: { catalogueNumber: "SHVL 804", country: "UK", discs: 1 },
      },
      copies: [{ condition: "very_good", acquiredOn: bought(1500), purchasePrice: 4500 }],
      cover: "#212529",
    },
    {
      edition: {
        type: "music",
        title: "Wish You Were Here",
        creators: [artist("Pink Floyd")],
        year: 1975,
        format: "lp",
        publisher: "Harvest",
        details: { catalogueNumber: "SHVL 814", country: "UK", discs: 1 },
      },
      copies: [{ condition: "good", note: "Flohmarkt, Hülle leicht angestoßen." }],
      cover: "#868e96",
    },
    {
      edition: {
        type: "music",
        title: "Kind of Blue",
        creators: [artist("Miles Davis")],
        year: 1959,
        format: "lp",
        publisher: "Columbia",
        details: { catalogueNumber: "CL 1355", country: "US", discs: 1 },
      },
      copies: [{ condition: "good", acquiredOn: bought(3000), purchasePrice: 2200 }],
      cover: "#1c7ed6",
    },
    {
      edition: {
        type: "music",
        title: "Autobahn",
        creators: [artist("Kraftwerk")],
        year: 1974,
        format: "lp",
        publisher: "Philips",
        details: { catalogueNumber: "6305 231", country: "Deutschland", discs: 1 },
      },
      copies: [{ condition: "very_good" }],
      cover: "#f08c00",
    },
    {
      edition: {
        type: "music",
        title: "Random Access Memories",
        creators: [artist("Daft Punk")],
        year: 2013,
        format: "lp",
        publisher: "Columbia",
        barcode: ean("088883716001"),
        details: { discs: 2, specialFeatures: "Gatefold" },
      },
      copies: [{ condition: "like_new", acquiredOn: bought(800), purchasePrice: 3499 }],
      cover: "#343a40",
    },
    {
      edition: {
        type: "music",
        title: "Mensch",
        creators: [artist("Herbert Grönemeyer")],
        year: 2002,
        format: "cd",
        publisher: "Grönland",
        barcode: ean("072435408001"),
      },
      copies: [{ condition: "good" }],
    },
    {
      edition: {
        type: "music",
        title: "Nevermind",
        creators: [artist("Nirvana")],
        year: 1991,
        format: "cassette",
        publisher: "DGC",
      },
      copies: [{ condition: "acceptable", note: "Läuft noch." }],
      cover: "#1971c2",
    },
    {
      edition: {
        type: "music",
        title: "The Hampsterdance Song",
        creators: [artist("Hampton the Hampster")],
        year: 2000,
        format: "single",
        publisher: "Koch Records",
        details: { discs: 1 },
      },
      copies: [{ condition: "very_good", acquiredOn: bought(10), purchasePrice: 300 }],
      cover: "#e64980",
    },
    {
      edition: {
        type: "other",
        title: "Die Siedler von Catan",
        subtitle: "Brettspiel",
        creators: [{ name: "Klaus Teuber", role: "other" }],
        year: 1995,
        publisher: "Kosmos",
        language: "de",
      },
      copies: [{ condition: "good", note: "Eine Straße fehlt." }],
      cover: "#e67700",
    },
    {
      edition: {
        type: "other",
        title: "Carcassonne",
        subtitle: "Brettspiel",
        creators: [{ name: "Klaus-Jürgen Wrede", role: "other" }],
        year: 2000,
        publisher: "Hans im Glück",
        language: "de",
        barcode: ean("401017809001"),
      },
      copies: [{ condition: "very_good", acquiredOn: bought(60), purchasePrice: 2999 }],
    },
    {
      edition: {
        type: "other",
        title: "Weltkarte",
        subtitle: "Puzzle, 1000 Teile",
        year: 2019,
        publisher: "Ravensburger",
      },
      copies: [{ condition: "like_new" }],
    },
  ];
}

/** The whole data set for `today`. */
export function demoDataset({ today }: { today: string }): DemoDataset {
  return {
    owner: { name: "Alex", ...DEMO_LOGIN },
    partner: { name: "Sam", email: "sam@example.com", password: DEMO_LOGIN.password },
    invitation: { email: "oma.ilse@example.com", role: "viewer" },
    main: {
      name: "Zuhause",
      media: shelf(today),
      wishes: [
        {
          edition: {
            type: "book",
            title: "Wachen! Wachen!",
            creators: [author("Terry Pratchett"), translator("Andreas Brandhorst")],
            year: 2005,
            format: "paperback",
            publisher: "Piper",
            language: "de",
            barcode: ean("978349228601"),
            details: { pages: 400 },
          },
          priority: "high",
          note: "Gern gebraucht, Hauptsache gut lesbar.",
          wantedBy: "partner",
          cover: "#1c7ed6",
        },
        {
          edition: {
            type: "music",
            title: "Kind of Blue",
            creators: [artist("Miles Davis")],
            year: 1959,
            format: "lp",
            publisher: "Columbia",
            barcode: ean("886971420217"),
          },
          priority: "normal",
          note: "Am liebsten die alte Pressung.",
          wantedBy: "owner",
          cover: "#364fc7",
        },
        {
          edition: { type: "other", title: "Carcassonne", publisher: "Hans im Glück", year: 2000 },
          priority: "low",
        },
      ],
      queue: [
        { code: ean("978349228999"), status: "no_data", condition: "good", minutesAgo: 45 },
        {
          code: ean("978349228501"),
          status: "exists",
          existing: ean("978349228501"),
          minutesAgo: 30,
        },
        {
          code: ean("978349229001"),
          status: "unreachable",
          detail:
            "dnb: Timeout; open-library: 503 Service Unavailable; google-books: 429 Too Many Requests",
          minutesAgo: 15,
        },
      ],
    },
    second: {
      name: "Ferienhaus",
      media: [
        {
          edition: {
            type: "book",
            title: "Der Schwarm",
            creators: [author("Frank Schätzing")],
            year: 2005,
            format: "paperback",
            publisher: "Fischer",
            language: "de",
          },
          copies: [{ condition: "poor", note: "Sandig." }],
        },
        {
          edition: { type: "other", title: "Mensch ärgere Dich nicht", subtitle: "Brettspiel" },
          copies: [{}],
        },
      ],
    },
  };
}
