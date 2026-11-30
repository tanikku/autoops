"use server";

import { t, type TranslationKey } from "@/lib/i18n";
import { consumeWebsitePreviewQuota } from "@/lib/rate-limit";
import { requireProvisionedUserId, requireUserId } from "@/lib/session";
import { getUserLanguage } from "@/lib/users";
import { workerFieldLimits } from "@/lib/worker-input";
import { isWatcherError } from "@/lib/watcher/errors";
import {
  type PagePreview,
  type PreviewFailureReason,
  previewFailureReason,
  readPreviewTerms,
} from "@/lib/watcher/preview";
import { parseWatchUrl } from "@/lib/watcher/url";
import {
  beginWebsitePreview,
  endWebsitePreview,
  previewWebsitePage,
} from "@/lib/website-preview";

/**
 * What a page check came to.
 *
 * `limited` is a wait rather than a failure of the page: the hourly allowance,
 * a check already running for this account, or the site having been fetched a
 * moment ago.
 */
export type PagePreviewState =
  | { status: "fetched"; preview: PagePreview }
  | { status: "failed"; message: string }
  | { status: "limited"; message: string };

type LimitReason = "quota" | "throttled" | "busy";

const FAILURE_KEYS = {
  "invalid-url": "preview.error.invalid-url",
  "blocked-address": "preview.error.blocked-address",
  unreachable: "preview.error.unreachable",
  timeout: "preview.error.timeout",
  "http-error": "preview.error.http-error",
  redirect: "preview.error.redirect",
  "too-large": "preview.error.too-large",
  "unsupported-content": "preview.error.unsupported-content",
  unreadable: "preview.error.unreadable",
  unknown: "preview.error.unknown",
} as const satisfies Record<PreviewFailureReason, TranslationKey>;

const LIMIT_KEYS = {
  quota: "preview.limited.quota",
  throttled: "preview.limited.throttled",
  busy: "preview.limited.busy",
} as const satisfies Record<LimitReason, TranslationKey>;

/**
 * Fetches the address a person typed, once, and shows what could be read.
 *
 * **Writes no worker, no source, no baseline and no run, and asks no model.**
 * What it does write is the account's own page-check allowance — and so, like
 * drafting, it provisions the account row first, in the settled order:
 *
 * ```
 * authentication → validation → (one at a time) → provisioning → allowance → fetch
 * ```
 *
 * An address that cannot be checked is refused before anything is written or
 * counted.
 *
 * **Nothing about the page or the address is logged.** A failure the fetch
 * explains is told to the person; anything else is logged by its name only.
 */
export async function previewWebsitePageAction(input: {
  url: unknown;
  terms: unknown;
}): Promise<PagePreviewState> {
  const userId = await requireUserId();
  const language = await getUserLanguage(userId);

  const failed = (reason: PreviewFailureReason): PagePreviewState => ({
    status: "failed",
    message: t(language, FAILURE_KEYS[reason]),
  });
  const limited = (reason: LimitReason): PagePreviewState => ({
    status: "limited",
    message: t(language, LIMIT_KEYS[reason]),
  });

  const url = typeof input?.url === "string" ? input.url.trim() : "";
  const terms = readPreviewTerms(Array.isArray(input?.terms) ? input.terms : []);

  // The same ceiling the hire form holds an address to, so a check cannot be
  // asked about an address the worker itself could never be saved with.
  if (url === "" || url.length > workerFieldLimits.websiteUrl) {
    return failed("invalid-url");
  }

  try {
    parseWatchUrl(url);
  } catch (error) {
    return isWatcherError(error) && error.kind !== "throttled"
      ? failed(previewFailureReason(error.kind))
      : failed("invalid-url");
  }

  if (!beginWebsitePreview(userId)) {
    return limited("busy");
  }

  try {
    const provisionedUserId = await requireProvisionedUserId();

    let allowed: boolean;
    try {
      allowed = await consumeWebsitePreviewQuota(provisionedUserId);
    } catch {
      // Fail closed: not knowing how much is left is not knowing there is some.
      console.error("[preview] the page-check allowance could not be read");
      return failed("unknown");
    }

    if (!allowed) {
      return limited("quota");
    }

    try {
      return {
        status: "fetched",
        preview: await previewWebsitePage(url, terms),
      };
    } catch (error) {
      if (isWatcherError(error)) {
        return error.kind === "throttled"
          ? limited("throttled")
          : failed(previewFailureReason(error.kind));
      }

      console.error(
        "[preview] the page check failed —",
        error instanceof Error ? error.name : typeof error,
      );
      return failed("unknown");
    }
  } finally {
    endWebsitePreview(userId);
  }
}
