import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
// The note lives with the form that shows it, and that form reaches the edit
// action on the way in. Nothing here asks the auth module anything — this only
// keeps reading one string from pulling in a framework runtime.
vi.mock("@/auth", () => ({ auth: vi.fn(), signIn: vi.fn(), signOut: vi.fn() }));

const { EmailNotificationField, WorkerFields } = await import("@/components/worker-fields");
const { t } = await import("@/lib/i18n");

/**
 * The note as each language writes it.
 *
 * It moved into the dictionary in Day 2B, so what used to be one exported
 * constant is now two strings held to the same three promises.
 */
const BASELINE_RESET_NOTE = t("en", "worker.edit.baselineReset");
const BASELINE_RESET_NOTE_JA = t("ja", "worker.edit.baselineReset");

/**
 * Which fields a worker is asked for, and what they are called.
 *
 * The same component serves both kinds and both forms, so what separates them
 * is a prop rather than a copy of the markup — which is exactly the sort of
 * thing that drifts silently. Rendering it to a string is the smallest way to
 * ask: no DOM, no renderer beyond the one React already ships for the server,
 * and no new dependency.
 */

/**
 * The zone and the language every worker form now has to be told, both
 * defaulted so each test names only what it is about.
 *
 * English by default, which is what keeps the assertions below about which
 * fields are asked for rather than about which words are used for them.
 */
function render(
  props: Omit<Parameters<typeof WorkerFields>[0], "timezone" | "language"> & {
    timezone?: string;
    language?: string;
  },
) {
  return renderToStaticMarkup(
    <WorkerFields timezone="UTC" language="en" {...props} />,
  );
}

describe("a prompt worker's fields", () => {
  const html = render({ values: {} });

  /**
   * **Not "Prompt" any more.** The box holds what somebody is asking for, and
   * naming it after the mechanism made a reader who had never written one
   * wonder whether they were qualified to fill it in — which is what a Closed
   * Beta user said in as many words.
   */
  it("asks what to ask the AI, in those words", () => {
    expect(html).toContain(">What to ask the AI<");
    expect(html).toContain("Describe what you want this Worker to do.");
    expect(html).not.toContain(">Prompt<");
  });

  /**
   * **A note that survives typing.** The placeholder vanishes at the first
   * keystroke, which is a moment too early: somebody completing a template is
   * still deciding where their own part goes while they are writing it.
   */
  it("says where to add your own details, and ties it to the field", () => {
    expect(html).toContain('id="prompt-help"');
    expect(html).toContain("add your own details at the end of this field");
  });

  /**
   * The reason, the guidance and the count are all announced, in the order
   * they are useful in. Dropping any of them would silence something a screen
   * reader is the only way to reach.
   */
  it("announces the guidance alongside the count", () => {
    expect(html).toContain('aria-describedby="prompt-help prompt-count"');
  });

  /**
   * **Ten rows, because a template fills this box past five.** The line the
   * person is meant to finish is the last one; at five rows it sat below the
   * fold, and in production somebody saved a worker having never seen it.
   */
  it("shows the whole of a template without scrolling", () => {
    expect(html).toContain('rows="10"');
  });

  it("does not ask what to do when a page changes", () => {
    expect(html).not.toContain("When the page changes");
    expect(html).not.toContain("What should the AI do when this page changes?");
  });

  /**
   * The address input stays in the page so that switching kind on the hire form
   * does not empty a box that was already filled in — but inside a container
   * `display: none` removes from the screen and from the accessibility tree
   * with it. Present in the markup is not the same as asked for.
   */
  it("keeps the address input out of sight rather than out of the page", () => {
    const hidden = html.slice(html.indexOf('<div class="hidden">'));

    expect(html).toContain('<div class="hidden">');
    expect(hidden).toContain('name="websiteUrl"');
    expect(hidden).toContain("Website address");
  });

  it("says nothing about a baseline, even when a note is supplied", () => {
    const withNote = render({ values: {}, websiteUrlNote: BASELINE_RESET_NOTE });

    // Not the bare word: `items-baseline` is a layout class on this very form.
    expect(withNote).not.toContain("comparison baseline");
  });
});

