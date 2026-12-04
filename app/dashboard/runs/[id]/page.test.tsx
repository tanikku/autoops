import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { ReactNode } from "react";

/**
 * What an execution's page is allowed to say it sent.
 *
 * A prompt run's request is reproducible: the worker's prompt with its
 * variables filled in, which is why it is rebuilt here rather than stored. A
 * website run's is not. It carries a platform instruction, the worker's
 * instructions inside it, and a bounded excerpt of what actually changed — and
 * none of that is kept, so the excerpt could not be recovered at any price.
 *
 * **The failure this file exists to prevent is a confident one.** Running the
 * prompt reconstruction over a website run produces a perfectly plausible block
 * of text under a heading claiming it is what was sent. Nothing about it looks
 * wrong.
 */

const mocks = vi.hoisted(() => ({
  requireUserId: vi.fn(),
  getRun: vi.fn(),
  getUserTimezone: vi.fn(),
  getUserLanguage: vi.fn(),
  notFound: vi.fn(),
}));

vi.mock("next/navigation", () => ({ notFound: mocks.notFound }));
// The page renders the dashboard chrome, which reaches the auth module on the
// way in. Nothing here asks it anything — this only keeps importing the page
// from pulling in a framework runtime a test has no use for.
vi.mock("@/auth", () => ({ auth: vi.fn(), signIn: vi.fn(), signOut: vi.fn() }));
const metadataMocks = vi.hoisted(() => ({ getDocumentLanguage: vi.fn() }));

vi.mock("@/lib/i18n/server", () => ({
  getDocumentLanguage: metadataMocks.getDocumentLanguage,
}));

vi.mock("@/lib/session", () => ({ requireUserId: mocks.requireUserId }));
vi.mock("@/lib/runs", () => ({ getRun: mocks.getRun }));
vi.mock("@/lib/users", () => ({
  getUserTimezone: mocks.getUserTimezone,
  getUserLanguage: mocks.getUserLanguage,
}));

const RunDetailPage = (await import("@/app/dashboard/runs/[id]/page")).default;
const { en } = await vi.importActual<typeof import("@/lib/i18n/en")>(
  "@/lib/i18n/en",
);
const { ja } = await vi.importActual<typeof import("@/lib/i18n/ja")>(
  "@/lib/i18n/ja",
);
const { generateMetadata } = await import("@/app/dashboard/runs/[id]/page");

class NotFoundSignal extends Error {}

/**
 * Every `label` in the returned tree, paired with what sits next to it.
 *
 * The page builds its sections from local components it never invokes, so the
 * headings and their contents are readable straight off the element tree — no
 * renderer, no DOM, and nothing about how any of it looks.
 */
function labelled(node: ReactNode): Record<string, unknown> {
  const found: Record<string, unknown> = {};

  const walk = (current: unknown): void => {
    if (Array.isArray(current)) {
      current.forEach(walk);
      return;
    }

    if (!current || typeof current !== "object") {
      return;
    }

    const props = (current as { props?: Record<string, unknown> }).props;
    if (!props) {
      return;
    }

    if (typeof props.label === "string") {
      found[props.label] = props.value;
    }

    walk(props.children);
  };

  walk(node);
  return found;
}

function run(overrides?: Record<string, unknown>) {
  return {
    id: "run-1",
    routineId: "worker-1",
    userId: "user-1",
    status: "completed",
    startedAt: new Date("2026-08-13T00:00:00.000Z"),
    finishedAt: new Date("2026-08-13T00:00:05.000Z"),
    output: "What the model said.",
    errorMessage: null,
    routineName: "Watcher",
    routinePrompt: "Summarise {{today}}.",
    routineKind: "prompt",
    monitoredUrl: null,
    ...overrides,
  };
}

function render() {
  return RunDetailPage({ params: Promise.resolve({ id: "run-1" }) });
}

