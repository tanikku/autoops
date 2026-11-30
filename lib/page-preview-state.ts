import type { PagePreview } from "@/lib/watcher/preview";

/**
 * What the page-check panel shows, and which answer it is allowed to show.
 *
 * **Pure and client-safe.** The panel keeps its state here so the rules that
 * matter — an answer about an address that has since changed is never shown,
 * and a fetched page is told apart from one whose words were not found — can be
 * tested without rendering anything.
 */

/** What a check came to, as the server answered it. */
export type PreviewAnswer =
  | { status: "fetched"; preview: PagePreview }
  | { status: "failed"; message: string }
  | { status: "limited"; message: string };

/**
 * A. idle — not checked, or the inputs changed since (`stale`)
 * B. checking
 * C. fetched — and every word entered was found, or none was entered
 * D. fetched — but at least one word entered was not found, or no text at all
 * E. failed
 * F. limited — wait and try again
 */
export type PreviewView =
  | { kind: "idle"; stale: boolean }
  | { kind: "checking" }
  | { kind: "fetched"; preview: PagePreview }
  | { kind: "missing"; preview: PagePreview }
  | { kind: "failed"; message: string }
  | { kind: "limited"; message: string };

export const initialPreviewView: PreviewView = { kind: "idle", stale: false };

/** The view an answer produces. */
export function viewForAnswer(answer: PreviewAnswer): PreviewView {
  switch (answer.status) {
    case "fetched": {
      const { preview } = answer;
      const missing = preview.empty || preview.terms.some((term) => !term.found);
      return missing ? { kind: "missing", preview } : { kind: "fetched", preview };
    }
    case "failed":
      return { kind: "failed", message: answer.message };
    case "limited":
      return { kind: "limited", message: answer.message };
  }
}

/** The view after the address or a looked-for word was edited. */
export function viewAfterEdit(view: PreviewView): PreviewView {
  return view.kind === "idle" && !view.stale
    ? view
    : { kind: "idle", stale: view.kind !== "idle" || view.stale };
}

/**
 * What one check was asked about.
 *
 * The key is the address and the words exactly as sent, so an answer can be
 * matched against what the form holds when it arrives.
 */
export type PreviewRequest = { readonly id: number; readonly key: string };

export function previewRequestKey(url: string, terms: readonly string[]): string {
  return JSON.stringify([url.trim(), ...terms.map((term) => term.trim())]);
}

/**
 * Whether an answer may be shown.
 *
 * **Only the newest request, and only while the form still says what it said.**
 * A slower answer to an earlier request, or an answer about an address that has
 * been edited since, is dropped rather than shown against the new one.
 */
export function isCurrentAnswer(
  request: PreviewRequest,
  latestId: number,
  currentKey: string,
): boolean {
  return request.id === latestId && request.key === currentKey;
}