describe("a website worker's fields", () => {
  const html = render({
    kind: "website",
    values: {
      websiteUrl: "https://example.com/news",
      prompt: "Tell me what changed.",
    },
  });

  it("asks for the address, and fills in the one already stored", () => {
    expect(html).toContain("Website address");
    expect(html).toContain('value="https://example.com/news"');
  });

  it("asks what to do about a change, rather than for a prompt", () => {
    expect(html).toContain("When the page changes");
    expect(html).toContain("What should the AI do when this page changes?");
    expect(html).not.toContain("Describe what you want this Worker to do.");
  });

  /**
   * **Its instructions arrive finished.** A note telling this owner to add
   * their own details at the end would be advice about a field that has none
   * to add, and the shorter box is enough for one instruction.
   */
  it("offers no note about adding your own details, and no taller box", () => {
    expect(html).not.toContain('id="prompt-help"');
    expect(html).not.toContain("add your own details at the end of this field");
    expect(html).not.toContain('rows="10"');
  });

  it("keeps the schedule and status fields every worker has", () => {
    expect(html).toContain('name="frequency"');
    expect(html).toContain('name="status"');
    expect(html).toContain('name="name"');
    expect(html).toContain('name="description"');
  });

  it("shows a note about the address when one is given", () => {
    const withNote = render({
      kind: "website",
      values: {},
      websiteUrlNote: BASELINE_RESET_NOTE,
    });

    expect(withNote).toContain(
      "Changing the address resets the comparison baseline.",
    );
  });
});

/**
 * What the note is allowed to promise.
 *
 * The mechanism it describes is invisible — a row disappears and a later run
 * behaves differently — so the sentence is the only account of it anyone gets,
 * and each clause has to survive the cases it does not mention. A check that
 * fails writes no baseline. Saving the form fetches nothing. Nothing is
 * deleted except the comparison point.
 */
describe("what the note about changing an address says", () => {
  it("promises a baseline only once a check has succeeded", () => {
    expect(BASELINE_RESET_NOTE).toContain("next successful check");
  });

  it("names establishing a baseline as the alternative to reporting a change", () => {
    expect(BASELINE_RESET_NOTE).toContain(
      "establishes a new baseline instead of treating the new page as a detected change",
    );
  });

  it("says the runs already recorded stay", () => {
    expect(BASELINE_RESET_NOTE).toContain("Past runs are kept");
  });

  /**
   * The claims it must not make: a check that always works, history being
   * removed, a fetch or a model call caused by saving.
   */
  it.each([
    "The next check",
    "deleted",
    "removed",
    "immediately",
    "right away",
    "AI",
  ])("does not claim %o", (phrase) => {
    expect(BASELINE_RESET_NOTE).not.toContain(phrase);
  });
});

/**
 * What the schedule fields say about the clock they are read on.
 *
 * "In your timezone" was already here and did not prevent the thing it was
 * meant to prevent: an account starts on UTC, nothing on this form said so, and
 * a daily worker created by someone reading their own wall clock was scheduled
 * nine hours away from where they meant. The zone has to appear as a value, not
 * as a pronoun.
 */