beforeEach(() => {
  mocks.requireUserId.mockReset().mockResolvedValue("user-1");
  mocks.getUserTimezone.mockReset().mockResolvedValue("UTC");
  // English by default, so the assertions above stay about which sections a
  // run has rather than about what they are called.
  mocks.getUserLanguage.mockReset().mockResolvedValue("en");
  mocks.getRun.mockReset().mockResolvedValue(run());
  mocks.notFound.mockReset().mockImplementation(() => {
    throw new NotFoundSignal();
  });
});

describe("run detail — a prompt run", () => {
  it("shows the prompt and what it rendered to", async () => {
    const sections = labelled(await render());

    expect(sections["What to ask the AI"]).toBe("Summarise {{today}}.");
    expect(sections["Rendered Prompt"]).toBe("Summarise 2026-08-13.");
  });

  it("shows the output", async () => {
    const sections = labelled(await render());

    expect(sections.Output).toBe("What the model said.");
    expect(sections).not.toHaveProperty("Error");
  });

  it("shows the reason a failed run failed, in place of an output", async () => {
    mocks.getRun.mockResolvedValue(
      run({ status: "failed", output: "", errorMessage: "Provider said no." }),
    );

    const sections = labelled(await render());

    expect(sections.Error).toBe("Provider said no.");
    expect(sections).not.toHaveProperty("Output");
  });
});

describe("run detail — a website run", () => {
  const website = (overrides?: Record<string, unknown>) =>
    run({
      routineKind: "website",
      routinePrompt: "Tell me what changed.",
      ...overrides,
    });

  it("never claims to show the request that was sent", async () => {
    mocks.getRun.mockResolvedValue(website());

    const sections = labelled(await render());

    expect(sections).not.toHaveProperty("Rendered Prompt");
  });

  it("names the instructions for what they are", async () => {
    mocks.getRun.mockResolvedValue(website());

    const sections = labelled(await render());

    expect(sections["Change instructions"]).toBe("Tell me what changed.");
    expect(sections).not.toHaveProperty("Prompt");
  });

  /**
   * **What is stored and what is shown are the same thing except once.** A
   * model's answer is the account's material and is never reworded; the two
   * sentences Koqentra writes for itself are read in the account's language,
   * and for an English reader that is a no-op on one of them and not on the
   * other — the first check's stored wording names the state the run found
   * rather than what it did. See `lib/i18n/en.ts`.
   */
  it.each([
    ["an AI answer", "The price moved to £12.", "The price moved to £12."],
    [
      "a first check",
      "Website baseline is not established yet.",
      "The website's initial state was recorded.",
    ],
    [
      "a check that found nothing",
      "Website content has not changed.",
      "Website content has not changed.",
    ],
  ])("shows %s as the output", async (_label, output, shown) => {
    mocks.getRun.mockResolvedValue(website({ output }));

    expect(labelled(await render()).Output).toBe(shown);
  });

  /**
   * The same reading the activity list makes, on the page that shows one run:
   * AutoOps' own two sentences are read in the account's language, and a
   * model's answer is shown exactly as it was written.
   */
  it.each([
    ["a first check", "Website baseline is not established yet.", "サイトの初回状態を記録しました。"],
    ["a check that found nothing", "Website content has not changed.", "サイトの内容に変更はありませんでした。"],
  ])("reads %s in Japanese for an account that reads Japanese", async (_label, stored, japanese) => {
    mocks.getUserLanguage.mockResolvedValue("ja");
    mocks.getRun.mockResolvedValue(website({ output: stored }));

    expect(Object.values(labelled(await render()))).toContain(japanese);
  });

  it("shows an AI answer as it was written, whatever the language", async () => {
    mocks.getUserLanguage.mockResolvedValue("ja");
    mocks.getRun.mockResolvedValue(
      website({ output: "The price moved to £12." }),
    );

    expect(Object.values(labelled(await render()))).toContain(
      "The price moved to £12.",
    );
  });

  it("shows the error of a failed check", async () => {
    mocks.getRun.mockResolvedValue(
      website({ status: "failed", output: "", errorMessage: "Fetch failed." }),
    );

    const sections = labelled(await render());

    expect(sections.Error).toBe("Fetch failed.");
    expect(sections).not.toHaveProperty("Rendered Prompt");
  });

  /**
   * **The one failure read rather than shown as recorded.** The stored value
   * is the transport's own sentence, unchanged — which is also what every 403
   * recorded before this existed holds — and only the page says it differently.
   */
  it("explains a check the site refused with 403", async () => {
    mocks.getRun.mockResolvedValue(
      website({ status: "failed", output: "", errorMessage: "The site answered 403." }),
    );

    expect(labelled(await render()).Error).toBe(en["run.error.websiteForbidden"]);
  });

  it("still shows any other status as recorded", async () => {
    mocks.getRun.mockResolvedValue(
      website({ status: "failed", output: "", errorMessage: "The site answered 404." }),
    );

    expect(labelled(await render()).Error).toBe("The site answered 404.");
  });
});

