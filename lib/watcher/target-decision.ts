import {
  type EvidenceQuote,
  isEvidenceSide,
  MAX_EVIDENCE_QUOTE_CHARS,
  MAX_EVIDENCE_QUOTES,
} from "@/lib/watcher/evidence";

/**
 * What the model decided about a change to a page that waits for something.
 *
 * **Exactly three things, and nothing else.** Whether the change is the one the
 * owner waits for, what to say about it, and the quotes from the page it rests
 * on. A model that adds a key, wraps the
 * answer in prose or a code fence, or leaves the summary empty has not given an
 * answer this can stand behind, and the change is looked at again next time
 * rather than half-used now.
 *
 * Pure: the same text always reads the same way.
 */

export type WebsiteTargetDecision = {
  /** Whether this change is what the owner waits for. */
  readonly notify: boolean;
  /**
   * What to tell the owner when it is, or a short reason when it is not.
   * Trimmed, never empty.
   */
  readonly summary: string;
  /**
   * What the model says it quoted — **claimed, not checked.** Only
   * `verifyEvidence` decides which of these were really in the page text.
   */
  readonly evidence: readonly EvidenceQuote[];
};

/**
 * An answer that could not be used.
 *
 * **Carries what was wrong, never what was said.** The answer is a model's
 * reading of somebody else's page; it does not belong in an error string that
 * may end up in a log.
 */
export class InvalidWebsiteTargetDecisionError extends Error {
  readonly detail: string;

  constructor(detail: string, options?: { cause?: unknown }) {
    super(`The target decision could not be used: ${detail}`, options);
    this.name = "InvalidWebsiteTargetDecisionError";
    this.detail = detail;
  }
}

export function isInvalidWebsiteTargetDecision(
  error: unknown,
): error is InvalidWebsiteTargetDecisionError {
  return error instanceof InvalidWebsiteTargetDecisionError;
}

const KEYS = ["notify", "summary", "evidence"];

/**
 * Checks an already-parsed value against the decision's shape.
 *
 * Throws `InvalidWebsiteTargetDecisionError` for anything but an object with
 * exactly `notify` (a boolean), `summary` (a string with something in it) and
 * `evidence` (up to three `{side, quote}` objects; an empty array is fine).
 */
export function validateWebsiteTargetDecision(value: unknown): WebsiteTargetDecision {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new InvalidWebsiteTargetDecisionError("the answer was not an object");
  }

  const keys = Object.keys(value);

  if (keys.some((key) => !KEYS.includes(key))) {
    throw new InvalidWebsiteTargetDecisionError("the answer has a key it should not");
  }

  const { notify, summary, evidence } = value as {
    notify?: unknown;
    summary?: unknown;
    evidence?: unknown;
  };

  if (typeof notify !== "boolean") {
    throw new InvalidWebsiteTargetDecisionError("the answer has no notify decision");
  }

  if (typeof summary !== "string") {
    throw new InvalidWebsiteTargetDecisionError("the answer has no summary");
  }

  const trimmed = summary.trim();

  if (trimmed === "") {
    throw new InvalidWebsiteTargetDecisionError("the answer's summary is empty");
  }

  return { notify, summary: trimmed, evidence: validateEvidence(evidence) };
}

/** The claimed quotes: their shape only. Whether they are in the page is checked later. */
function validateEvidence(value: unknown): EvidenceQuote[] {
  if (!Array.isArray(value)) {
    throw new InvalidWebsiteTargetDecisionError("the answer has no evidence list");
  }

  if (value.length > MAX_EVIDENCE_QUOTES) {
    throw new InvalidWebsiteTargetDecisionError("the answer has too many quotes");
  }

  return value.map((item) => {
    if (typeof item !== "object" || item === null || Array.isArray(item)) {
      throw new InvalidWebsiteTargetDecisionError("a quote was not an object");
    }
    if (Object.keys(item).some((key) => key !== "side" && key !== "quote")) {
      throw new InvalidWebsiteTargetDecisionError("a quote has a key it should not");
    }
    const { side, quote } = item as { side?: unknown; quote?: unknown };
    if (!isEvidenceSide(side)) {
      throw new InvalidWebsiteTargetDecisionError("a quote has no known side");
    }
    if (typeof quote !== "string" || quote.trim() === "") {
      throw new InvalidWebsiteTargetDecisionError("a quote is empty");
    }
    if (quote.trim().length > MAX_EVIDENCE_QUOTE_CHARS) {
      throw new InvalidWebsiteTargetDecisionError("a quote is too long");
    }
    return { side, quote: quote.trim() };
  });
}

/**
 * Reads the model's whole answer as the decision.
 *
 * **The whole answer is the JSON document.** A code fence, a sentence before
 * it or a note after it all make it something other than JSON, and it is
 * refused rather than dug out — a parser that went looking would be guessing
 * which part the model meant.
 */
export function parseWebsiteTargetDecision(text: string): WebsiteTargetDecision {
  let parsed: unknown;

  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw new InvalidWebsiteTargetDecisionError("the answer was not valid JSON", {
      cause: error,
    });
  }

  return validateWebsiteTargetDecision(parsed);
}