describe("what the schedule says about the timezone", () => {
  it("names the account's zone next to the time field", () => {
    const html = render({ timezone: "Asia/Tokyo", values: { frequency: "daily" } });

    expect(html).toContain("Times use your account timezone: Asia/Tokyo.");
  });

  it("names UTC when that is what the account is on", () => {
    const html = render({ timezone: "UTC", values: { frequency: "daily" } });

    expect(html).toContain("Times use your account timezone: UTC.");
  });

  /** The blank-Run-at rule is unchanged; only the sentence around it grew. */
  it("still explains what leaving the time empty does", () => {
    const html = render({ timezone: "UTC", values: { frequency: "weekly" } });

    expect(html).toContain(
      "Leave empty to run at whatever time the worker was saved.",
    );
  });

  it.each(["prompt", "website"] as const)(
    "says the same thing for a %s worker",
    (kind) => {
      const html = render({
        kind,
        timezone: "Europe/Paris",
        values: { frequency: "daily", prompt: "x", websiteUrl: "https://e.com/" },
      });

      expect(html).toContain("Times use your account timezone: Europe/Paris.");
    },
  );

  /** A manual worker has no slot, so there is no time field to explain. */
  it("says nothing about times on a manual worker", () => {
    const html = render({ timezone: "UTC", values: { frequency: "manual" } });

    expect(html).not.toContain("Times use your account timezone");
  });

  /**
   * **Naming the zone was not enough on its own.** The sentence said which zone
   * the account is on and stopped there, leaving somebody who wanted a
   * different one with nowhere to go. The way out sits beside the fact.
   */
  it("says where the zone is changed", () => {
    const html = render({ timezone: "UTC", values: { frequency: "daily" } });

    expect(html).toContain("Change it in Settings");
    expect(html).toContain('href="/dashboard/settings"');
  });

  it("says where the zone is changed, in Japanese", () => {
    const html = render({
      language: "ja",
      timezone: "UTC",
      values: { frequency: "daily" },
    });

    expect(html).toContain("設定から変更できます");
    expect(html).toContain('href="/dashboard/settings"');
  });

  /** The way out belongs to the note, so it appears exactly where it does. */
  it("offers no settings link on a manual worker", () => {
    const html = render({ timezone: "UTC", values: { frequency: "manual" } });

    expect(html).not.toContain("Change it in Settings");
    expect(html).not.toContain('href="/dashboard/settings"');
  });

  /**
   * **It states the zone, it does not diagnose it.** A new account is on UTC
   * because that is the column's default, and the database cannot tell that
   * apart from somebody choosing UTC deliberately — so nothing here may call it
   * unset, missing, or wrong.
   */
  it.each([
    ["en", ["not set", "unset", "missing", "have not chosen"]],
    ["ja", ["未設定", "設定されていません", "初期値のまま"]],
  ] as const)("does not diagnose the zone in %s", (language, phrases) => {
    const said = `${t(language, "worker.field.timezoneNote")} ${t(
      language,
      "worker.field.timezoneSettingsLink",
    )}`;

    for (const phrase of phrases) {
      expect(said).not.toContain(phrase);
    }
  });
});

/**
 * What a website worker is told about its first check.
 *
 * **The run it describes is a success that looks like nothing happened.** No
 * model is asked and no email goes out, because there is no earlier state to
 * compare against — and somebody expecting a summary reads that as broken. It
 * came up in the production end-to-end check, which is why the form says it
 * beforehand.
 *
 * **Nothing about execution changed to make this true.** The note describes
 * what a first run already did.
 */
describe("what a website worker is told about the first check", () => {
  const note = (language: string) =>
    render({
      language,
      kind: "website",
      values: {},
      websiteUrlNote: t(language, "worker.create.websiteFirstRunNote"),
    });

  it("says the first check records the page and does not notify", () => {
    const html = note("en");

    expect(html).toContain("the first check records the page as it is now");
    expect(html).toContain("does not notify you");
  });

  it("says comparison starts from the check after it", () => {
    expect(note("en")).toContain(
      "Every check after that is compared with what was recorded",
    );
  });

  it("says all three things in Japanese", () => {
    const html = note("ja");

    expect(html).toContain("いまのページの状態を記録するだけ");
    expect(html).toContain("通知は送りません");
    expect(html).toContain("次回以降は記録した状態と比べて");
  });

  /**
   * **No internal vocabulary.** What the reader needs is the behaviour, not the
   * name of the row it is kept in.
   */
  it.each(["baseline", "snapshot", "Snapshot", "hash", "contentHash"])(
    "does not say %o",
    (word) => {
      expect(t("en", "worker.create.websiteFirstRunNote")).not.toContain(word);
      expect(t("ja", "worker.create.websiteFirstRunNote")).not.toContain(word);
    },
  );

  /** A prompt worker has no page to check, so it is told nothing about one. */
  it("is not shown to a prompt worker", () => {
    const html = render({
      values: {},
      websiteUrlNote: t("en", "worker.create.websiteFirstRunNote"),
    });

    expect(html).not.toContain("The first check records the page");
  });
});

/**
 * The same fields, asked for in Japanese.
 *
 * **What changes is the label, and nothing on either side of it.** The names
 * the form submits, the values already in it and the shape of the markup are
 * the parts a language must not reach — a form that renamed its own inputs
 * would save something different depending on who was looking at it.
 */