/**
 * A kind nothing recognises is not a prompt run. Guessing would put the
 * reconstruction back, under a heading that would still be wrong.
 */
describe("run detail — a worker of an unrecognised kind", () => {
  beforeEach(() => {
    mocks.getRun.mockResolvedValue(run({ routineKind: null }));
  });

  it("shows neither a prompt nor a rendered one", async () => {
    const sections = labelled(await render());

    expect(sections).not.toHaveProperty("Prompt");
    expect(sections).not.toHaveProperty("Rendered Prompt");
    expect(sections).not.toHaveProperty("Change instructions");
  });

  it("still shows what the run did", async () => {
    const sections = labelled(await render());

    expect(sections.Worker).toBe("Watcher");
    expect(sections.Output).toBe("What the model said.");
  });
});

describe("run detail — a run that is not this account's", () => {
  it("404s", async () => {
    mocks.getRun.mockResolvedValue(null);

    await expect(render()).rejects.toBeInstanceOf(NotFoundSignal);
  });
});

/**
 * The same page, in Japanese.
 *
 * **The headings move and the evidence does not.** What a run sent, what it
 * produced and the reason a failed one gives are stored text — some of it the
 * provider's words — and a translated page shows them exactly as recorded.
 * Which sections appear is still decided by the worker's kind.
 */
describe("run detail in Japanese", () => {
  beforeEach(() => {
    mocks.getUserLanguage.mockResolvedValue("ja");
  });

  it("names a prompt run's sections in Japanese", async () => {
    const sections = labelled(await render());

    expect(sections["AI に頼むこと"]).toBe("Summarise {{today}}.");
    expect(sections["展開後のプロンプト"]).toBe("Summarise 2026-08-13.");
    expect(sections).not.toHaveProperty("Prompt");
  });

  it("shows what the run produced, untranslated", async () => {
    const sections = labelled(await render());

    expect(sections["出力"]).toBe("What the model said.");
    expect(sections).not.toHaveProperty("エラー");
  });

  it("shows the provider's own words for a failure", async () => {
    mocks.getRun.mockResolvedValue(
      run({ status: "failed", output: "", errorMessage: "Provider said no." }),
    );

    const sections = labelled(await render());

    expect(sections["エラー"]).toBe("Provider said no.");
    expect(sections).not.toHaveProperty("出力");
  });

  it("explains a website run's 403 in Japanese", async () => {
    mocks.getRun.mockResolvedValue(
      run({
        routineKind: "website",
        status: "failed",
        output: "",
        errorMessage: "The site answered 403.",
      }),
    );

    expect(labelled(await render())["エラー"]).toBe(ja["run.error.websiteForbidden"]);
  });

  it("leaves the same words alone when a prompt run's provider said them", async () => {
    mocks.getRun.mockResolvedValue(
      run({ status: "failed", output: "", errorMessage: "The site answered 403." }),
    );

    expect(labelled(await render())["エラー"]).toBe("The site answered 403.");
  });

  it("still never claims to show what a website run sent", async () => {
    mocks.getRun.mockResolvedValue(
      run({ routineKind: "website", routinePrompt: "Tell me what changed." }),
    );

    const sections = labelled(await render());

    expect(sections["変更時の指示"]).toBe("Tell me what changed.");
    expect(sections).not.toHaveProperty("展開後のプロンプト");
    expect(sections).not.toHaveProperty("プロンプト");
  });

  it("shows neither for a kind it does not recognise", async () => {
    mocks.getRun.mockResolvedValue(run({ routineKind: null }));

    const sections = labelled(await render());

    expect(sections).not.toHaveProperty("プロンプト");
    expect(sections).not.toHaveProperty("展開後のプロンプト");
    expect(sections).not.toHaveProperty("変更時の指示");
    expect(sections["出力"]).toBe("What the model said.");
  });

  it("keeps the worker's name and the timestamps as they were", async () => {
    mocks.getUserLanguage.mockResolvedValue("en");
    const english = labelled(await render());

    mocks.getUserLanguage.mockResolvedValue("ja");
    const japanese = labelled(await render());

    // "Worker" is the product's own noun and is the same in both.
    expect(japanese.Worker).toBe(english.Worker);
    expect(japanese["開始日時"]).toBe(english["Started At"]);
    expect(japanese["終了日時"]).toBe(english["Finished At"]);
    expect(japanese["実行時間"]).toBe(english["Execution Time"]);
  });
});

