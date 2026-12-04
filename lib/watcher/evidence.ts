import { TRUNCATION_MARKER, type WebsiteChangeContext } from "@/lib/watcher/change-context";

/**
 * Quotes a model gives for a decision about a change, and the check that they
 * are really in the page text it was shown.
 *
 * **What is checked is that the string exists, and nothing more.** A quote that
 * passes was in the text sent to the model, on the side it says. Whether the
 * condition is really met, whether the quote is about the right product, room
 * or date, and whether the page itself is true are all the model's reading or
 * the site's claim — none of them is verified here, and nothing that shows a
 * quote may say they are.
 *
 * Pure: the same quotes and context always give the same answer.
 */

export const evidenceSides = ["previous", "current"] as const;
export type EvidenceSide = (typeof evidenceSides)[number];

/** At most this many quotes per decision. */
export const MAX_EVIDENCE_QUOTES = 3;
/** At most this many characters per quote, counted after whitespace is collapsed. */
export const MAX_EVIDENCE_QUOTE_CHARS = 150;

export type EvidenceQuote = { readonly side: EvidenceSide; readonly quote: string };

export function isEvidenceSide(value: unknown): value is EvidenceSide {
  return typeof value === "string" && (evidenceSides as readonly string[]).includes(value);
}

/** Runs of whitespace become one space; nothing else about the text changes. */
export function collapseWhitespace(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/**
 * The text with whitespace collapsed, and for each character of it where it
 * came from — so a match found in the collapsed text can be cut out of the
 * original as it was written.
 */
function collapsedWithMap(text: string): { text: string; start: number[]; end: number[] } {
  let out = "";
  const start: number[] = [];
  const end: number[] = [];
  let i = 0;

  while (i < text.length) {
    if (/\s/.test(text[i])) {
      let j = i;
      while (j < text.length && /\s/.test(text[j])) j += 1;
      out += " ";
      start.push(i);
      end.push(j);
      i = j;
    } else {
      out += text[i];
      start.push(i);
      end.push(i + 1);
      i += 1;
    }
  }

  return { text: out, start, end };
}

/**
 * Where `quote` is in `source`, as the source writes it; null when it is not.
 *
 * **One stretch of page text at a time.** Where the excerpt was shortened, the
 * marker joins two pieces of the page that were not next to each other; a quote
 * across that join would be text the page never contained, so each piece is
 * searched on its own.
 */
function locate(source: string, quote: string): string | null {
  const needle = collapseWhitespace(quote);
  if (needle === "") {
    return null;
  }

  for (const segment of source.split(TRUNCATION_MARKER)) {
    const map = collapsedWithMap(segment);
    const at = map.text.indexOf(needle);
    if (at >= 0) {
      return segment.slice(map.start[at], map.end[at + needle.length - 1]).trim();
    }
  }

  return null;
}

/**
 * The quotes that are really in the text the model was shown, as the page
 * wrote them.
 *
 * - Each quote is looked for only on its own side: PREVIOUS or CURRENT.
 * - The match is exact apart from runs of whitespace. No case folding, no
 *   fuzzy match, no translation.
 * - A quote carrying the truncation marker is never page text.
 * - Only the excerpts are searched, so headings and instructions of the request
 *   itself can never be "found".
 * - The same text quoted twice on the same side is kept once.
 *
 * A quote that is not found is dropped on its own; the rest are kept.
 */
export function verifyEvidence(
  claimed: readonly EvidenceQuote[],
  context: Pick<WebsiteChangeContext, "previousExcerpt" | "currentExcerpt">,
): EvidenceQuote[] {
  const kept: EvidenceQuote[] = [];
  const seen = new Set<string>();

  for (const { side, quote } of claimed) {
    if (quote.includes(TRUNCATION_MARKER)) {
      continue;
    }

    const source = side === "previous" ? context.previousExcerpt : context.currentExcerpt;
    const found = locate(source, quote);
    if (found === null) {
      continue;
    }

    const key = `${side}\u0000${collapseWhitespace(found)}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    kept.push({ side, quote: found });
  }

  return kept;
}

/**
 * Reads quotes stored on a run.
 *
 * - `null`: the run was not judged with quotes — every run before this existed,
 *   and every run of a kind that does not quote.
 * - An array (possibly empty): the verified quotes of a judged change.
 * - `"invalid"`: a stored value this version would not have written. Never
 *   shown as quotes that were checked.
 */
export function readStoredEvidence(value: unknown): readonly EvidenceQuote[] | "invalid" | null {
  if (value === null || value === undefined) {
    return null;
  }

  if (!Array.isArray(value) || value.length > MAX_EVIDENCE_QUOTES) {
    return "invalid";
  }

  const quotes: EvidenceQuote[] = [];
  for (const item of value) {
    if (typeof item !== "object" || item === null || Array.isArray(item)) {
      return "invalid";
    }
    const { side, quote } = item as { side?: unknown; quote?: unknown };
    if (
      Object.keys(item).some((key) => key !== "side" && key !== "quote") ||
      !isEvidenceSide(side) ||
      typeof quote !== "string" ||
      collapseWhitespace(quote) === "" ||
      collapseWhitespace(quote).length > MAX_EVIDENCE_QUOTE_CHARS
    ) {
      return "invalid";
    }
    quotes.push({ side, quote });
  }

  return quotes;
}