describe("a form in Japanese", () => {
  const html = render({
    language: "ja",
    values: { name: "宝塚市 パブリック・コメント", frequency: "weekly" },
  });

  it("labels each field", () => {
    expect(html).toContain("名前");
    expect(html).toContain("説明");
    expect(html).toContain("AI に頼むこと");
    expect(html).toContain("実行頻度");
    expect(html).toContain("ステータス");
  });

  it("names the cadences and the statuses", () => {
    expect(html).toContain("毎日");
    expect(html).toContain("毎週");
    expect(html).toContain("毎月");
    expect(html).toContain("手動");
    expect(html).toContain("稼働中");
    expect(html).toContain("一時停止");
    expect(html).toContain("下書き");
  });

  it("asks for a weekday in the word for weekdays", () => {
    expect(html).toContain("曜日");
    expect(html).toContain("保存した曜日と同じ");
    expect(html).toContain("月曜日");
  });

  it("asks for a date in the word for dates, without an English ordinal", () => {
    const monthly = render({ language: "ja", values: { frequency: "monthly" } });

    expect(monthly).toContain("日付");
    expect(monthly).toContain("保存した日と同じ");
    expect(monthly).toContain(">3日<");
    expect(monthly).not.toContain("3rd");
  });

  it("submits the same fields under the same names", () => {
    expect(html).toContain('name="name"');
    expect(html).toContain('name="description"');
    expect(html).toContain('name="prompt"');
    expect(html).toContain('name="frequency"');
    expect(html).toContain('name="status"');
    expect(html).toContain('value="active"');
    expect(html).toContain('value="weekly"');
  });

  it("leaves what was already typed exactly as it was", () => {
    expect(html).toContain("宝塚市 パブリック・コメント");
  });

  it("asks a website worker what to do about a change", () => {
    const website = render({ language: "ja", kind: "website", values: {} });

    expect(website).toContain("ページが変わったとき");
    expect(website).toContain("Web ページのアドレス");
    // A URL is not language: the example address is the same either way.
    expect(website).toContain("https://example.com/news");
  });

  it("names the account's zone in the note about times", () => {
    const scheduled = render({
      language: "ja",
      timezone: "Asia/Tokyo",
      values: { frequency: "daily" },
    });

    expect(scheduled).toContain("Asia/Tokyo");
    expect(scheduled).not.toContain("Times use your account timezone");
  });
});

/**
 * The same three promises, in Japanese.
 *
 * A translation is where this sentence is most likely to quietly weaken: every
 * clause describes a mechanism nobody can see, so a reader has only the words.
 */
describe("what the Japanese note about changing an address says", () => {
  it("promises a baseline only once a check has succeeded", () => {
    expect(BASELINE_RESET_NOTE_JA).toContain("次にチェックが成功した");
  });

  it("names establishing a baseline as the alternative to reporting a change", () => {
    expect(BASELINE_RESET_NOTE_JA).toContain(
      "「変更が検出された」として扱わず",
    );
    expect(BASELINE_RESET_NOTE_JA).toContain("新しい");
    expect(BASELINE_RESET_NOTE_JA).toContain("基準を作り直します");
  });

  it("says the runs already recorded stay", () => {
    expect(BASELINE_RESET_NOTE_JA).toContain("過去の実行履歴はそのまま残ります");
  });

  /**
   * The claims it must not make, in the words a Japanese reader would take
   * them from: a check that always works, history being removed, a fetch or a
   * model call caused by saving, or nothing happening at all.
   */
  it.each([
    "次回のチェック",
    "削除",
    "すぐに",
    "直ちに",
    "AI",
    "変更なし",
  ])("does not claim %o", (phrase) => {
    expect(BASELINE_RESET_NOTE_JA).not.toContain(phrase);
  });

  it("is shown on a Japanese website form, and only there", () => {
    const website = render({
      language: "ja",
      kind: "website",
      values: {},
      websiteUrlNote: BASELINE_RESET_NOTE_JA,
    });
    const prompt = render({
      language: "ja",
      values: {},
      websiteUrlNote: BASELINE_RESET_NOTE_JA,
    });

    expect(website).toContain("比較の基準はリセットされます");
    expect(prompt).not.toContain("比較の基準");
  });
});

