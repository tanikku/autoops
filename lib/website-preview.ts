import "server-only";

import { decodeWebsiteContent } from "@/lib/watcher/decode";
import { type FetchDeps, fetchWatchedPage } from "@/lib/watcher/fetch";
import { normalizeWebsiteContent } from "@/lib/watcher/normalize";
import { buildPagePreview, type PagePreview } from "@/lib/watcher/preview";
import { acquireWebsiteDomainThrottle } from "@/lib/website-throttle";

/**
 * Fetching a page once so a person can see what a watch would read.
 *
 * **The same road a watch takes, and none of its writes.** The fetch is
 * `fetchWatchedPage` with the shared per-host throttle — every address check,
 * redirect check, size limit and time limit a scheduled run gets — and the text
 * comes out of the same decode and normalize steps, so what is shown is what a
 * watch would compare. Nothing is stored: no source, no baseline, no run. The
 * one row this can touch is the per-host throttle, because a check is a real
 * request to somebody else's server and has to be spaced like one.
 *
 * **No model.** What is shown is the page's own text.
 */
export async function previewWebsitePage(
  url: string,
  terms: readonly string[],
  deps: Omit<FetchDeps, "throttle"> = {},
): Promise<PagePreview> {
  const page = await fetchWatchedPage(url, {
    ...deps,
    throttle: acquireWebsiteDomainThrottle,
  });
  const decoded = decodeWebsiteContent(page.body, page.contentTypeHeader);
  const current = normalizeWebsiteContent(decoded.content, decoded.mediaType);

  return buildPagePreview(current.normalizedContent, terms);
}

/**
 * Accounts with a check in progress, in this process.
 *
 * **One at a time per account.** Held in memory rather than in the database: it
 * guards against the same person pressing twice, not against anything that has
 * to survive a restart, and production runs one replica. A restart forgets it,
 * which at worst lets one extra check through — still bounded by the hourly
 * allowance and the per-host spacing.
 */
const inProgress = new Set<string>();

/** Marks a check as started; `false` when this account already has one running. */
export function beginWebsitePreview(userId: string): boolean {
  if (inProgress.has(userId)) {
    return false;
  }

  inProgress.add(userId);
  return true;
}

/** Marks a check as finished, however it finished. */
export function endWebsitePreview(userId: string): void {
  inProgress.delete(userId);
}
