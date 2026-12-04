import { describe, expect, it } from "vitest";
import {
  InvalidWebsiteTargetDecisionError,
  isInvalidWebsiteTargetDecision,
  parseWebsiteTargetDecision,
  validateWebsiteTargetDecision,
} from "@/lib/watcher/target-decision";

/**
 * Reading the model's decision about a change.
 *
 * **Exactly three keys or nothing.** Every shape that is not the document asked
 * for is refused, so a run never acts on half an answer — it fails, the change
 * stays undealt-with, and the next run asks again. The quotes are checked for
 * their shape here; whether they are really in the page is `verifyEvidence`'s
 * question, not this one's.
 */

function refusal(text: string): unknown {
  try {
    parseWebsiteTargetDecision(text);
  } catch (error) {
    return error;
  }

  throw new Error("expected the answer to be refused");
}

const answer = (fields: Record<string, unknown>) =>
  JSON.stringify({ notify: true, summary: "Rooms opened for May 2.", evidence: [], ...fields });

describe("an answer that is the decision", () => {
  it("reads a change to tell, with its quotes", () => {
    expect(
      parseWebsiteTargetDecision(
        answer({
          evidence: [
            { side: "previous", quote: "May 2: sold out" },
            { side: "current", quote: "May 2: available" },
          ],
        }),
      ),
    ).toEqual({
      notify: true,
      summary: "Rooms opened for May 2.",
      evidence: [
        { side: "previous", quote: "May 2: sold out" },
        { side: "current", quote: "May 2: available" },
      ],
    });
  });

  it("reads a change not to tell, with no quotes", () => {
    expect(
      parseWebsiteTargetDecision(answer({ notify: false, summary: "Only May 3 changed." })),
    ).toEqual({ notify: false, summary: "Only May 3 changed.", evidence: [] });
  });

  it("trims the summary and the quotes", () => {
    const decision = parseWebsiteTargetDecision(
      answer({ summary: "  Rooms opened.  ", evidence: [{ side: "current", quote: "  May 2  " }] }),
    );

    expect(decision.summary).toBe("Rooms opened.");
    expect(decision.evidence).toEqual([{ side: "current", quote: "May 2" }]);
  });

  it("accepts surrounding whitespace, which is still the whole document", () => {
    expect(
      parseWebsiteTargetDecision(`\n ${answer({ notify: false, summary: "No." })} \n`).notify,
    ).toBe(false);
  });

  it("accepts three quotes of 150 characters", () => {
    const quote = "x".repeat(150);
    const evidence = [
      { side: "previous", quote },
      { side: "current", quote },
      { side: "current", quote: "y" },
    ];

    expect(parseWebsiteTargetDecision(answer({ evidence })).evidence).toHaveLength(3);
  });
});

describe("an answer that is not", () => {
  it.each([
    ["notify missing", JSON.stringify({ summary: "Rooms opened.", evidence: [] })],
    ["notify as a string", answer({ notify: "true" })],
    ["summary missing", JSON.stringify({ notify: true, evidence: [] })],
    ["summary empty", answer({ summary: "" })],
    ["summary only whitespace", answer({ summary: "   \n " })],
    ["summary not a string", answer({ summary: 3 })],
    ["evidence missing", JSON.stringify({ notify: true, summary: "Rooms opened." })],
    ["evidence not an array", answer({ evidence: "May 2: available" })],
    ["evidence null", answer({ evidence: null })],
    ["four quotes", answer({ evidence: Array(4).fill({ side: "current", quote: "May 2" }) })],
    ["a quote that is a string", answer({ evidence: ["May 2: available"] })],
    ["a quote with an unknown side", answer({ evidence: [{ side: "after", quote: "May 2" }] })],
    ["a quote with no side", answer({ evidence: [{ quote: "May 2" }] })],
    ["a quote that is empty", answer({ evidence: [{ side: "current", quote: "  " }] })],
    ["a quote that is not text", answer({ evidence: [{ side: "current", quote: 2 }] })],
    ["a quote over 150 characters", answer({ evidence: [{ side: "current", quote: "x".repeat(151) }] })],
    ["a quote with an extra key", answer({ evidence: [{ side: "current", quote: "May 2", url: "x" }] })],
    ["an extra key", answer({ reason: "x" })],
    ["an array", `[${answer({})}]`],
    ["null", "null"],
    ["a code fence", "```json\n" + answer({}) + "\n```"],
    ["text before the JSON", `Here it is: ${answer({})}`],
    ["text after the JSON", `${answer({})} Hope that helps.`],
    ["malformed JSON", answer({}).slice(0, -1)],
    ["a bare sentence", "Rooms opened for May 2."],
  ])("refuses %s", (_label, text) => {
    const error = refusal(text);

    expect(error).toBeInstanceOf(InvalidWebsiteTargetDecisionError);
    expect(isInvalidWebsiteTargetDecision(error)).toBe(true);
  });

  /** What was wrong is said; what the model wrote is not. */
  it("names the problem without quoting the answer", () => {
    const summary = refusal('{"notify": "yes", "summary": "SECRET-PAGE-TEXT", "evidence": []}') as Error;
    const quote = refusal(
      answer({ evidence: [{ side: "nowhere", quote: "SECRET-PAGE-TEXT" }] }),
    ) as Error;

    expect(summary.message).not.toContain("SECRET-PAGE-TEXT");
    expect(quote.message).not.toContain("SECRET-PAGE-TEXT");
  });
});

describe("validating a value already parsed", () => {
  it("refuses a primitive", () => {
    expect(() => validateWebsiteTargetDecision(true)).toThrow(InvalidWebsiteTargetDecisionError);
  });

  it("accepts the three keys in any order", () => {
    expect(validateWebsiteTargetDecision({ evidence: [], summary: "x", notify: false })).toEqual({
      notify: false,
      summary: "x",
      evidence: [],
    });
  });
});