/**
 * A run that has been going for longer than one reasonably takes.
 *
 * **A note beside the status, and nothing more.** The run is still `running`
 * and is still recorded that way: no finish time is invented, no reason is
 * made up, and nothing here calls it failed. It is the same sentence the
 * worker's health summary shows, from the same threshold — said on the page
 * somebody lands on when they click the run.
 */
describe("run detail — a run that has been running too long", () => {
  const FIFTEEN_MINUTES_MS = 15 * 60 * 1000;
  const CLOCK = new Date("2026-08-13T01:00:00.000Z");

  /** Only `Date` is faked: nothing here waits on a timer. */
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(CLOCK);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const runningFor = (ms: number) =>
    run({
      status: "running",
      startedAt: new Date(CLOCK.getTime() - ms),
      finishedAt: null,
      output: "",
    });

  it("says nothing about a run that started a moment ago", async () => {
    mocks.getRun.mockResolvedValue(runningFor(0));

    const shown = strings(await render());

    expect(shown).toContain("Running");
    expect(shown).not.toContain("Running for longer than expected");
  });

  it("says nothing at exactly the threshold", async () => {
    mocks.getRun.mockResolvedValue(runningFor(FIFTEEN_MINUTES_MS));

    expect(strings(await render())).not.toContain(
      "Running for longer than expected",
    );
  });

  it("says so one millisecond past it", async () => {
    mocks.getRun.mockResolvedValue(runningFor(FIFTEEN_MINUTES_MS + 1));

    expect(strings(await render())).toContain(
      "Running for longer than expected",
    );
  });

  /**
   * **Still a running run.** Saying it has taken a while must not turn into
   * saying it failed — there is no Error section, and the output section is
   * the one a run that has not failed gets.
   */
  it("adds no error section and no reason", async () => {
    mocks.getRun.mockResolvedValue(runningFor(FIFTEEN_MINUTES_MS + 1));

    const sections = labelled(await render());

    expect(sections).not.toHaveProperty("Error");
    expect(sections).toHaveProperty("Output");
    expect(sections["Finished At"]).toBe("—");
  });

  it("says so in Japanese", async () => {
    mocks.getUserLanguage.mockResolvedValue("ja");
    mocks.getRun.mockResolvedValue(runningFor(FIFTEEN_MINUTES_MS + 1));

    expect(strings(await render())).toContain("想定より長く実行が続いています");
  });

  it.each(["completed", "failed"] as const)(
    "says nothing about an old %o run",
    async (status) => {
      mocks.getRun.mockResolvedValue(
        run({
          status,
          startedAt: new Date(CLOCK.getTime() - FIFTEEN_MINUTES_MS * 100),
          errorMessage: status === "failed" ? "Provider said no." : null,
          output: status === "failed" ? "" : "What the model said.",
        }),
      );

      expect(strings(await render())).not.toContain(
        "Running for longer than expected",
      );
    },
  );
});

