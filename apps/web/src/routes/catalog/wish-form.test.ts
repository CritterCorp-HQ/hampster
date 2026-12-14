import { describe, expect, it } from "vitest";
import { parseWishSearch } from "./catalog-api.ts";
import { emptyWish, wishFromDraft } from "./wish-form.tsx";

describe("wish form", () => {
  it("starts with normal priority and nobody", () => {
    expect(wishFromDraft(emptyWish())).toEqual({ priority: "normal", wantedBy: null, note: "" });
  });
});

describe("parseWishSearch", () => {
  it("keeps the media list's filters and adds priority and person", () => {
    expect(parseWishSearch({ q: "mort", priority: "high", wantedBy: "u1", page: "2" })).toEqual({
      q: "mort",
      priority: "high",
      wantedBy: "u1",
      page: 2,
    });
  });

  it("drops what it does not know", () => {
    expect(parseWishSearch({ priority: "urgent", wantedBy: "" })).toEqual({});
  });
});
