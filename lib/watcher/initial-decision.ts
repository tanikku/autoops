import type { ConditionState } from "@/lib/condition-check";

/**
 * What the model decided about a page *as it is*, for an initial condition check.
 *
 * **Exactly two keys.** A state from the three, and a reason in words. An extra
 * key, a fence, a sentence around the JSON, an unknown state or an empty reason
 * all make the answer unusable, and an unusable answer is never written down as
 * a judgement — the run fails and the check is still owed.
 *
 * Pure: the same text always reads the same way.
 */
export type WebsiteInitialDecision = {
  readonly state: ConditionState;
  /** Why, in the language of the owner's task. Trimmed, never empty. */
  readonly summary: string;
};

/** An answer that could not be used. Carries what was wrong, never what was said. */
export class InvalidWebsiteInitialDecisionError extends Error {
  readonly detail: string;

  constructor(detail: string, options?: { cause?: unknown }) {
    super(`The initial decision could not be used: ${detail}`, options);
    this.name = "InvalidWebsiteInitialDecisionError";
    this.detail = detail;
  }
}

export function isInvalidWebsiteInitialDecision(
  error: unknown,
): error is InvalidWebsiteInitialDecisionError {
  return error instanceof InvalidWebsiteInitialDecisionError;
}

const KEYS = ["state", "summary"];
const STATES: readonly string[] = ["match", "no_match", "unknown"];

export function validateWebsiteInitialDecision(value: unknown): WebsiteInitialDecision {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new InvalidWebsiteInitialDecisionError("the answer was not an object");
  }

  if (Object.keys(value).some((key) => !KEYS.includes(key))) {
    throw new InvalidWebsiteInitialDecisionError("the answer has a key it should not");
  }

  const { state, summary } = value as { state?: unknown; summary?: unknown };

  if (typeof state !== "string" || !STATES.includes(state)) {
    throw new InvalidWebsiteInitialDecisionError("the answer has no known state");
  }

  if (typeof summary !== "string" || summary.trim() === "") {
    throw new InvalidWebsiteInitialDecisionError("the answer has no reason");
  }

  return { state: state as ConditionState, summary: summary.trim() };
}

/** Reads the model's whole answer as the decision; nothing is dug out of prose. */
export function parseWebsiteInitialDecision(text: string): WebsiteInitialDecision {
  let parsed: unknown;

  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw new InvalidWebsiteInitialDecisionError("the answer was not valid JSON", {
      cause: error,
    });
  }

  return validateWebsiteInitialDecision(parsed);
}
