import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { t } from "@/lib/i18n";

/**
 * The screen signing in lands on.
 *
 * **What is fixed here is mostly what it is not.** `/dashboard` used to be the
 * workers list, and the product opened on Creator — so somebody arrived mid-task
 * on a screen full of controls. This page lists no worker, edits nothing, sells
 * nothing and starts nothing; several tests below assert those absences, which is
 * the point of the separation.
 *
 * **The plan it names has to be a plan the account has.** An ended subscription
 * leaves its plan in the row, and naming that would be the defect the plans page
 * was fixed for — twice over here, because this is the first screen somebody sees.
 */

const mocks = vi.hoisted(() => ({
  requireUserId: vi.fn(),
  getUsageSnapshot: vi.fn(),
  readPricingView: vi.fn(),
  readActiveWorkerLimit: vi.fn(),
  listRecentRuns: vi.fn(),
  getUserTimezone: vi.fn(),
  getUserLanguage: vi.fn(),
  getDocumentLanguage: vi.fn(),
  readEmailSelectionNeeded: vi.fn(),
}));

vi.mock("@/lib/notification-worker", () => ({
  readEmailSelectionNeeded: mocks.readEmailSelectionNeeded,
}));

vi.mock("@/auth", () => ({ auth: vi.fn(), signIn: vi.fn(), signOut: vi.fn() }));
vi.mock("@/lib/session", () => ({ requireUserId: mocks.requireUserId }));
vi.mock("@/lib/usage/snapshot", () => ({
  getUsageSnapshot: mocks.getUsageSnapshot,
}));
vi.mock("@/lib/billing/pricing", () => ({
  readPricingView: mocks.readPricingView,
}));
// **The number an activation is refused at.** Stood in for so the page can be
// asked which of the two allowances it shows; what it resolves is settled in
// `lib/entitlements/active-worker-limit.test.ts`.
vi.mock("@/lib/entitlements/active-worker-limit", () => ({
  readActiveWorkerLimit: mocks.readActiveWorkerLimit,
}));
vi.mock("@/lib/runs", () => ({ listRecentRuns: mocks.listRecentRuns }));
vi.mock("@/lib/users", () => ({
  getUserTimezone: mocks.getUserTimezone,
  getUserLanguage: mocks.getUserLanguage,
}));
vi.mock("@/lib/i18n/server", () => ({
  getDocumentLanguage: mocks.getDocumentLanguage,
}));
vi.mock("@/components/dashboard-nav", () => ({ DashboardNav: () => null }));

const HomePage = (await import("@/app/dashboard/page")).default;
const { generateMetadata } = await import("@/app/dashboard/page");

const USER = "116614511017733764020";
const EMAIL = "someone@example.invalid";

/** What the usage snapshot says about an account that has done a little. */
function snapshot(overrides: Record<string, unknown> = {}) {
  return {
    periodStart: new Date("2026-09-01T00:00:00.000Z"),
    periodEnd: new Date("2026-10-01T00:00:00.000Z"),
    planBaseline: "lite",
    partialPeriod: false,
    counters: [
      { kind: "aiProcessing", used: 12, limit: 30, percent: 40, status: "normal" },
      { kind: "manualRun", used: 3, limit: 20, percent: 15, status: "normal" },
    ],
    activeWorkers: 1,
    // **Deliberately not Lite's number.** The snapshot reports what its counters
    // were compared against; the page must show what the quota refuses on, and
    // these two disagreeing is exactly the defect being fixed.
    activeWorkerLimit: 10,
    ...overrides,
  };
}

/** What the pricing read model says about a bought plan in force. */
function current(overrides: Record<string, unknown> = {}) {
  return {
    kind: "on-plan",
    plan: "lite",
    state: "active",
    purchased: true,
    entitled: true,
    ...overrides,
  };
}

function run(overrides: Record<string, unknown> = {}) {
  return {
    id: "run-1",
    status: "success",
    startedAt: new Date("2026-09-27T06:00:00.000Z"),
    output: "",
    routineName: "Morning digest",
    routineKind: "prompt",
    ...overrides,
  };
}

const render = async () => renderToStaticMarkup(await HomePage());

