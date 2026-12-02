import { describe, expect, it } from "vitest";
import {
  formatRunErrorForDisplay,
  formatRunOutputForDisplay,
  WEBSITE_FORBIDDEN_ERROR,
  WEBSITE_BASELINE_OUTPUT,
  WEBSITE_NOT_TARGET_OUTPUT,
  WEBSITE_UNCHANGED_OUTPUT,
} from "@/lib/run-display";

/**
 * Which stored sentences are AutoOps talking, and which are the account's.
 *
 * **The two conditions are the whole of the safety here**, and most of what
 * follows exists to hold them: the worker has to be a `website` worker, and the
 * output has to be *exactly* one of two sentences. Loosen either — match a
 * prefix, or trust any worker — and AutoOps starts rewriting what a model
 * produced, which is the account's material and is never ours to translate.
 *
 * **Nothing here writes anything.** What is stored is the English sentence in
 * both languages; only the reading changes.
 */

describe("the sentences Koqentra writes for itself", () => {
  it("are exactly what a website run records", () => {
    expect(WEBSITE_BASELINE_OUTPUT).toBe(
      "Website baseline is not established yet.",
    );
    expect(WEBSITE_UNCHANGED_OUTPUT).toBe("Website content has not changed.");
  });
});

describe("a website worker's own two sentences", () => {
  /**
   * **English is a translation here too, and no longer a copy.** The stored
   * sentence is written from the moment before the run — it names the state the
   * check found — and read afterwards, on a run that succeeded, it says nothing
   * happened. What is shown says what the run did, which is what the Japanese
   * always said.
   */
  it("reads the first check in English", () => {
    expect(
      formatRunOutputForDisplay(WEBSITE_BASELINE_OUTPUT, "website", "en"),
    ).toBe("The website's initial state was recorded.");
  });

  it("leaves the stored sentence alone while doing it", () => {
    expect(WEBSITE_BASELINE_OUTPUT).toBe(
      "Website baseline is not established yet.",
    );
  });

  it("reads the first check in Japanese", () => {
    expect(
      formatRunOutputForDisplay(WEBSITE_BASELINE_OUTPUT, "website", "ja"),
    ).toBe("サイトの初回状態を記録しました。");
  });

  it("reads a check that found nothing in English", () => {
    expect(
      formatRunOutputForDisplay(WEBSITE_UNCHANGED_OUTPUT, "website", "en"),
    ).toBe("Website content has not changed.");
  });

  it("reads a check that found nothing in Japanese", () => {
    expect(
      formatRunOutputForDisplay(WEBSITE_UNCHANGED_OUTPUT, "website", "ja"),
    ).toBe("サイトの内容に変更はありませんでした。");
  });
});

describe("what is never translated", () => {
  /**
   * A website worker that found a change asks a model to describe it. That
   * answer is the worker's product — in whichever language it was written —
   * and passes through untouched.
   */
  it("leaves a website worker's AI summary alone", () => {
    const summary = "The consultation deadline moved to 2026-09-30.";

    for (const language of ["en", "ja"]) {
      expect(formatRunOutputForDisplay(summary, "website", language)).toBe(
        summary,
      );
    }
  });

  it("leaves a prompt worker's output alone", () => {
    const output = "1. Review the roadmap\n2. Reply to the vendor";

    expect(formatRunOutputForDisplay(output, "prompt", "ja")).toBe(output);
  });

  /**
   * **The condition that stops us rewriting somebody's prompt result.** A
   * prompt is written by the account, so an output matching one of our
   * sentences word for word is something they can arrange deliberately.
   */
  it.each([
    ["the first check", WEBSITE_BASELINE_OUTPUT],
    ["a check that found nothing", WEBSITE_UNCHANGED_OUTPUT],
  ])(
    "leaves a prompt worker saying %s exactly alone",
    (_label, sentence) => {
      expect(formatRunOutputForDisplay(sentence, "prompt", "ja")).toBe(sentence);
    },
  );

  it("leaves a worker whose kind cannot be read alone", () => {
    expect(formatRunOutputForDisplay(WEBSITE_UNCHANGED_OUTPUT, null, "ja")).toBe(
      WEBSITE_UNCHANGED_OUTPUT,
    );
  });

  /** Exact means exact: no prefix, no suffix, no substring, no pattern. */
  it.each([
    ["a sentence around it", `Note: ${WEBSITE_UNCHANGED_OUTPUT}`],
    ["something after it", `${WEBSITE_UNCHANGED_OUTPUT} Checked twice.`],
    ["different punctuation", "Website content has not changed"],
    ["different case", "website content has not changed."],
    ["extra whitespace", ` ${WEBSITE_UNCHANGED_OUTPUT} `],
  ])("leaves a website output with %s alone", (_label, output) => {
    expect(formatRunOutputForDisplay(output, "website", "ja")).toBe(output);
  });

  it("leaves any other website output alone", () => {
    expect(formatRunOutputForDisplay("Something else entirely.", "website", "ja")).toBe(
      "Something else entirely.",
    );
  });

  it("leaves an empty output empty", () => {
    expect(formatRunOutputForDisplay("", "website", "ja")).toBe("");
  });
});

