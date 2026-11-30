import { describe, expect, it } from "vitest";
import type { WatcherErrorKind } from "@/lib/watcher/errors";
import {
  buildPagePreview,
  MAX_PREVIEW_TERM_CHARS,
  MAX_PREVIEW_TERM_ENTRIES,
  MAX_PREVIEW_TERMS,
  PREVIEW_CONTEXT_CHARS,
  PREVIEW_EXCERPT_CHARS,
  previewFailureReason,
  readPreviewTerms,
} from "@/lib/watcher/preview";

describe("buildPagePreview", () => {
  it("shows the beginning of the text, and says when there is more", () => {
    const text = "a".repeat(PREVIEW_EXCERPT_CHARS + 1);
    const preview = buildPagePreview(text, []);

    expect(preview.excerpt).toHaveLength(PREVIEW_EXCERPT_CHARS);
    expect(preview.truncated).toBe(true);
    expect(preview.empty).toBe(false);
  });

  it("does not claim truncation for text that fits", () => {
    expect(buildPagePreview("short page", [])).toEqual({
      excerpt: "short page",
      truncated: false,
      empty: false,
      terms: [],
    });
  });

  it("calls a page with no text empty", () => {
    expect(buildPagePreview("", ["mug"])).toEqual({
      excerpt: "",
      truncated: false,
      empty: true,
      terms: [{ term: "mug", found: false }],
    });
  });

  it("finds words regardless of case, and shows the page's own spelling around them", () => {
    const before = "x".repeat(PREVIEW_CONTEXT_CHARS + 10);
    const preview = buildPagePreview(`${before}Blue MUG now in stock`, ["blue mug"]);

    expect(preview.terms).toEqual([
      {
        term: "blue mug",
        found: true,
        context: {
          before: "x".repeat(PREVIEW_CONTEXT_CHARS),
          match: "Blue MUG",
          after: " now in stock",
        },
      },
    ]);
  });

  it("does not smooth over width or spacing", () => {
    // Full-width letters are a different spelling, not the same word.
    expect(buildPagePreview("ＢＬＵＥ", ["blue"]).terms[0].found).toBe(false);
  });

  it("keeps markup-looking text as text", () => {
    const preview = buildPagePreview("<script>alert(1)</script>", ["<script>"]);

    expect(preview.excerpt).toBe("<script>alert(1)</script>");
    expect(preview.terms[0].context?.match).toBe("<script>");
  });
});

describe("readPreviewTerms", () => {
  it("trims, drops empty, duplicate, over-long and non-string values", () => {
    expect(
      readPreviewTerms([
        "  mug ",
        "",
        "mug",
        "x".repeat(MAX_PREVIEW_TERM_CHARS + 1),
        42,
        null,
        "blue",
      ]),
    ).toEqual(["mug", "blue"]);
  });

  it("reads only the first few entries, however many arrive", () => {
    const raw = [...Array(MAX_PREVIEW_TERM_ENTRIES).fill(""), "late"];

    expect(readPreviewTerms(raw)).toEqual([]);
  });

  it("looks for at most a few words", () => {
    expect(readPreviewTerms(["a", "b", "c", "d", "e"])).toHaveLength(MAX_PREVIEW_TERMS);
  });
});

describe("previewFailureReason", () => {
  const cases: [Exclude<WatcherErrorKind, "throttled">, string][] = [
    ["invalid-url", "invalid-url"],
    ["unsupported-scheme", "invalid-url"],
    ["unsupported-port", "invalid-url"],
    ["blocked-address", "blocked-address"],
    ["dns-failure", "unreachable"],
    ["connect-failure", "unreachable"],
    ["timeout", "timeout"],
    ["http-error", "http-error"],
    ["redirect-limit", "redirect"],
    ["insecure-redirect", "redirect"],
    ["response-too-large", "too-large"],
    ["unsupported-content-type", "unsupported-content"],
    ["unsupported-charset", "unreadable"],
    ["invalid-encoding", "unreadable"],
    ["encoding-conflict", "unreadable"],
    ["normalization-failed", "unreadable"],
  ];

  it.each(cases)("explains %s as %s", (kind, reason) => {
    expect(previewFailureReason(kind)).toBe(reason);
  });
});