/**
 * The one control on this form that reaches outside AutoOps.
 *
 * **What it says depends on the kind, because the event does.** A website
 * worker emails when the page moves — not on every check — and a prompt worker
 * emails when its run finishes; the shared failure line is what makes the
 * checkbox mean the same thing about a failure either way.
 *
 * **It is a checkbox, so it submits nothing when it is not ticked**, which is
 * what "off by default" looks like on the wire — see `readWorkerForm`.
 */
describe("the email notification setting", () => {
  it("is offered on both kinds, unticked unless the worker asked for it", () => {
    const prompt = render({ values: {} });
    const website = render({ kind: "website", values: {} });

    for (const html of [prompt, website]) {
      expect(html).toContain('name="emailNotificationsEnabled"');
      expect(html).toContain('type="checkbox"');
      expect(html).toContain("Email notifications");
      expect(html).not.toContain("checked");
    }
  });

  it("is ticked for a worker that has it on", () => {
    const html = render({ values: { emailNotificationsEnabled: true } });

    expect(html).toContain("checked");
  });

  it("says what a website worker sends about", () => {
    const html = render({ kind: "website", values: {} });

    expect(html).toContain("Email me when this page changes.");
    expect(html).toContain("You will also be notified if the run fails.");
    expect(html).not.toContain("Email me when this worker finishes.");
  });

  it("says what a prompt worker sends about", () => {
    const html = render({ values: {} });

    expect(html).toContain("Email me when this worker finishes.");
    expect(html).toContain("You will also be notified if the run fails.");
    expect(html).not.toContain("Email me when this page changes.");
  });

  it("says both in Japanese", () => {
    const website = render({ language: "ja", kind: "website", values: {} });
    const prompt = render({ language: "ja", values: {} });

    expect(website).toContain("メール通知");
    expect(website).toContain(
      "このページの変更を検出したときにメールで通知します。",
    );
    expect(prompt).toContain(
      "この Worker の実行が完了したときにメールで通知します。",
    );
    expect(prompt).toContain("実行に失敗した場合も通知します。");
  });

  /** There is no address on this form, and adding one would change nothing. */
  it("asks for no recipient", () => {
    const html = render({ values: {} });

    expect(html).not.toContain('name="email"');
    expect(html).not.toContain('name="notificationEmail"');
    expect(html).not.toContain('type="email"');
  });
});

/**
 * A discovery worker's fields, and the promises the copy beside them makes.
 *
 * **The words are the subject as much as the boxes are.** What Koqentra knows
 * about what it has offered before, what it does when fewer things match, and
 * where it stops and the person starts are all decided by the run — and a form
 * that described any of them differently would be teaching somebody to expect
 * something that does not happen.
 */
describe("a discovery worker's fields", () => {
  const html = render({ values: {}, kind: "discovery" });
  const ja = render({ values: {}, kind: "discovery", language: "ja" });

  it("asks what to look for", () => {
    expect(html).toContain(">What to look for<");
    expect(html).toContain('id="discoveryQuery"');
    expect(ja).toContain(">探したい内容<");
  });

  it("asks how many to recommend, starting at five", () => {
    expect(html).toContain(">How many to recommend<");
    expect(html).toContain('id="discoveryMaxResults"');
    expect(html).toContain('value="5"');
    expect(html).toContain('min="1"');
    expect(html).toContain('max="10"');
  });

  /**
   * **One provider exists, so there is nothing to choose between.** The field
   * is still submitted, because the server reads it and because a second
   * provider should arrive as an option rather than as a new field.
   */
  it("submits the source without asking about it", () => {
    expect(html).toContain('name="discoverySource"');
    expect(html).toContain('value="youtube"');
    expect(html).toContain('type="hidden"');
    // Nothing on the form names the service or claims anything about a key.
    expect(html).not.toContain(">YouTube<");
    expect(html.toLowerCase()).not.toContain("api key");
  });

  it("asks how to choose rather than what to ask", () => {
    expect(html).toContain(">How to choose<");
    expect(ja).toContain(">AI への選び方の指示<");
  });

  /**
   * **Three fields and no more.** Saying so on the form is what keeps somebody
   * from writing an instruction about how well made something is.
   */
  it("says what the AI can actually see", () => {
    expect(html).toContain(
      "The AI sees each item&#x27;s title, who published it and when",
    );
    expect(ja).toContain("AI が見るのはタイトル・投稿者・公開日だけです");
  });

  /** The existing cadence control, reused rather than reinvented. */
  it("reuses the frequency control", () => {
    expect(html).toContain('name="frequency"');
    expect(html).toContain(">Daily<");
  });

  /**
   * **Kept and hidden, not removed.** An unmounted field forgets what was typed
   * in it, and somebody comparing the kinds should not lose an address by
   * looking at the other one.
   */
  it("keeps the website address out of sight rather than dropping it", () => {
    expect(html).toContain('id="websiteUrl"');
    expect(html).toContain('class="hidden"');
    // The search, by contrast, is the one on screen for this kind.
    expect(html).toContain('id="discoveryQuery"');
  });
});