/**
 * **The language is the one being read in, not the one in force when the run
 * happened.** Nothing about the stored row records a language, which is what
 * makes this possible — and what makes it impossible for a model's answer,
 * which is stored as written.
 */
describe("changing the language later", () => {
  it("shows the same stored run in whichever language is being read", () => {
    const stored = WEBSITE_UNCHANGED_OUTPUT;

    expect(formatRunOutputForDisplay(stored, "website", "en")).toBe(
      "Website content has not changed.",
    );
    expect(formatRunOutputForDisplay(stored, "website", "ja")).toBe(
      "サイトの内容に変更はありませんでした。",
    );
  });

  it("falls back to English for a language nothing knows", () => {
    expect(formatRunOutputForDisplay(WEBSITE_UNCHANGED_OUTPUT, "website", "fr")).toBe(
      "Website content has not changed.",
    );
  });
});

/**
 * A change that was read and was not the one the worker waits for.
 *
 * **Shown in the reader's language, never as the stored marker**, and only for
 * a website worker — the same rule as the other sentences a website run keeps.
 */
describe("a change that was not the one waited for", () => {
  it("is shown in Japanese and in English", () => {
    expect(formatRunOutputForDisplay(WEBSITE_NOT_TARGET_OUTPUT, "website", "ja")).toBe(
      "ページは変化しましたが、待っている条件には該当しませんでした。",
    );
    expect(formatRunOutputForDisplay(WEBSITE_NOT_TARGET_OUTPUT, "website", "en")).toBe(
      "The page changed, but not in the way this worker is waiting for.",
    );
  });

  it("is not rewritten for any other kind", () => {
    expect(formatRunOutputForDisplay(WEBSITE_NOT_TARGET_OUTPUT, "prompt", "ja")).toBe(
      WEBSITE_NOT_TARGET_OUTPUT,
    );
  });
});

/**
 * A failure's reason, which is shown as recorded — except a website worker's
 * 403, the one fixed sentence whose cause and next step can be stated safely.
 * Matched on the exact stored string, so a 403 recorded before this existed
 * reads the same way, and nothing is written either way.
 */
describe("a failure's reason", () => {
  it("is the transport's own sentence for a 403, as it has always been stored", () => {
    expect(WEBSITE_FORBIDDEN_ERROR).toBe("The site answered 403.");
  });

  it("explains a website worker's 403 in Japanese", () => {
    expect(formatRunErrorForDisplay("The site answered 403.", "website", "ja")).toBe(
      "このサイトからアクセスを拒否されました（403）。\n" +
        "サイトによっては自動アクセスを制限している場合があります。\n" +
        "監視したい情報が掲載されている別の公開ページをお試しください。",
    );
  });

  it("explains a website worker's 403 in English", () => {
    expect(formatRunErrorForDisplay("The site answered 403.", "website", "en")).toBe(
      "This site refused the request (403).\n" +
        "Some sites may restrict automated access.\n" +
        "Try another public page that contains the information you want to monitor.",
    );
  });

  it.each([
    "The site answered 401.",
    "The site answered 404.",
    "The site answered 429.",
    "The site answered 503.",
    "The site answered 403 without saying where to go.",
    "the site answered 403.",
    " The site answered 403.",
    "The site answered 403. ",
    "This site was checked very recently, so Koqentra did not fetch it again yet.",
    "",
  ])("leaves %o from a website worker as recorded", (message) => {
    expect(formatRunErrorForDisplay(message, "website", "ja")).toBe(message);
  });

  it.each(["prompt", "discovery", null] as const)(
    "leaves the same words from a %s worker as recorded",
    (kind) => {
      expect(formatRunErrorForDisplay("The site answered 403.", kind, "ja")).toBe(
        "The site answered 403.",
      );
    },
  );

  it("leaves a provider's words as recorded on a Japanese page", () => {
    expect(formatRunErrorForDisplay("Provider said no.", "prompt", "ja")).toBe(
      "Provider said no.",
    );
  });
});

describe("an undecided condition looked at again", () => {
  it.each([
    [
      "the same text",
      "WEBSITE_CONDITION_UNKNOWN_SAME_TEXT_OUTPUT",
      "前回は条件を判断できず、その後ページの本文に変化がないため、再判定は行いませんでした。",
      "The condition could not be decided last time, and the page text has not changed since, so it was not judged again.",
    ],
    [
      "too soon",
      "WEBSITE_CONDITION_UNKNOWN_TOO_SOON_OUTPUT",
      "前回は条件を判断できず、その判定から6時間たっていないため、再判定は行いませんでした。",
      "The condition could not be decided last time, and less than 6 hours have passed since, so it was not judged again.",
    ],
  ] as const)("%s: Koqentra's own sentence, shown in the account's language for a website worker", async (_name, name, ja, en) => {
    const stored = (await import("@/lib/run-display"))[name];

    expect(formatRunOutputForDisplay(stored, "website", "ja")).toBe(ja);
    expect(formatRunOutputForDisplay(stored, "website", "en")).toBe(en);
    // Not ours to reword on another kind of worker.
    expect(formatRunOutputForDisplay(stored, "prompt", "ja")).toBe(stored);
  });
});