/** Every string the page put on screen itself. */
function strings(node: ReactNode): string[] {
  const found: string[] = [];

  const walk = (current: unknown): void => {
    if (typeof current === "string") {
      found.push(current);
      return;
    }

    if (Array.isArray(current)) {
      current.forEach(walk);
      return;
    }

    if (!current || typeof current !== "object") {
      return;
    }

    const props = (current as { props?: Record<string, unknown> }).props;
    if (!props) {
      return;
    }

    for (const value of Object.values(props)) {
      walk(value);
    }
  };

  walk(node);
  return found;
}

/**
 * What a browser tab and a search result say this screen is.
 *
 * **The document declares a language and the title has to be in it.** The root
 * layout writes the account's language onto `<html>`; a title left in English
 * under `lang="ja"` is the one part of the page contradicting the attribute a
 * screen reader chooses its voice from.
 *
 * **The resolver is replaced, not re-tested.** Which language a request is in
 * is settled in `lib/i18n/server.test.ts`. What is checked here is the mapping
 * from a language to two strings — including that the English wording is
 * exactly what it has always been, because a correctness fix must not quietly
 * reword the product.
 */
describe("what the tab says", () => {
  it("keeps the English title and description exactly as they were", async () => {
    metadataMocks.getDocumentLanguage.mockResolvedValue("en");

    await expect(generateMetadata()).resolves.toMatchObject({
      title: "Execution — Koqentra",
      description: "Details of a single worker execution.",
    });
  });

  it("says the same thing in Japanese when the account reads Japanese", async () => {
    metadataMocks.getDocumentLanguage.mockResolvedValue("ja");

    await expect(generateMetadata()).resolves.toMatchObject({
      title: "実行の詳細 — Koqentra",
      description: "1 回の Worker 実行の詳細です。",
    });
  });

  /** The product name is a name in both languages. */
  it("leaves the name untranslated in either language", async () => {
    for (const language of ["en", "ja"] as const) {
      metadataMocks.getDocumentLanguage.mockResolvedValue(language);

      expect((await generateMetadata()).title).toContain("Koqentra");
    }
  });

  /**
   * **Generic on purpose.** Nothing about the record is read to build this: a
   * title carrying a worker's name or a run's id would put an owned row into
   * the one part of the document that is read before anything checks who is
   * asking.
   */
  it("names no record, in either language", async () => {
    for (const language of ["en", "ja"] as const) {
      metadataMocks.getDocumentLanguage.mockResolvedValue(language);

      const { title } = await generateMetadata();

      expect(title).not.toMatch(/[0-9a-f]{8}/i);
    }
  });
});


/**
 * Getting from "something changed" to the thing that changed.
 *
 * **The result first, then the page it is about.** Somebody arriving from a
 * notification has two questions in this order — what happened, and where —
 * and the page used to answer both below a screenful of metadata and
 * instructions.
 *
 * The fixtures are synthetic: an example hotel on `example.test`, with no
 * real booking in them.
 */

/** Every anchor in the tree, with its address and its rel attribute. */
function anchors(node: ReactNode): { href: string; rel?: string }[] {
  const found: { href: string; rel?: string }[] = [];

  const walk = (current: unknown): void => {
    if (Array.isArray(current)) {
      current.forEach(walk);
      return;
    }

    if (!current || typeof current !== "object") {
      return;
    }

    const element = current as {
      type?: unknown;
      props?: Record<string, unknown>;
    };
    const props = element.props;

    if (!props) {
      return;
    }

    if (typeof props.href === "string") {
      found.push({
        href: props.href,
        rel: typeof props.rel === "string" ? props.rel : undefined,
      });
    }

    // The action's anchor is handed to a button through `render`, so the tree
    // has to be followed there as well as through children.
    walk(props.render);
    walk(props.children);
  };

  walk(node);
  return found;
}