/**
 * What the copy promises, in both languages.
 *
 * Each of these is a sentence the run has to be able to stand behind.
 */
describe("what a discovery form says it does", () => {
  const en = render({ values: {}, kind: "discovery" });
  const ja = render({ values: {}, kind: "discovery", language: "ja" });

  /**
   * **Koqentra knows what it has recommended, and nothing wider.** Not what has
   * been watched, not what is new to the world, not what somebody saw
   * elsewhere — so the sentence says exactly that and no more.
   */
  it("says previously recommended items are excluded", () => {
    expect(en).toContain("Previously recommended items are excluded.");
    expect(ja).toContain("前におすすめしたものは除きます。");
  });

  it.each([
    ["新しいものだけ", ja],
    ["未視聴", ja],
    ["まだ見ていない", ja],
    ["only new", en],
    ["never seen", en],
    ["unwatched", en],
  ])("does not claim %o", (overclaim, html) => {
    expect(html).not.toContain(overclaim);
  });

  it("says one recommendation per creator at most", () => {
    expect(en).toContain(
      "At most one recommendation is selected from the same creator.",
    );
    expect(ja).toContain("同じ投稿者からは1件まで選びます。");
  });

  /** A ceiling rather than a promise: nothing pads the list out. */
  it("says the list may come back shorter than asked for", () => {
    expect(en).toContain("Koqentra may return fewer than the requested number");
    expect(ja).toContain("指定した件数より少なくなることがあります");
  });

  it.each([
    ["必ず5件", ja],
    ["always 5", en],
    ["exactly 5", en],
  ])("does not promise a fixed count with %o", (promise, html) => {
    expect(html).not.toContain(promise);
  });

  /**
   * **Nothing on this path acts on what it finds.** A form that implied
   * otherwise would be describing a product that does not exist.
   */
  it.each([
    ["自動フォロー", ja],
    ["自動いいね", ja],
    ["自動投稿", ja],
    ["自動視聴", ja],
    ["auto-follow", en],
    ["automatically like", en],
    ["automatically post", en],
    ["automatically comment", en],
  ])("never offers %o", (action, html) => {
    expect(html).not.toContain(action);
  });
});

/**
 * The other two kinds, unchanged by the third arriving.
 *
 * The instruction box is labelled per kind now; these fix that the two labels
 * that already existed still read the way they did.
 */
describe("the other kinds are unchanged", () => {
  /**
   * **The search box is kept and hidden, not removed**, exactly as the address
   * box already was: somebody who types a search, looks at another kind and
   * comes back should find it still there. What is genuinely absent is the
   * source and the count, which belong to no other kind.
   */
  it("still asks a prompt worker what to ask the AI", () => {
    const html = render({ values: {} });

    expect(html).toContain(">What to ask the AI<");
    expect(html).not.toContain('name="discoverySource"');
    expect(html).not.toContain('id="discoveryMaxResults"');
  });

  it("still asks a website worker what to do when the page changes", () => {
    const html = render({ values: {}, kind: "website" });

    expect(html).toContain(">When the page changes<");
    expect(html).not.toContain('name="discoverySource"');
    expect(html).not.toContain('id="discoveryMaxResults"');
  });
});

/**
 * The email switch on a plan that lets one worker email.
 *
 * **Said beside the switch, and only on that plan.** The offer to move email
 * appears only after a save was refused because another worker has it — it is
 * the owner's explicit yes, never something ticked for them.
 */