beforeEach(() => {
  mocks.requireUserId.mockReset().mockResolvedValue(USER);
  mocks.readEmailSelectionNeeded.mockReset().mockResolvedValue(false);
  mocks.getUsageSnapshot.mockReset().mockResolvedValue(snapshot());
  // Lite's own allowance, which is what the quota refuses on for this account.
  mocks.readActiveWorkerLimit.mockReset().mockResolvedValue(2);
  mocks.readPricingView
    .mockReset()
    .mockResolvedValue({ current: current(), activeWorkers: 1, plans: [] });
  mocks.listRecentRuns.mockReset().mockResolvedValue([]);
  mocks.getUserTimezone.mockReset().mockResolvedValue("Asia/Tokyo");
  mocks.getUserLanguage.mockReset().mockResolvedValue("en");
  mocks.getDocumentLanguage.mockReset().mockResolvedValue("en");
});

describe("what the home screen is", () => {
  it("greets the reader and says what the screen is for", async () => {
    const html = await render();

    expect(html).toContain(t("en", "dashboard.home.welcome"));
    expect(html).toContain(t("en", "dashboard.home.subtitle"));
  });

  it("is titled as the home screen", async () => {
    expect((await generateMetadata()).title).toBe("Home — Koqentra");
  });

  it("is titled in the language the page is in", async () => {
    mocks.getDocumentLanguage.mockResolvedValue("ja");

    expect((await generateMetadata()).title).toBe("ホーム — Koqentra");
  });

  it("speaks the account's language", async () => {
    mocks.getUserLanguage.mockResolvedValue("ja");

    const html = await render();

    expect(html).toContain(t("ja", "dashboard.home.welcome"));
    expect(html).toContain(t("ja", "dashboard.home.subtitle"));
  });

  it("authenticates without provisioning a row", async () => {
    await render();

    expect(mocks.requireUserId).toHaveBeenCalledTimes(1);
  });

  /** A server component: there is no selection to hold and no form to submit. */
  it("is not a client component", async () => {
    const { readFileSync } = await import("node:fs");

    expect(readFileSync("app/dashboard/page.tsx", "utf8")).not.toContain(
      '"use client"',
    );
  });
});

/**
 * **It is not the workers list any more.** That screen moved to its own route;
 * leaving any of it here would be two places showing the same thing.
 */
describe("what the home screen is not", () => {
  it("lists no worker", async () => {
    const html = await render();

    expect(html).not.toContain(t("en", "dashboard.workers"));
    expect(html).not.toContain(t("en", "dashboard.hireFirstWorker"));
    expect(html).not.toContain("Morning digest");
  });

  it("offers no worker controls", async () => {
    const html = await render();

    for (const forbidden of ["Run", "Pause", "Delete", "Edit"]) {
      expect(html, `offers ${forbidden}`).not.toContain(`>${forbidden}<`);
    }
  });

  it("holds no Creator editor and no analysis form", async () => {
    const html = await render();

    expect(html).not.toContain("<form");
    expect(html).not.toContain("<textarea");
    expect(html).not.toContain('type="checkbox"');
  });

  it("sells nothing", async () => {
    const html = await render();

    expect(html).not.toContain("780");
    expect(html).not.toContain("Choose Lite");
    expect(html).not.toContain(t("en", "pricing.cta.comingSoon"));
  });

  it("imports nothing that could write", async () => {
    const { readFileSync } = await import("node:fs");
    const source = readFileSync("app/dashboard/page.tsx", "utf8")
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/\/\/[^\n]*/g, "");

    for (const forbidden of [
      "prisma",
      "requireProvisionedUserId",
      "startCheckout",
      "openOrGetUsagePeriod",
      "consumeUsage",
      "recordAIExecution",
      "new Stripe",
      "fetch(",
      "revalidatePath",
      "redirect(",
    ]) {
      expect(source, `uses ${forbidden}`).not.toContain(forbidden);
    }
  });
});

/** The first anchor in the page with this exact text, or null. */
function anchorFor(html: string, text: string): string | null {
  for (const match of html.matchAll(/<a\b[^>]*>([\s\S]*?)<\/a>/g)) {
    if (match[1].replace(/<[^>]*>/g, "") === text) {
      return match[0];
    }
  }
  return null;
}