/** The order the sections appear in, by label, top to bottom. */
function labelOrder(node: ReactNode): string[] {
  const order: string[] = [];

  const walk = (current: unknown): void => {
    if (Array.isArray(current)) {
      current.forEach(walk);
      return;
    }

    if (!current || typeof current !== "object") {
      return;
    }

    const props = (current as { props?: Record<string, unknown> }).props;
    if (!props) {
      return;
    }

    if (typeof props.label === "string") {
      order.push(props.label);
    }

    walk(props.children);
  };

  walk(node);
  return order;
}

/** Every string child in the tree, in order. */
function textsOf(node: unknown): string[] {
  if (typeof node === "string") {
    return [node];
  }

  if (Array.isArray(node)) {
    return node.flatMap(textsOf);
  }

  if (!node || typeof node !== "object") {
    return [];
  }

  const props = (node as { props?: Record<string, unknown> }).props;
  return props ? textsOf(props.children) : [];
}

const WATCHED = "https://hotel.example.test/rooms?checkin=2026-10-01";

describe("run detail — the page a watcher watches", () => {
  it("offers the watched page directly", async () => {
    mocks.getRun.mockResolvedValue(
      run({ routineKind: "website", monitoredUrl: WATCHED }),
    );

    const links = anchors(await render()).map((link) => link.href);

    expect(links).toContain(WATCHED);
  });

  /** No detour through the worker's settings to recover the address. */
  it("does not send anybody through the worker's settings for it", async () => {
    mocks.getRun.mockResolvedValue(
      run({ routineKind: "website", monitoredUrl: WATCHED }),
    );

    const links = anchors(await render()).map((link) => link.href);

    expect(links.some((href) => href.includes("/edit"))).toBe(false);
  });

  /**
   * **The destination has no business knowing which run sent somebody.**
   * `noreferrer` alongside `noopener`.
   */
  it("opens it without handing the site a referrer", async () => {
    mocks.getRun.mockResolvedValue(
      run({ routineKind: "website", monitoredUrl: WATCHED }),
    );

    const external = anchors(await render()).find(
      (link) => link.href === WATCHED,
    );

    expect(external?.rel).toContain("noopener");
    expect(external?.rel).toContain("noreferrer");
  });

  it("names the action in both languages", async () => {
    mocks.getRun.mockResolvedValue(
      run({ routineKind: "website", monitoredUrl: WATCHED }),
    );

    expect(en["run.detail.openMonitored"]).toBeTruthy();
    expect(ja["run.detail.openMonitored"]).toBeTruthy();
    expect(en["run.detail.openMonitored"]).not.toBe(
      ja["run.detail.openMonitored"],
    );
  });

  /**
   * **It says "current" because the link is the worker's address now.** A run
   * does not record the address it fetched, so on an older run this may not be
   * the page that run looked at.
   */
  it.each([
    ["en", "Open current monitored page"],
    ["ja", "現在の監視先を開く"],
  ])("labels it as the current page in %s", async (language, label) => {
    mocks.getUserLanguage.mockResolvedValue(language);
    mocks.getRun.mockResolvedValue(
      run({ routineKind: "website", monitoredUrl: WATCHED }),
    );

    const tree = await render();

    expect(textsOf(tree)).toContain(label);
    expect(anchors(tree).map((link) => link.href)).toContain(WATCHED);
  });

  /**
   * **No empty action for a run that has no page.** A disabled or dead control
   * tells somebody only that Koqentra showed them something that does not
   * work.
   */
  it.each([
    ["a prompt run", { routineKind: "prompt", monitoredUrl: null }],
    [
      "a watcher whose stored address did not pass",
      { routineKind: "website", monitoredUrl: null },
    ],
  ])("shows no watched-page action for %s", async (_label, overrides) => {
    mocks.getRun.mockResolvedValue(run(overrides));

    const links = anchors(await render()).map((link) => link.href);

    // The one link back, which is the workers list — `/dashboard` is the home
    // screen now.
    expect(links).toEqual(["/dashboard/workers"]);
  });
});