describe("the email switch on a one-worker plan", () => {
  it("says email is for one worker on that plan", () => {
    const html = render({ values: {}, emailEntitlement: "one-worker" });

    expect(html).toContain("email notifications are available for one worker");
  });

  it.each(["all-workers", "none", undefined] as const)(
    "says nothing about it for %s",
    (emailEntitlement) => {
      const html = render({ values: {}, emailEntitlement });

      expect(html).not.toContain("available for one worker");
    },
  );

  it("offers no move until a save was refused", () => {
    const html = render({ values: {}, emailEntitlement: "one-worker" });

    expect(html).not.toContain('name="emailSwitchConfirmed"');
  });

  it("offers the move, unticked, with the refusal beside it", () => {
    const html = render({
      values: { emailNotificationsEnabled: true },
      emailEntitlement: "one-worker",
      errors: { emailNotificationsEnabled: "MORNING-BRIEF-HAS-EMAIL" },
    });

    expect(html).toContain("MORNING-BRIEF-HAS-EMAIL");
    expect(html).toContain('name="emailSwitchConfirmed"');
    expect(html).not.toMatch(/name="emailSwitchConfirmed"[^>]*checked/);
  });
});

/**
 * What the edit form says the email switch showed when it was opened.
 *
 * **Edit form only, and kept from the first render.** A new worker has nothing
 * to compare with; a form shown again after a refused save still carries the
 * value it was opened with, so a confirmed move is still read as a move.
 */
describe("the email switch as the form was opened", () => {
  it("is not sent by a form that does not track it", () => {
    expect(render({ values: { emailNotificationsEnabled: true } })).not.toContain(
      'name="emailNotificationsEnabledInitial"',
    );
  });

  it.each([
    [true, "true"],
    [false, "false"],
    [undefined, "false"],
  ])("sends the stored switch (%o) as %s on first render", (stored, sent) => {
    const html = render({ values: { emailNotificationsEnabled: stored }, trackEmailIntent: true });

    expect(html).toContain(`name="emailNotificationsEnabledInitial" value="${sent}"`);
  });

  it("keeps the first-render value when the form is shown again with what was submitted", () => {
    const html = render({
      values: { emailNotificationsEnabled: true, emailNotificationsEnabledInitial: false },
      trackEmailIntent: true,
    });

    expect(html).toContain('name="emailNotificationsEnabledInitial" value="false"');
  });
});

/**
 * What a website worker waits for.
 *
 * **Optional, and only on a website worker.** Empty keeps the worker telling
 * every change; the box says so beside it.
 */
describe("the target condition box", () => {
  it("is offered for a website worker, with what it does said beside it", () => {
    const html = render({ values: {}, kind: "website", language: "ja" });

    expect(html).toContain('name="targetCondition"');
    expect(html).toContain("通知したい変化");
    expect(html).toContain("空欄の場合は、ページに変化があれば従来どおり通知します。");
  });

  it("shows the condition already saved", () => {
    const html = render({
      values: { targetCondition: "A room opens for May 2" },
      kind: "website",
    });

    expect(html).toContain("A room opens for May 2");
  });

  it.each(["prompt", "discovery"] as const)("is not offered for a %s worker", (kind) => {
    expect(render({ values: {}, kind })).not.toContain('name="targetCondition"');
  });

  it("shows a refusal beside the box", () => {
    const html = render({
      values: {},
      kind: "website",
      errors: { targetCondition: "TOO-LONG-CONDITION" },
    });

    expect(html).toContain("TOO-LONG-CONDITION");
  });
});

/**
 * The interval cadences, and what checking more often costs.
 *
 * The allowance note is a website worker's: its checks are free and only a
 * change spends. Said for a prompt worker, which spends on every run, the same
 * sentence would be false.
 */
