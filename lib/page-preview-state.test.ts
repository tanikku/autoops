import { describe, expect, it } from "vitest";
import {
  initialPreviewView,
  isCurrentAnswer,
  previewRequestKey,
  viewAfterEdit,
  viewForAnswer,
} from "@/lib/page-preview-state";
import type { PagePreview } from "@/lib/watcher/preview";

const preview = (overrides: Partial<PagePreview> = {}): PagePreview => ({
  excerpt: "text",
  truncated: false,
  empty: false,
  terms: [],
  ...overrides,
});

describe("viewForAnswer", () => {
  it("C: fetched, with no words to look for", () => {
    expect(viewForAnswer({ status: "fetched", preview: preview() }).kind).toBe("fetched");
  });

  it("C: fetched, every word found", () => {
    const answer = preview({ terms: [{ term: "mug", found: true }] });
    expect(viewForAnswer({ status: "fetched", preview: answer }).kind).toBe("fetched");
  });

  it("D: fetched, a word not found", () => {
    const answer = preview({
      terms: [
        { term: "mug", found: true },
        { term: "blue", found: false },
      ],
    });
    expect(viewForAnswer({ status: "fetched", preview: answer }).kind).toBe("missing");
  });

  it("D: fetched, but no readable text", () => {
    const answer = preview({ excerpt: "", empty: true });
    expect(viewForAnswer({ status: "fetched", preview: answer }).kind).toBe("missing");
  });

  it("E and F keep the server's message", () => {
    expect(viewForAnswer({ status: "failed", message: "no" })).toEqual({
      kind: "failed",
      message: "no",
    });
    expect(viewForAnswer({ status: "limited", message: "wait" })).toEqual({
      kind: "limited",
      message: "wait",
    });
  });
});

describe("viewAfterEdit", () => {
  it("leaves an unchecked panel as it is", () => {
    expect(viewAfterEdit(initialPreviewView)).toEqual(initialPreviewView);
  });

  it.each([
    { kind: "checking" } as const,
    { kind: "fetched", preview: preview() } as const,
    { kind: "missing", preview: preview({ empty: true }) } as const,
    { kind: "failed", message: "x" } as const,
    { kind: "limited", message: "x" } as const,
  ])("drops a $kind result as out of date", (view) => {
    expect(viewAfterEdit(view)).toEqual({ kind: "idle", stale: true });
  });
});

describe("isCurrentAnswer", () => {
  const key = previewRequestKey("https://a.example/", ["mug"]);

  it("shows the newest answer while the form still says the same", () => {
    expect(isCurrentAnswer({ id: 3, key }, 3, key)).toBe(true);
  });

  it("drops an answer to an earlier request", () => {
    expect(isCurrentAnswer({ id: 2, key }, 3, key)).toBe(false);
  });

  it("drops an answer about an address that has since been edited", () => {
    const now = previewRequestKey("https://b.example/", ["mug"]);
    expect(isCurrentAnswer({ id: 3, key }, 3, now)).toBe(false);
  });

  it("drops an answer about a word that has since been edited", () => {
    const now = previewRequestKey("https://a.example/", ["cup"]);
    expect(isCurrentAnswer({ id: 3, key }, 3, now)).toBe(false);
  });

  it("ignores surrounding spaces, which the server ignores too", () => {
    expect(previewRequestKey(" https://a.example/ ", [" mug "])).toBe(key);
  });
});