/**
 * **Web monitoring leads, as it does on the landing page** (Phase 4-A-4). The
 * primary button starts a watch; the second opens the list; Creator is not
 * offered here — it is reached from Settings.
 */
describe("what it offers to do", () => {
  it("starts a new watch on the creation screen, as the primary button", async () => {
    const html = await render();
    const start = anchorFor(html, t("en", "dashboard.home.startWatch"));

    expect(start).toContain('href="/dashboard/new"');
    // The primary variant carries no outline class; the second button does.
    expect(start).not.toContain("border-border");
  });

  it("opens the list of monitors and tasks as the second button", async () => {
    const html = await render();
    const list = anchorFor(html, t("en", "dashboard.home.viewList"));

    expect(list).toContain('href="/dashboard/workers"');
    expect(html.indexOf(t("en", "dashboard.home.startWatch"))).toBeLessThan(
      html.indexOf(t("en", "dashboard.home.viewList")),
    );
  });

  it("offers no Creator", async () => {
    for (const language of ["en", "ja"] as const) {
      mocks.getUserLanguage.mockResolvedValue(language);
      const html = await render();

      expect(html).not.toContain('href="/creator');
      expect(html).not.toMatch(/Creator/);
      expect(html).not.toContain(t(language, "nav.creator"));
    }
  });

  it("goes only to screens that exist already", async () => {
    mocks.listRecentRuns.mockResolvedValue([run({ id: "run-9" })]);
    const html = await render();
    const hrefs = new Set([...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1]));

    expect([...hrefs].sort()).toEqual([
      "/dashboard/billing",
      "/dashboard/new",
      "/dashboard/runs/run-9",
      "/dashboard/workers",
    ]);
  });

  it("says both in Japanese", async () => {
    mocks.getUserLanguage.mockResolvedValue("ja");

    const html = await render();

    expect(html).toContain("新しい監視を始める");
    expect(html).toContain("監視・作業一覧を見る");
    expect(html).toContain("気になるページの変化を、Koqentraに任せましょう。");
  });

  /**
   * **"Active tasks", not "active monitors".** The count includes every active
   * worker, web monitoring or not, so the label does not call them monitors;
   * and AI processing keeps its own name, apart from page checks.
   */
  it("names the counters without calling every worker a monitor", async () => {
    mocks.getUserLanguage.mockResolvedValue("ja");

    const html = await render();

    expect(html).toContain("稼働中の作業数");
    expect(html).toContain("AI処理");
    expect(html).not.toContain("稼働中の監視");
    expect(html).not.toContain("ページ確認");
  });
});

describe("the plan card", () => {
  it("links to the plans page", async () => {
    const html = await render();

    expect(anchorFor(html, t("en", "dashboard.home.viewPlans"))).toContain(
      'href="/dashboard/billing"',
    );
  });

  it.each([
    ["an entitled Lite plan", current(), "Lite"],
    ["an ended subscription", current({ entitled: false }), t("en", "dashboard.home.noPlan")],
  ])("still names %s as before", async (_name, plan, label) => {
    mocks.readPricingView.mockResolvedValue({ current: plan, activeWorkers: 1, plans: [] });

    const html = await render();

    expect(html).toContain(label);
    expect(html).toContain('href="/dashboard/billing"');
  });
});

/**
 * Six ways into the creation screen. **Links, never actions**: nothing here is
 * a form, and every card goes to a route that exists.
 */
