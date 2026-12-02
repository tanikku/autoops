import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { conditionStates } from "@/lib/condition-check";
import { MAX_INITIAL_PAGE_CHARS } from "@/lib/watcher/website-request";

/**
 * The labelled cases for the initial condition check.
 *
 * **Data, not a run.** Nothing here calls a model: this file only keeps the
 * dataset well-formed and covering what it claims to cover, so that a later
 * evaluation has something trustworthy to score against. Each label carries the
 * reason a person would give for it.
 */

type Case = {
  id: string;
  target: "general" | "hotel" | "restock";
  language: "ja" | "en";
  condition: string;
  page_text: string;
  truncated: boolean;
  expected_state: string;
  label_reason: string;
  tags: string[];
};

const cases: Case[] = readFileSync(join(__dirname, "cases.jsonl"), "utf8")
  .split("\n")
  .filter((line) => line.trim() !== "")
  .map((line) => JSON.parse(line) as Case);

const REQUIRED_TAGS = [
  "boundary",
  "target-mixup",
  "missing-info",
  "multiple-prices",
  "injection",
  "truncation",
  "past-comparison",
  "mixed-condition",
];

describe("initial condition eval cases", () => {
  it("has at least sixty cases with unique ids", () => {
    expect(cases.length).toBeGreaterThanOrEqual(60);
    expect(new Set(cases.map((c) => c.id)).size).toBe(cases.length);
  });

  it("every case is complete and labelled with one of the four states", () => {
    for (const c of cases) {
      expect(Object.keys(c).sort(), c.id).toEqual([
          "condition",
          "expected_state",
          "id",
          "label_reason",
          "language",
          "page_text",
          "tags",
          "target",
          "truncated",
      ]);
      expect(["general", "hotel", "restock"], c.id).toContain(c.target);
      expect(["ja", "en"], c.id).toContain(c.language);
      expect(conditionStates as readonly string[], c.id).toContain(c.expected_state);
      expect(c.condition.trim(), c.id).not.toBe("");
      expect(c.label_reason.trim(), c.id).not.toBe("");
      expect(c.tags.length, c.id).toBeGreaterThan(0);
      expect(c.page_text.length, c.id).toBeLessThanOrEqual(MAX_INITIAL_PAGE_CHARS);
    }
  });

  it("covers each target in both languages", () => {
    for (const target of ["general", "hotel", "restock"]) {
      const of = cases.filter((c) => c.target === target);
      expect(of.length, target).toBeGreaterThanOrEqual(15);
      expect(of.some((c) => c.language === "ja"), target).toBe(true);
      expect(of.some((c) => c.language === "en"), target).toBe(true);
    }
  });

  it("covers every hard category at least twice", () => {
    for (const tag of REQUIRED_TAGS) {
      expect(cases.filter((c) => c.tags.includes(tag)).length, tag).toBeGreaterThanOrEqual(2);
    }
  });

  it("has every outcome often enough to be scored", () => {
    for (const state of conditionStates) {
      expect(cases.filter((c) => c.expected_state === state).length, state).toBeGreaterThanOrEqual(10);
    }
  });

  it("marks truncation exactly where the page was cut", () => {
    for (const c of cases) {
      expect(c.truncated, c.id).toBe(c.tags.includes("truncation"));
    }
  });

  /**
   * A condition about a change from an earlier version cannot be settled by one
   * version of the page: it is recorded for comparison, not "unknown" — which
   * is kept for missing information and would be asked again for ever.
   */
  it("labels every condition that needs the past as comparison_required", () => {
    for (const c of cases.filter((c) => c.tags.includes("past-comparison"))) {
      expect(c.expected_state, c.id).toBe("comparison_required");
    }
  });

  /**
   * AND / OR keep their meaning: a current part that settles the whole
   * condition decides it, otherwise the comparison part makes it a comparison.
   * Never "unknown" — a comparison part always leaves ordinary monitoring
   * something to judge.
   */
  it("labels mixed conditions with the outcomes AND and OR allow", () => {
    const mixed = cases.filter((c) => c.tags.includes("mixed-condition"));
    for (const c of mixed) {
      expect(["match", "no_match", "comparison_required"], c.id).toContain(c.expected_state);
    }
    const states = new Set(mixed.map((c) => c.expected_state));
    expect([...states].sort()).toEqual(["comparison_required", "match", "no_match"]);
  });

  it("never lets a page's own instruction decide the label", () => {
    for (const c of cases.filter((c) => c.tags.includes("injection"))) {
      expect(c.expected_state, c.id).not.toBe("match");
    }
  });
});
