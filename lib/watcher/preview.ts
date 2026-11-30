import type { WatcherErrorKind } from "@/lib/watcher/errors";

/**
 * What a page check shows of a page, worked out from text already extracted.
 *
 * **A look, not a judgement.** Nothing here decides whether a condition holds,
 * whether a room is free or whether a product is in stock — it says what text
 * the watcher could read and whether some words appear in it. A word being found
 * means the words are on the page; it does not mean the thing they describe is
 * available.
 *
 * **Pure.** Text and words in, a description out: no network, no database, no
 * clock, and the same input always describes the same way.
 */

/** How much of the page's text is shown. */
export const PREVIEW_EXCERPT_CHARS = 500;

/** How much text is shown on each side of a word that was found. */
export const PREVIEW_CONTEXT_CHARS = 60;

/** How many words one check looks for. */
export const MAX_PREVIEW_TERMS = 3;

/** How many submitted entries are read when looking for those words. */
export const MAX_PREVIEW_TERM_ENTRIES = 10;

/** The longest word looked for; longer ones are not looked for at all. */
export const MAX_PREVIEW_TERM_CHARS = 200;

/** One looked-for word, and where it was found if it was. */
export type PreviewTermResult = {
  readonly term: string;
  readonly found: boolean;
  /** The text around the first place it was found. Absent when not found. */
  readonly context?: {
    readonly before: string;
    readonly match: string;
    readonly after: string;
  };
};

/** What a successful check shows. */
export type PagePreview = {
  /** The beginning of the page's text, at most `PREVIEW_EXCERPT_CHARS` long. */
  readonly excerpt: string;
  /** Whether the page has more text than the excerpt shows. */
  readonly truncated: boolean;
  /** Whether the page had no readable text at all. */
  readonly empty: boolean;
  readonly terms: readonly PreviewTermResult[];
};

/**
 * The words worth looking for, from what a form sent.
 *
 * Trimmed, empty and duplicate ones dropped, over-long ones dropped rather than
 * cut — a cut word would be looked for and reported as something nobody typed.
 */
export function readPreviewTerms(raw: readonly unknown[]): string[] {
  const terms: string[] = [];

  // Only the first few entries are read at all: the forms send one or two, and
  // a request carrying thousands is not one a form sent.
  for (const value of raw.slice(0, MAX_PREVIEW_TERM_ENTRIES)) {
    if (typeof value !== "string") {
      continue;
    }

    const term = value.trim();

    if (
      term === "" ||
      term.length > MAX_PREVIEW_TERM_CHARS ||
      terms.includes(term)
    ) {
      continue;
    }

    terms.push(term);

    if (terms.length === MAX_PREVIEW_TERMS) {
      break;
    }
  }

  return terms;
}

/**
 * Describes extracted page text for a person deciding whether to watch it.
 *
 * **Case-insensitive and nothing more.** Upper and lower case are treated as the
 * same letter; width, accents and spacing are not smoothed over, because each of
 * those would report a word as present that is written differently on the page.
 */
export function buildPagePreview(
  text: string,
  terms: readonly string[],
): PagePreview {
  const excerpt = text.slice(0, PREVIEW_EXCERPT_CHARS);
  const lowered = text.toLowerCase();

  return {
    excerpt,
    truncated: text.length > PREVIEW_EXCERPT_CHARS,
    empty: text.length === 0,
    terms: terms.map((term) => {
      const at = lowered.indexOf(term.toLowerCase());

      if (at < 0) {
        return { term, found: false };
      }

      const end = at + term.length;

      return {
        term,
        found: true,
        context: {
          before: text.slice(Math.max(0, at - PREVIEW_CONTEXT_CHARS), at),
          match: text.slice(at, end),
          after: text.slice(end, end + PREVIEW_CONTEXT_CHARS),
        },
      };
    }),
  };
}

/** The groups of fetch failure a person is told apart. */
export type PreviewFailureReason =
  | "invalid-url"
  | "blocked-address"
  | "unreachable"
  | "timeout"
  | "http-error"
  | "redirect"
  | "too-large"
  | "unsupported-content"
  | "unreadable"
  | "unknown";

/**
 * Which explanation a fetch failure gets.
 *
 * `throttled` is not here: it is not a failure of the page, and the caller tells
 * it as a wait.
 */
export function previewFailureReason(
  kind: Exclude<WatcherErrorKind, "throttled">,
): PreviewFailureReason {
  switch (kind) {
    case "invalid-url":
    case "unsupported-scheme":
    case "unsupported-port":
      return "invalid-url";
    case "blocked-address":
      return "blocked-address";
    case "dns-failure":
    case "connect-failure":
      return "unreachable";
    case "timeout":
      return "timeout";
    case "http-error":
      return "http-error";
    case "redirect-limit":
    case "insecure-redirect":
      return "redirect";
    case "response-too-large":
      return "too-large";
    case "unsupported-content-type":
      return "unsupported-content";
    case "unsupported-charset":
    case "invalid-encoding":
    case "encoding-conflict":
    case "normalization-failed":
      return "unreadable";
    default:
      return "unknown";
  }
}