describe("what to watch", () => {
  const ids = ["hotel", "restock", "price", "careers", "municipal", "other"] as const;

  it.each(["en", "ja"] as const)("shows the six use cases in order in %s", async (language) => {
    mocks.getUserLanguage.mockResolvedValue(language);
    const html = await render();

    expect(html).toContain(t(language, "dashboard.home.useCases.heading"));
    let last = -1;
    for (const id of ids) {
      const title = t(language, `dashboard.home.useCases.${id}.title`);
      const at = html.indexOf(title);
      expect(at, id).toBeGreaterThan(last);
      expect(html).toContain(t(language, `dashboard.home.useCases.${id}.description`));
      last = at;
    }
  });

  it("sends every card to the creation screen, which exists", async () => {
    const { existsSync } = await import("node:fs");
    const html = await render();
    const cards = [...html.matchAll(/<a\b[^>]*data-use-case="([a-z]+)"[^>]*>/g)];

    expect(cards.map((m) => m[1])).toEqual([...ids]);
    for (const [anchor] of cards) {
      expect(anchor).toContain('href="/dashboard/new"');
    }
    expect(existsSync("app/dashboard/new/page.tsx")).toBe(true);
  });

  it("uses the PO's words in Japanese", async () => {
    mocks.getUserLanguage.mockResolvedValue("ja");
    const html = await render();

    for (const text of [
      "何を監視しますか？",
      "ホテルの空室", "希望日の空室を確認",
      "商品の再入荷", "欲しい商品の在庫を確認",
      "価格変動", "気になる商品の価格を確認",
      "求人・募集", "新しい募集情報を確認",
      "補助金・自治体情報", "新しいお知らせを確認",
      "その他のWebページ", "指定した条件に関係する変化を確認",
    ]) {
      expect(html).toContain(text);
    }
  });
});

describe("the three numbers", () => {
  /**
   * **The allowance shown is the one that refuses.** A usage snapshot reports
   * what its counters were compared against, which for an account whose billing
   * period is not a calendar month used to be beta's ten — while the quota
   * stopped the same account at two. The page reads the enforced number.
   */
  it("counts active workers against the limit the quota enforces", async () => {
    const html = await render();

    expect(html).toContain(t("en", "dashboard.home.activeWorkers"));
    expect(html).toContain("1 / 2");
  });

  it("does not show the snapshot's comparison figure", async () => {
    const html = await render();

    expect(html).not.toContain("1 / 10");
  });

  it("asks the enforcement helper about this account", async () => {
    await render();

    expect(mocks.readActiveWorkerLimit).toHaveBeenCalledWith(
      USER,
      expect.any(Date),
    );
  });

  it.each([
    [2, "1 / 2"],
    [8, "1 / 8"],
    [15, "1 / 15"],
    [10, "1 / 10"],
  ])("shows an enforced limit of %i", async (limit, expected) => {
    mocks.readActiveWorkerLimit.mockResolvedValue(limit);

    expect(await render()).toContain(expected);
  });

  it("reads the count from the usage snapshot for this account", async () => {
    await render();

    expect(mocks.getUsageSnapshot).toHaveBeenCalledWith(USER, expect.any(Date));
  });

  it("shows the AI runs counter against its limit", async () => {
    const html = await render();

    expect(html).toContain(t("en", "dashboard.home.aiRuns"));
    expect(html).toContain("12 / 30");
  });

  /**
   * **Zero, not nothing.** A month with no counters is an account that has done
   * nothing observable, not an account with no allowance — so the limit comes
   * from the plan the snapshot was compared against.
   */
  it("shows zero against the plan's allowance when nothing was counted", async () => {
    mocks.getUsageSnapshot.mockResolvedValue(
      snapshot({ counters: null, planBaseline: "lite" }),
    );

    expect(await render()).toContain("0 / 30");
  });

  it("uses the baseline plan's allowance, whichever it is", async () => {
    mocks.getUsageSnapshot.mockResolvedValue(
      snapshot({ counters: null, planBaseline: "standard" }),
    );

    expect(await render()).toContain("0 / 60");
  });

  /**
   * **The stored counter's limit wins over the baseline's.** A period was opened
   * with the allowance its plan had at the time, and that is the number the
   * account was measured against inside it.
   */
  it.each([
    ["lite", 30],
    ["standard", 150],
    ["pro", 300],
  ])("shows a %s period's own AI allowance", async (plan, limit) => {
    mocks.getUsageSnapshot.mockResolvedValue(
      snapshot({
        planBaseline: plan,
        counters: [
          { kind: "aiProcessing", used: 4, limit, percent: 0, status: "normal" },
        ],
      }),
    );

    expect(await render()).toContain(`4 / ${limit}`);
  });

  /** A paid account that has used something shows what it used, not zero. */
  it("shows a used figure that is not zero", async () => {
    mocks.getUsageSnapshot.mockResolvedValue(
      snapshot({
        counters: [
          { kind: "aiProcessing", used: 17, limit: 30, percent: 57, status: "normal" },
        ],
      }),
    );

    const html = await render();

    expect(html).toContain("17 / 30");
    expect(html).not.toContain("0 / 30");
  });

  /**
   * **It never says "this month".** The counters cover the account's current
   * usage period, which begins when the account first used something in it — so a
   * number presented as a monthly total would be wrong for every account whose
   * period started late. The caption says what it is measured over.
   */
  it.each([true, false])(
    "says what the number is measured over (partial: %s)",
    async (partialPeriod) => {
      mocks.getUsageSnapshot.mockResolvedValue(snapshot({ partialPeriod }));

      const html = await render();

      expect(html).toContain(t("en", "dashboard.home.currentUsagePeriod"));
      expect(html).not.toContain("this month");
    },
  );

  it("says the caption in Japanese too", async () => {
    mocks.getUserLanguage.mockResolvedValue("ja");

    expect(await render()).toContain(
      t("ja", "dashboard.home.currentUsagePeriod"),
    );
  });
});