describe("interval cadences in the form", () => {
  it.each(["en", "ja"])("offers both intervals in %s", (language) => {
    const html = render({ kind: "website", language, values: {} });

    expect(html).toContain('value="every-3-hours"');
    expect(html).toContain('value="every-6-hours"');
    expect(html).toContain(t(language, "worker.frequency.every3Hours"));
    expect(html).toContain(t(language, "worker.frequency.every6Hours"));
    expect(html).not.toContain('value="hourly"');
  });

  it("calls the time a starting time for an interval, and says checks may be late", () => {
    const html = render({ kind: "website", values: { frequency: "every-3-hours" } });

    expect(html).toContain(t("en", "worker.field.intervalRunAt"));
    expect(html).toContain(t("en", "worker.field.intervalNote"));
    expect(html).not.toContain(t("en", "worker.field.runAt"));
    expect(html).not.toContain("Leave empty to run");
  });

  it("keeps the daily time field as it was", () => {
    const html = render({ kind: "website", values: { frequency: "daily" } });

    expect(html).toContain(t("en", "worker.field.runAt"));
    expect(html).not.toContain(t("en", "worker.field.intervalNote"));
  });

  it.each(["en", "ja"])("tells a website worker what checking more often costs, in %s", (language) => {
    const html = render({ kind: "website", language, values: {} });

    expect(html).toContain(t(language, "worker.field.frequencyAllowanceNote"));
  });

  it("does not tell a prompt worker its checks are free", () => {
    const html = render({ kind: "prompt", values: {} });

    expect(html).not.toContain(t("en", "worker.field.frequencyAllowanceNote"));
  });

  /** It says a change spends and an unchanged check does not — never "every check". */
  it("states the allowance rule as change-driven, not per check", () => {
    const en = t("en", "worker.field.frequencyAllowanceNote");
    const ja = t("ja", "worker.field.frequencyAllowanceNote");

    expect(en).toContain("changes a lot");
    expect(en).toContain("finds no change uses none");
    expect(en).not.toMatch(/every check|each check uses|always/i);
    expect(ja).toContain("変更がない確認ではAI利用枠は消費しません");
    expect(ja).not.toMatch(/確認するたび|毎回|必ず/);
  });

  it("shows a refused frequency and a missing starting time beside their fields", () => {
    const html = render({
      kind: "website",
      values: { frequency: "every-6-hours" },
      errors: { frequency: "FREQ-ERR", runAt: "RUNAT-ERR" },
    });

    expect(html).toContain("FREQ-ERR");
    expect(html).toContain("RUNAT-ERR");
  });
});

/**
 * The email switch, shared by the generic forms and the watch templates.
 *
 * A template names it in its own words; the field it submits, the one-worker
 * note and the confirmation a refused switch asks for are the same.
 */
describe("the shared email switch", () => {
  const field = (props: Partial<Parameters<typeof EmailNotificationField>[0]> = {}) =>
    renderToStaticMarkup(
      <EmailNotificationField language="ja" values={{}} website {...props} />,
    );

  it("takes a form's own label and still submits the same field", () => {
    const html = field({ label: "TEMPLATE-LABEL" });

    expect(html).toContain("TEMPLATE-LABEL");
    expect(html).toContain('name="emailNotificationsEnabled"');
    expect(html).not.toContain(t("ja", "worker.field.emailNotifications"));
  });

  it("explains the one-worker plan and asks to confirm a refused switch", () => {
    const html = field({
      emailEntitlement: "one-worker",
      errors: { emailNotificationsEnabled: "SWITCH-REFUSED" },
    });

    expect(html).toContain(t("ja", "worker.field.emailOneWorker"));
    expect(html).toContain("SWITCH-REFUSED");
    expect(html).toContain('name="emailSwitchConfirmed"');
  });
});


describe("what a hire form says about a condition's first check", () => {
  const NOTE = t("en", "condition.create.note");
  const escaped = (s: string) => renderToStaticMarkup(<>{s}</>);

  it("the hire form says it uses AI processing and guarantees nothing", () => {
    const html = render({ kind: "website", values: {}, pagePreview: true });

    expect(html).toContain(escaped(NOTE));
    expect(NOTE).toContain("one unit of AI processing");
    expect(NOTE).toContain("is not guaranteed");
  });

  it("in Japanese", () => {
    const html = render({ language: "ja", kind: "website", values: {}, pagePreview: true });

    expect(html).toContain(escaped(t("ja", "condition.create.note")));
  });

  it("an edit form does not, since an existing worker keeps its behaviour", () => {
    expect(render({ kind: "website", values: {} })).not.toContain(escaped(NOTE));
  });

  it("a prompt worker's form does not", () => {
    expect(render({ kind: "prompt", values: {}, pagePreview: true })).not.toContain(escaped(NOTE));
  });
});