describe("run detail — what comes first", () => {
  /**
   * **The answer before the audit.** This is the assertion that would fail if
   * the instruction section were ever moved back above the result.
   */
  it("puts the result above the instruction", async () => {
    mocks.getRun.mockResolvedValue(
      run({ routineKind: "website", monitoredUrl: WATCHED }),
    );

    const order = labelOrder(await render());

    expect(order.indexOf("Output")).toBeGreaterThanOrEqual(0);
    expect(order.indexOf("Output")).toBeLessThan(
      order.indexOf("Change instructions"),
    );
  });

  it("puts a failure's reason above the instruction too", async () => {
    mocks.getRun.mockResolvedValue(
      run({
        routineKind: "website",
        status: "failed",
        errorMessage: "The page could not be read.",
        monitoredUrl: WATCHED,
      }),
    );

    const order = labelOrder(await render());

    expect(order.indexOf("Error")).toBeLessThan(
      order.indexOf("Change instructions"),
    );
  });

  /** Everything that was on the page is still on it. */
  it("still shows the status and the execution metadata", async () => {
    mocks.getRun.mockResolvedValue(
      run({ routineKind: "website", monitoredUrl: WATCHED }),
    );

    const sections = labelled(await render());

    expect(sections).toHaveProperty("Worker");
    expect(sections).toHaveProperty("Status");
    expect(sections).toHaveProperty("Execution Time");
    expect(sections).toHaveProperty("Started At");
    expect(sections).toHaveProperty("Finished At");
    expect(sections).toHaveProperty("Change instructions");
  });

  it("still shows a prompt run's rendered prompt", async () => {
    const sections = labelled(await render());

    expect(sections["Rendered Prompt"]).toBe("Summarise 2026-08-13.");
  });
});

/**
 * What the page does with a model's answer, and what it refuses to do with a
 * failure's reason.
 *
 * **Two different kinds of text in the same column.** An answer was written to
 * be read as a document; a diagnostic is a provider's sentence or a driver's,
 * where an underscore is an underscore rather than emphasis.
 */
describe("run detail — how the two kinds of text are presented", () => {
  /** Every component name appearing in the tree, for the ones not invoked. */
  function componentNames(node: ReactNode): string[] {
    const names: string[] = [];

    const walk = (current: unknown): void => {
      if (Array.isArray(current)) {
        current.forEach(walk);
        return;
      }

      if (!current || typeof current !== "object") {
        return;
      }

      const element = current as {
        type?: unknown;
        props?: Record<string, unknown>;
      };

      if (typeof element.type === "function") {
        names.push((element.type as { name?: string }).name ?? "");
      }

      if (element.props) {
        walk(element.props.children);
      }
    };

    walk(node);
    return names;
  }

  it("sends a model's answer through the Markdown renderer", async () => {
    mocks.getRun.mockResolvedValue(
      run({ output: "# Hotel availability change\n\nTwo rooms opened." }),
    );

    expect(componentNames(await render())).toContain("OutputBlock");
  });

  /**
   * **A failure's reason stays plain.** Rendering it as Markdown would let its
   * own punctuation restructure a diagnostic somebody came here to read
   * exactly as recorded.
   */
  it("leaves a failure's reason as plain text", async () => {
    mocks.getRun.mockResolvedValue(
      run({
        status: "failed",
        errorMessage: "fetch failed: connect ETIMEDOUT 10.0.0.1:443",
      }),
    );

    const names = componentNames(await render());

    expect(names).toContain("Block");
    expect(names).not.toContain("OutputBlock");
  });

  it("still labels both in the reader's language", async () => {
    expect(en["run.detail.output"]).toBeTruthy();
    expect(ja["run.detail.output"]).toBeTruthy();
    expect(en["run.detail.error"]).toBeTruthy();
    expect(ja["run.detail.error"]).toBeTruthy();
  });
});

/**
 * Quotes from the page, in their own section apart from the AI's answer.
 *
 * The section is found in the page's element tree and rendered on its own, so
 * what is asserted is the markup a browser receives.
 */