/**
 * The plan.
 *
 * **Entitlement decides, not history.** This is the first screen somebody sees,
 * and telling them they are on a plan whose subscription has ended is the defect
 * the plans page was fixed for.
 */
describe("the plan it names", () => {
  it("reads it for this account", async () => {
    await render();

    expect(mocks.readPricingView).toHaveBeenCalledWith(USER);
  });

  it.each([
    ["lite", "Lite"],
    ["standard", "Standard"],
    ["pro", "Pro"],
  ])("names a bought %s as %s", async (plan, label) => {
    mocks.readPricingView.mockResolvedValue({
      current: current({ plan }),
      activeWorkers: 1,
      plans: [],
    });

    const html = await render();

    expect(html).toContain(t("en", "dashboard.home.currentPlan"));
    expect(html).toContain(label);
  });

  it("names the granted Closed Beta allowance", async () => {
    mocks.readPricingView.mockResolvedValue({
      current: current({ plan: "beta", purchased: false }),
      activeWorkers: 1,
      plans: [],
    });

    expect(await render()).toContain("Beta");
  });

  it("names a running trial", async () => {
    mocks.readPricingView.mockResolvedValue({
      current: current({ plan: "trial", state: "trialing", purchased: false }),
      activeWorkers: 1,
      plans: [],
    });

    expect(await render()).toContain("Trial");
  });

  /** The defect this guards: a plan that entitles nothing is not a plan. */
  it.each(["inactive", "expired", "trial_expired"])(
    "says no plan for a historical plan in %s",
    async (state) => {
      mocks.readPricingView.mockResolvedValue({
        current: current({ state, entitled: false }),
        activeWorkers: 1,
        plans: [],
      });

      const html = await render();

      expect(html).toContain(t("en", "dashboard.home.noPlan"));
      expect(html).not.toContain("Lite");
    },
  );

  /**
   * **A subscription that has ended does not go on lending its allowance.** The
   * snapshot stops resolving the paid window once the entitlement lapses, and the
   * enforced limit falls back with it — so the numbers beside "No plan" are the
   * ones that would actually be applied.
   */
  it("shows the fallen-back allowances alongside no plan", async () => {
    mocks.readPricingView.mockResolvedValue({
      current: current({ state: "inactive", entitled: false }),
      activeWorkers: 0,
      plans: [],
    });
    mocks.readActiveWorkerLimit.mockResolvedValue(2);
    mocks.getUsageSnapshot.mockResolvedValue(
      snapshot({ counters: null, planBaseline: "beta", activeWorkers: 0 }),
    );

    const html = await render();

    expect(html).toContain(t("en", "dashboard.home.noPlan"));
    expect(html).toContain("0 / 2");
  });

  it("says no plan when there is none", async () => {
    mocks.readPricingView.mockResolvedValue({
      current: { kind: "none" },
      activeWorkers: 0,
      plans: [],
    });

    expect(await render()).toContain(t("en", "dashboard.home.noPlan"));
  });

  it("says no plan for a row it cannot read", async () => {
    mocks.readPricingView.mockResolvedValue({
      current: { kind: "unreadable" },
      activeWorkers: 0,
      plans: [],
    });

    expect(await render()).toContain(t("en", "dashboard.home.noPlan"));
  });

  /** A stored id a newer version wrote is not a label to read off. */
  it("says no plan for a plan this build does not know", async () => {
    mocks.readPricingView.mockResolvedValue({
      current: current({ plan: "enterprise" }),
      activeWorkers: 1,
      plans: [],
    });

    const html = await render();

    expect(html).toContain(t("en", "dashboard.home.noPlan"));
    expect(html).not.toContain("enterprise");
  });

  it("never shows a stored plan id", async () => {
    const html = await render();

    expect(html).not.toMatch(/>lite</);
    expect(html).not.toMatch(/>beta</);
  });

  it("says no plan in Japanese", async () => {
    mocks.getUserLanguage.mockResolvedValue("ja");
    mocks.readPricingView.mockResolvedValue({
      current: { kind: "none" },
      activeWorkers: 0,
      plans: [],
    });

    expect(await render()).toContain(t("ja", "dashboard.home.noPlan"));
  });
});

