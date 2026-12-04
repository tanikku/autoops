import { describe, expect, it } from "vitest";
import { buildWebsiteChangeContext, TRUNCATION_MARKER } from "@/lib/watcher/change-context";
import { readStoredEvidence, verifyEvidence } from "@/lib/watcher/evidence";
import { buildWebsiteTargetRequest } from "@/lib/watcher/website-request";

/**
 * Which quotes really are in the page text the model was shown.
 *
 * What is fixed here is existence only — the string is there, on the side it
 * claims. Nothing here says the quote supports the decision.
 */

const context = {
  previousExcerpt: "Blue Mug\n販売価格：10,000円\nSize M: sold out",
  currentExcerpt: "Blue Mug\n販売価格：8,000円\nSize M: in stock",
};

describe("verifyEvidence", () => {
  it("keeps a quote that is in PREVIOUS, on the previous side", () => {
    expect(verifyEvidence([{ side: "previous", quote: "販売価格：10,000円" }], context)).toEqual([
      { side: "previous", quote: "販売価格：10,000円" },
    ]);
  });

  it("keeps a quote that is in CURRENT, on the current side", () => {
    expect(verifyEvidence([{ side: "current", quote: "Size M: in stock" }], context)).toEqual([
      { side: "current", quote: "Size M: in stock" },
    ]);
  });

  it("drops a quote on the wrong side", () => {
    expect(verifyEvidence([{ side: "previous", quote: "販売価格：8,000円" }], context)).toEqual([]);
    expect(verifyEvidence([{ side: "current", quote: "Size M: sold out" }], context)).toEqual([]);
  });

  it("drops a quote that is not in the page", () => {
    expect(verifyEvidence([{ side: "current", quote: "販売価格：7,000円" }], context)).toEqual([]);
  });

  it("matches across differences in whitespace, and keeps the page's own text", () => {
    expect(
      verifyEvidence([{ side: "current", quote: "Blue Mug  販売価格：8,000円" }], context),
    ).toEqual([{ side: "current", quote: "Blue Mug\n販売価格：8,000円" }]);
  });

  it.each([
    ["a paraphrase", "The price is 8,000 yen"],
    ["a translation", "Price: 8,000 yen"],
    ["a different case", "size m: in stock"],
    ["a summary", "8,000円"],
  ])("drops %s", (_name, quote) => {
    const kept = verifyEvidence([{ side: "current", quote }], context);
    // "8,000円" is in the page, so it is kept — existence is all that is checked.
    expect(kept).toEqual(quote === "8,000円" ? [{ side: "current", quote: "8,000円" }] : []);
  });

  it("drops an empty quote", () => {
    expect(verifyEvidence([{ side: "current", quote: "   " }], context)).toEqual([]);
  });

  it("keeps the same text quoted twice only once", () => {
    expect(
      verifyEvidence(
        [
          { side: "current", quote: "Size M: in stock" },
          { side: "current", quote: "Size M:  in stock" },
          { side: "previous", quote: "Blue Mug" },
          { side: "current", quote: "Blue Mug" },
        ],
        context,
      ),
    ).toEqual([
      { side: "current", quote: "Size M: in stock" },
      { side: "previous", quote: "Blue Mug" },
      { side: "current", quote: "Blue Mug" },
    ]);
  });

  it("keeps the ones that are there and drops the rest, one by one", () => {
    expect(
      verifyEvidence(
        [
          { side: "previous", quote: "販売価格：10,000円" },
          { side: "current", quote: "invented" },
          { side: "current", quote: "販売価格：8,000円" },
        ],
        context,
      ),
    ).toEqual([
      { side: "previous", quote: "販売価格：10,000円" },
      { side: "current", quote: "販売価格：8,000円" },
    ]);
  });

  describe("a shortened excerpt", () => {
    // Words that never repeat, so a quote across the join can only come from the join.
    const words = (tag: string) => Array.from({ length: 6_000 }, (_, i) => `${tag}${i}`).join(" ");
    const long = `${"a".repeat(30_000)} PRICE 10,000 ${words("p")}`;
    const now = `${"a".repeat(30_000)} PRICE 8,000 ${words("c")}`;
    const cut = buildWebsiteChangeContext(long, now);

    it("is really shortened, with the marker in it", () => {
      expect(cut.truncated).toBe(true);
      expect(cut.currentExcerpt).toContain(TRUNCATION_MARKER);
    });

    it("never accepts the marker as page text", () => {
      expect(verifyEvidence([{ side: "current", quote: TRUNCATION_MARKER }], cut)).toEqual([]);
    });

    it("never accepts a quote across the join, which the page never contained", () => {
      const [head, tail] = cut.currentExcerpt.split(TRUNCATION_MARKER);
      const across = `${head.slice(-12)}${tail.slice(0, 12)}`;
      const withMarker = `${head.slice(-12)}${TRUNCATION_MARKER}${tail.slice(0, 12)}`;

      expect(verifyEvidence([{ side: "current", quote: across }], cut)).toEqual([]);
      expect(verifyEvidence([{ side: "current", quote: withMarker }], cut)).toEqual([]);
      // Each side of the join, on its own, is page text.
      expect(verifyEvidence([{ side: "current", quote: head.slice(-12) }], cut)).toHaveLength(1);
      expect(verifyEvidence([{ side: "current", quote: tail.slice(0, 12) }], cut)).toHaveLength(1);
    });
  });

  it("never finds the request's own headings or instructions", () => {
    const request = buildWebsiteTargetRequest("Report the price.", "the price drops", { ...context, truncated: false });
    expect(request.user).toContain("CURRENT:");
    expect(request.system).toContain("TARGET CONDITION:");

    for (const quote of ["CURRENT:", "PREVIOUS:", "WEBSITE CHANGE DATA", "TARGET CONDITION:", "the price drops"]) {
      expect(verifyEvidence([{ side: "current", quote }], context), quote).toEqual([]);
    }
  });
});

describe("readStoredEvidence", () => {
  it("tells a run without quotes from one whose quotes were all dropped", () => {
    expect(readStoredEvidence(null)).toBeNull();
    expect(readStoredEvidence(undefined)).toBeNull();
    expect(readStoredEvidence([])).toEqual([]);
  });

  it("reads stored quotes", () => {
    expect(readStoredEvidence([{ side: "previous", quote: "10,000円" }])).toEqual([
      { side: "previous", quote: "10,000円" },
    ]);
  });

  it.each([
    ["an object", { side: "current", quote: "x" }],
    ["a string", "x"],
    ["four quotes", Array(4).fill({ side: "current", quote: "x" })],
    ["an unknown side", [{ side: "after", quote: "x" }]],
    ["an empty quote", [{ side: "current", quote: " " }]],
    ["a quote that is not text", [{ side: "current", quote: 1 }]],
    ["a quote too long", [{ side: "current", quote: "x".repeat(151) }]],
    ["an extra key", [{ side: "current", quote: "x", verified: true }]],
    ["a null item", [null]],
  ])("never reads %s as checked quotes", (_name, value) => {
    expect(readStoredEvidence(value)).toBe("invalid");
  });
});