describe("run detail — quotes from the retrieved page", () => {
  function evidenceMarkup(node: unknown): string | null {
    let found: { type: (props: unknown) => ReactNode; props: unknown } | null = null;
    const walk = (value: unknown): void => {
      if (found !== null || value === null || typeof value !== "object") return;
      if (Array.isArray(value)) return value.forEach(walk);
      const element = value as { type?: unknown; props?: Record<string, unknown> };
      if (typeof element.type === "function" && element.type.name === "EvidenceSection") {
        found = element as never;
        return;
      }
      if (element.props) Object.values(element.props).forEach(walk);
    };
    walk(node);
    if (found === null) return null;
    const section = found as { type: (props: unknown) => ReactNode; props: unknown };
    return renderToStaticMarkup(section.type(section.props) as never);
  }

  const websiteRun = (overrides: Record<string, unknown>) =>
    run({ routineKind: "website", monitoredUrl: "https://shop.example/mug", ...overrides });

  it("a run without quotes shows no quotes section, as before", async () => {
    mocks.getRun.mockResolvedValue(websiteRun({ evidence: null }));

    expect(evidenceMarkup(await render())).toBeNull();
  });

  it("shows each quote with its side and the note on what was checked", async () => {
    mocks.getRun.mockResolvedValue(
      websiteRun({
        output: "The price dropped.",
        evidence: [
          { side: "previous", quote: "販売価格：10,000円" },
          { side: "current", quote: "販売価格：8,000円" },
        ],
      }),
    );

    const html = evidenceMarkup(await render())!;

    expect(html).toContain(en["run.evidence.heading"]);
    expect(html).toContain("Before");
    expect(html).toContain("販売価格：10,000円");
    expect(html).toContain("After");
    expect(html).toContain("販売価格：8,000円");
    expect(html).toContain(en["run.evidence.note"].replace(/'/g, "&#x27;"));
    // The AI's words are not in this section.
    expect(html).not.toContain("The price dropped.");
  });

  it("says no quote was confirmed for an empty list", async () => {
    mocks.getRun.mockResolvedValue(websiteRun({ evidence: [] }));

    const html = evidenceMarkup(await render())!;

    expect(html).toContain(en["run.evidence.none"]);
    expect(html).toContain(en["run.evidence.note"].replace(/'/g, "&#x27;"));
  });

  it("shows a quote as text: no Markdown, no HTML, no link", async () => {
    const quote = '**bold** [click](javascript:alert(1)) <img src=x onerror="alert(1)"> https://evil.example';
    mocks.getRun.mockResolvedValue(websiteRun({ evidence: [{ side: "current", quote }] }));

    const html = evidenceMarkup(await render())!;

    expect(html).not.toContain("<strong");
    expect(html).not.toContain("<a ");
    expect(html).not.toContain("<img");
    expect(html).toContain("**bold**");
    expect(html).toContain("&lt;img");
  });

  it("never shows a stored value it cannot read as checked quotes", async () => {
    mocks.getRun.mockResolvedValue(websiteRun({ evidence: "invalid" }));

    const html = evidenceMarkup(await render())!;

    expect(html).toContain(en["run.evidence.invalid"]);
    expect(html).not.toContain(en["run.evidence.note"].replace(/'/g, "&#x27;"));
  });

  it("a failed run shows no quotes section", async () => {
    mocks.getRun.mockResolvedValue(
      websiteRun({ status: "failed", output: "", errorMessage: "x", evidence: [] }),
    );

    expect(evidenceMarkup(await render())).toBeNull();
  });

  it("in Japanese", async () => {
    mocks.getUserLanguage.mockResolvedValue("ja");
    mocks.getRun.mockResolvedValue(
      websiteRun({ evidence: [{ side: "previous", quote: "販売価格：10,000円" }] }),
    );

    const html = evidenceMarkup(await render())!;

    expect(html).toContain("取得ページからの引用");
    expect(html).toContain("変更前");
    expect(html).toContain(ja["run.evidence.note"]);
  });
});