describe("the last few runs", () => {
  it("asks for three and no more", async () => {
    await render();

    expect(mocks.listRecentRuns).toHaveBeenCalledWith(USER, 3);
  });

  it("shows what it was given, newest first", async () => {
    mocks.listRecentRuns.mockResolvedValue([
      run({ id: "run-3", routineName: "Newest" }),
      run({ id: "run-2", routineName: "Middle" }),
      run({ id: "run-1", routineName: "Oldest" }),
    ]);

    const html = await render();

    expect(html.indexOf("Newest")).toBeLessThan(html.indexOf("Middle"));
    expect(html.indexOf("Middle")).toBeLessThan(html.indexOf("Oldest"));
  });

  it("says so when there are none", async () => {
    const html = await render();

    expect(html).toContain(t("en", "dashboard.home.noRuns"));
  });

  it("says so in Japanese", async () => {
    mocks.getUserLanguage.mockResolvedValue("ja");

    expect(await render()).toContain(t("ja", "dashboard.home.noRuns"));
  });

  /** The empty line is this page's: "use Run on a worker" is advice elsewhere. */
  it("does not borrow the workers screen's empty line", async () => {
    expect(await render()).not.toContain(t("en", "dashboard.activityEmpty"));
  });

  it("does not list a whole history", async () => {
    mocks.listRecentRuns.mockResolvedValue([
      run({ id: "run-1", routineName: "One" }),
      run({ id: "run-2", routineName: "Two" }),
      run({ id: "run-3", routineName: "Three" }),
    ]);

    const html = await render();

    expect(html.match(/href="\/dashboard\/runs\//g) ?? []).toHaveLength(3);
  });

  /**
   * **A preview, not the result.** A long output is cut to one short line; the
   * whole of it stays on the run's own page.
   */
  it("shows a long output only as a short preview", async () => {
    const long = "変化あり。".repeat(200);
    mocks.listRecentRuns.mockResolvedValue([
      run({ id: "run-1", status: "completed", output: long }),
    ]);

    const html = await render();

    expect(html).not.toContain(long);
    expect(html).toContain("data-run-preview");
    expect(html).toContain("line-clamp-1");
    expect(html).toContain("変化あり。".repeat(16) + "…");
    expect(html).toContain('href="/dashboard/runs/run-1"');
    expect(html).toContain(t("en", "dashboard.home.runDetails"));
  });

  it("keeps a long worker name on one truncated line", async () => {
    const name = "とても長い作業名".repeat(30);
    mocks.listRecentRuns.mockResolvedValue([run({ routineName: name })]);

    const html = await render();

    expect(html).toContain(name);
    expect(html).toMatch(/<p class="truncate font-medium">/);
  });

  it("keeps a failed run's status", async () => {
    mocks.listRecentRuns.mockResolvedValue([
      run({ id: "run-f", status: "failed", output: "" }),
    ]);

    const html = await render();

    expect(html).toContain(t("en", "common.runStatus.failed"));
    expect(html).toContain('href="/dashboard/runs/run-f"');
  });

  it("keeps the long-running warning", async () => {
    mocks.listRecentRuns.mockResolvedValue([
      run({ id: "run-s", status: "running", startedAt: new Date(Date.now() - 3_600_000) }),
    ]);

    const html = await render();

    expect(html).toContain(t("en", "health.stuck"));
  });

  it("keeps the time in the account's zone", async () => {
    mocks.listRecentRuns.mockResolvedValue([run()]);

    // 06:00 UTC is 15:00 in Tokyo.
    expect(await render()).toContain("15:00:00");
  });

  it("links from its heading to the whole list", async () => {
    const html = await render();

    expect(anchorFor(html, t("en", "nav.workList"))).toContain(
      'href="/dashboard/workers"',
    );
  });
});

/**
 * A new account.
 *
 * Nothing bought, nothing run, no worker made: the page still has to read as a
 * home rather than as a broken one.
 */
describe("an account that has done nothing yet", () => {
  beforeEach(() => {
    // A trial's own allowances, as the catalogue states them.
    mocks.getUsageSnapshot.mockResolvedValue(
      snapshot({ counters: null, activeWorkers: 0, planBaseline: "trial" }),
    );
    mocks.readActiveWorkerLimit.mockResolvedValue(3);
    mocks.readPricingView.mockResolvedValue({
      current: { kind: "none" },
      activeWorkers: 0,
      plans: [],
    });
    mocks.listRecentRuns.mockResolvedValue([]);
  });

  it("still renders every block", async () => {
    const html = await render();

    expect(html).toContain(t("en", "dashboard.home.welcome"));
    expect(html).toContain(t("en", "dashboard.home.overview"));
    expect(html).toContain(t("en", "dashboard.home.recentActivity"));
    expect(html).toContain(t("en", "dashboard.home.noRuns"));
    expect(html).toContain(t("en", "dashboard.home.noPlan"));
  });

  it("shows zero workers against the trial's allowance", async () => {
    const html = await render();

    expect(html).toContain("0 / 3");
    // The trial's AI allowance, taken from the baseline the snapshot names.
    expect(html).toContain("0 / 30");
  });

  it("leads with starting a watch", async () => {
    const html = await render();

    expect(anchorFor(html, t("en", "dashboard.home.startWatch"))).toContain(
      'href="/dashboard/new"',
    );
    expect(html).not.toContain('href="/creator');
    expect(html).toContain(t("en", "dashboard.home.useCases.heading"));
  });
});

describe("what never reaches the page", () => {
  it("renders no account details", async () => {
    mocks.listRecentRuns.mockResolvedValue([run()]);

    const html = await render();

    expect(html).not.toContain(USER);
    expect(html).not.toContain(EMAIL);
    expect(html).not.toContain("@");
  });

  it("renders no provider or billing identifier", async () => {
    const html = (await render()).toLowerCase();

    for (const forbidden of [
      "price_",
      "cus_",
      "sub_",
      "cs_test",
      "sk_",
      "stripe",
      "attempt",
      "reconciliation",
      "checkout_sandbox_user_ids",
    ]) {
      expect(html, `renders ${forbidden}`).not.toContain(forbidden);
    }
  });

  /** A run's own id is a link target, not something written out as text. */
  it("writes no internal identifier as text", async () => {
    mocks.listRecentRuns.mockResolvedValue([run()]);

    const text = (await render()).replace(/<[^>]*>/g, " ");

    expect(text).not.toContain("run-1");
    expect(text).not.toContain(USER);
  });
});

/**
 * **N1-F8: the one state no repair resolves.** On Lite with nobody chosen and
 * more than one worker switched on, choosing would be deciding for the owner,
 * so the home page says what to do instead.
 */
describe("when the owner has to choose which worker emails them", () => {
  it("says so, and how", async () => {
    mocks.readEmailSelectionNeeded.mockResolvedValue(true);

    const html = await render();

    expect(html).toContain("On Lite, choose one worker to send email notifications.");
    expect(html).toContain('href="/dashboard/workers"');
    expect(mocks.readEmailSelectionNeeded).toHaveBeenCalledWith(USER);
  });

  it("says nothing otherwise", async () => {
    expect(await render()).not.toContain("choose one worker to send email");
  });
});
