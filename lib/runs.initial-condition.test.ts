import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The initial condition check, run through `runRoutine` with everything outside
 * the process stood in: the fetch, the model, the database and the email. What
 * is fixed here is the path a run takes and what it writes — not how well a real
 * model judges a real page, which no mock can say.
 */

const mocks = vi.hoisted(() => ({
  acquire: vi.fn(),
  release: vi.fn(),
  holds: vi.fn(),
  confirm: vi.fn(),
  execute: vi.fn(),
  usageCreate: vi.fn(),
  recordUsageObservation: vi.fn(),
  findUniqueOrThrow: vi.fn(),
  runFindMany: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  getWebsiteSource: vi.fn(),
  recordConditionJudgement: vi.fn(),
  getWebsiteSnapshot: vi.fn(),
  createBaseline: vi.fn(),
  markCheckedIfCurrent: vi.fn(),
  advanceIfCurrent: vi.fn(),
  fetchWatchedPage: vi.fn(),
  transaction: vi.fn(),
  providerMode: vi.fn(),
  notifyRunOutcome: vi.fn(),
  getEffectiveEntitlement: vi.fn(),
  entitlementAllowsEmail: vi.fn(),
}));

const allowance = vi.hoisted(() => ({
  reserveAiProcessing: vi.fn(),
}));

vi.mock("@/lib/usage/ai-allowance", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/usage/ai-allowance")>()),
  reserveAiProcessing: allowance.reserveAiProcessing,
}));
vi.mock("@/lib/execution-lease", async () => ({
  ...(await vi.importActual<typeof import("@/lib/execution-lease")>("@/lib/execution-lease")),
  acquireExecutionLease: mocks.acquire,
  releaseExecutionLease: mocks.release,
  holdsExecutionLease: mocks.holds,
  confirmExecutionLease: mocks.confirm,
}));
vi.mock("@/lib/ai/factory", () => ({
  createAIProvider: () => ({
    get mode() {
      return mocks.providerMode();
    },
    execute: mocks.execute,
  }),
}));
vi.mock("@/lib/usage/observe", () => ({ recordUsageObservation: mocks.recordUsageObservation }));
vi.mock("@/lib/entitlements/worker-execution", () => ({
  requireWorkerExecutionEntitlement: vi.fn(async () => undefined),
}));
vi.mock("@/lib/entitlements/index", () => ({ getEffectiveEntitlement: mocks.getEffectiveEntitlement }));
vi.mock("@/lib/notify/email-entitlement", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/notify/email-entitlement")>()),
  entitlementAllowsEmail: mocks.entitlementAllowsEmail,
}));
vi.mock("@/lib/notify/run-notification", () => ({ notifyRunOutcome: mocks.notifyRunOutcome }));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    routine: { findUniqueOrThrow: mocks.findUniqueOrThrow },
    providerUsageEvent: { create: mocks.usageCreate },
    runHistory: { create: mocks.create, update: mocks.update, findMany: mocks.runFindMany },
    $transaction: mocks.transaction,
  },
}));
vi.mock("@/lib/website-sources", () => ({
  getWebsiteSource: mocks.getWebsiteSource,
  recordConditionJudgement: mocks.recordConditionJudgement,
}));
vi.mock("@/lib/website-snapshots", async () => ({
  ...(await vi.importActual<typeof import("@/lib/website-snapshots")>("@/lib/website-snapshots")),
  getWebsiteSnapshot: mocks.getWebsiteSnapshot,
  createWebsiteSnapshotBaseline: mocks.createBaseline,
  markWebsiteSnapshotCheckedIfCurrent: mocks.markCheckedIfCurrent,
  advanceWebsiteSnapshotIfCurrent: mocks.advanceIfCurrent,
}));
vi.mock("@/lib/watcher/fetch", () => ({ fetchWatchedPage: mocks.fetchWatchedPage }));

const { runRoutine } = await import("@/lib/runs");
const { ExecutionSuppressedError, EXECUTION_LEASE_LOST_MESSAGE } = await import("@/lib/execution-lease");
const { WatcherError } = await import("@/lib/watcher/errors");
const { ProviderError } = await import("@/lib/ai/provider");
const { normalizeWebsiteContent } = await import("@/lib/watcher/normalize");
const {
  WEBSITE_CONDITION_UNKNOWN_SAME_TEXT_OUTPUT,
  WEBSITE_CONDITION_UNKNOWN_TOO_SOON_OUTPUT,
  WEBSITE_BASELINE_OUTPUT,
} = await import("@/lib/run-display");
const { CONDITION_RECHECK_INTERVAL_MS } = await import("@/lib/condition-check");
const { AI_ALLOWANCE_EXHAUSTED_MESSAGE } = await import("@/lib/usage/ai-allowance");

const CONDITION = "Notify when the Blue Mug in size M can be bought.";
const MARKUP = "<html><body><h1>Blue Mug</h1><p>Size M: in stock</p></body></html>";
const CURRENT = normalizeWebsiteContent(MARKUP, "text/html");
const OLD = normalizeWebsiteContent("<p>Blue Mug — sold out</p>", "text/html");

const LEASE = { token: "lease-1", expiresAt: new Date("2026-12-01T12:15:00Z") };
const RUN_ROW = {
  id: "run-1",
  routineId: "worker-1",
  userId: "user-1",
  status: "running",
  startedAt: new Date("2026-12-01T12:00:00Z"),
  finishedAt: null,
  output: "",
  errorMessage: null,
  conditionState: null,
};
const SOURCE = {
  id: "source-1",
  routineId: "worker-1",
  url: "https://shop.example/mug",
  conditionCheckState: "pending",
  conditionCheckedHash: null,
  conditionCheckedAt: null,
  createdAt: new Date("2026-12-01T00:00:00Z"),
  updatedAt: new Date("2026-12-01T00:00:00Z"),
};
const TX = { runHistory: { update: mocks.update } };

function page(markup = MARKUP) {
  const body = Uint8Array.from(Buffer.from(markup, "utf-8"));
  return {
    url: SOURCE.url,
    status: 200,
    contentType: "text/html" as const,
    contentTypeHeader: "text/html; charset=utf-8",
    body,
    byteLength: body.byteLength,
  };
}

function snapshotOf(content: { normalizedContent: string; contentHash: string }) {
  return {
    id: "snapshot-1",
    websiteSourceId: SOURCE.id,
    ...content,
    lastCheckedAt: new Date("2026-11-30T12:00:00Z"),
    lastChangedAt: null,
    createdAt: new Date("2026-11-30T12:00:00Z"),
  };
}

function answer(text: string) {
  return {
    text,
    provider: "anthropic" as const,
    model: "claude-sonnet-5-5",
    usage: { inputTokens: 900, outputTokens: 120, cacheReadTokens: 0, cacheWriteTokens: null },
  };
}

const decision = (state: string, summary = "Size M shows 'in stock'.") =>
  answer(JSON.stringify({ state, summary }));

function lastWrite() {
  return mocks.update.mock.calls[mocks.update.mock.calls.length - 1][0].data;
}

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  mocks.acquire.mockReset().mockResolvedValue(LEASE);
  mocks.release.mockReset().mockResolvedValue("released");
  mocks.holds.mockReset().mockResolvedValue(true);
  mocks.confirm.mockReset().mockResolvedValue(true);
  mocks.execute.mockReset().mockResolvedValue(decision("match"));
  mocks.usageCreate.mockReset().mockResolvedValue({});
  mocks.recordUsageObservation.mockReset().mockResolvedValue({ recorded: true });
  mocks.findUniqueOrThrow.mockReset().mockResolvedValue({
    userId: "user-1",
    name: "Mug restock",
    prompt: "Report whether the mug can be bought, with the price.",
    kind: "website",
    emailNotificationsEnabled: true,
    targetCondition: CONDITION,
  });
  mocks.runFindMany.mockReset().mockResolvedValue([]);
  mocks.create.mockReset().mockResolvedValue(RUN_ROW);
  mocks.update.mockReset().mockImplementation(async ({ data }) => ({ ...RUN_ROW, ...data }));
  mocks.getWebsiteSource.mockReset().mockResolvedValue(SOURCE);
  mocks.recordConditionJudgement.mockReset().mockResolvedValue(true);
  mocks.getWebsiteSnapshot.mockReset().mockResolvedValue(null);
  mocks.createBaseline.mockReset().mockResolvedValue(undefined);
  mocks.markCheckedIfCurrent.mockReset().mockResolvedValue(true);
  mocks.advanceIfCurrent.mockReset().mockResolvedValue(true);
  mocks.fetchWatchedPage.mockReset().mockResolvedValue(page());
  mocks.transaction.mockReset().mockImplementation(async (fn: (tx: unknown) => unknown) => fn(TX));
  mocks.providerMode.mockReset().mockReturnValue("real");
  mocks.notifyRunOutcome.mockReset().mockResolvedValue(undefined);
  mocks.getEffectiveEntitlement.mockReset().mockResolvedValue({ entitled: true });
  mocks.entitlementAllowsEmail.mockReset().mockReturnValue(true);
  allowance.reserveAiProcessing.mockReset().mockResolvedValue({ granted: true, usagePeriodId: "period-1" });
});

describe("a new watch that owes its initial check", () => {
  it("asks once about the page as it is, with the condition, and nothing about a change", async () => {
    await runRoutine("worker-1");

    expect(mocks.execute).toHaveBeenCalledTimes(1);
    const request = mocks.execute.mock.calls[0][0];
    expect(request.system).toContain(CONDITION);
    expect(request.system).toContain("untrusted source data");
    expect(request.user).toContain("CURRENT PAGE:");
    expect(request.user).toContain(CURRENT.normalizedContent);
    expect(request.user).not.toContain("PREVIOUS:");
  });

  it("match: writes the decision, the baseline and the run together, then tells the owner once", async () => {
    const run = await runRoutine("worker-1");

    expect(mocks.transaction).toHaveBeenCalledTimes(1);
    expect(mocks.recordConditionJudgement).toHaveBeenCalledWith(TX, {
      sourceId: SOURCE.id,
      expected: {
        url: SOURCE.url,
        state: "pending",
        hash: null,
        targetCondition: CONDITION,
        version: SOURCE.updatedAt,
      },
      next: { state: "resolved", hash: CURRENT.contentHash, at: expect.any(Date) },
    });
    expect(mocks.createBaseline).toHaveBeenCalledWith(
      SOURCE.id,
      expect.objectContaining({ contentHash: CURRENT.contentHash }),
      TX,
    );
    expect(lastWrite()).toMatchObject({
      status: "completed",
      output: "Size M shows 'in stock'.",
      conditionState: "match",
    });
    expect(run.conditionState).toBe("match");
    expect(mocks.notifyRunOutcome).toHaveBeenCalledTimes(1);
    expect(mocks.notifyRunOutcome.mock.calls[0][0]).toMatchObject({
      kind: "website-condition-met",
      sourceUrl: SOURCE.url,
    });
  });

  it.each([
    ["no_match", "resolved"],
    ["unknown", "unknown"],
  ])("%s: records the decision and its reason, and emails nobody", async (state, sourceState) => {
    mocks.execute.mockResolvedValue(decision(state, "The page does not say."));

    const run = await runRoutine("worker-1");

    expect(mocks.recordConditionJudgement.mock.calls[0][1].next.state).toBe(sourceState);
    expect(lastWrite()).toMatchObject({ conditionState: state, output: "The page does not say." });
    expect(run.status).toBe("completed");
    expect(mocks.notifyRunOutcome).not.toHaveBeenCalled();
  });

  it("does not email a match when the worker's email is off", async () => {
    mocks.findUniqueOrThrow.mockResolvedValue({
      ...(await mocks.findUniqueOrThrow()),
      emailNotificationsEnabled: false,
    });

    await runRoutine("worker-1");

    expect(mocks.notifyRunOutcome).not.toHaveBeenCalled();
  });

  it("does not email a match the plan does not allow", async () => {
    mocks.entitlementAllowsEmail.mockReturnValue(false);

    await runRoutine("worker-1");

    expect(mocks.notifyRunOutcome).not.toHaveBeenCalled();
  });
});

describe("answers that are not a judgement", () => {
  it.each([
    ["not JSON", "It is in stock."],
    ["a fence", '```json\n{"state":"match","summary":"x"}\n```'],
    ["an extra key", JSON.stringify({ state: "match", summary: "x", confidence: 0.9 })],
    ["an unknown state", JSON.stringify({ state: "maybe", summary: "x" })],
    ["an empty reason", JSON.stringify({ state: "match", summary: "  " })],
  ])("%s fails the run and leaves the check owed", async (_name, text) => {
    mocks.execute.mockResolvedValue(answer(text));

    const run = await runRoutine("worker-1");

    expect(run.status).toBe("failed");
    expect(mocks.recordConditionJudgement).not.toHaveBeenCalled();
    expect(mocks.createBaseline).not.toHaveBeenCalled();
    expect(mocks.notifyRunOutcome.mock.calls.map(([n]) => n.kind)).not.toContain(
      "website-condition-met",
    );
  });
});

describe("failures before a judgement", () => {
  it("a page that cannot be fetched asks no model and leaves the check owed", async () => {
    mocks.fetchWatchedPage.mockRejectedValue(new WatcherError("timeout", "slow"));

    const run = await runRoutine("worker-1");

    expect(run.status).toBe("failed");
    expect(mocks.execute).not.toHaveBeenCalled();
    expect(mocks.recordConditionJudgement).not.toHaveBeenCalled();
  });

  it("a model that fails leaves the check owed and the page untouched", async () => {
    mocks.execute.mockRejectedValue(new ProviderError("timeout", "slow", { cause: new Error("x") }));

    const run = await runRoutine("worker-1");

    expect(run.status).toBe("failed");
    expect(mocks.recordConditionJudgement).not.toHaveBeenCalled();
    expect(mocks.createBaseline).not.toHaveBeenCalled();
  });

  it("a spent allowance asks no model and emails nobody", async () => {
    allowance.reserveAiProcessing.mockResolvedValue({ granted: false, refusal: "exhausted" });

    const run = await runRoutine("worker-1");

    expect(mocks.execute).not.toHaveBeenCalled();
    expect(run.status).toBe("failed");
    expect(run.errorMessage).toBe(AI_ALLOWANCE_EXHAUSTED_MESSAGE);
    expect(mocks.recordConditionJudgement).not.toHaveBeenCalled();
    expect(mocks.notifyRunOutcome).not.toHaveBeenCalled();
  });

  it("the stand-in provider is refused rather than written down as a judgement", async () => {
    mocks.providerMode.mockReturnValue("dummy");

    const run = await runRoutine("worker-1");

    expect(run.status).toBe("failed");
    expect(mocks.execute).not.toHaveBeenCalled();
    expect(mocks.recordConditionJudgement).not.toHaveBeenCalled();
  });

  it("another run holding the lease means no row, no fetch and no model", async () => {
    mocks.acquire.mockResolvedValue(null);

    await expect(runRoutine("worker-1")).rejects.toBeInstanceOf(ExecutionSuppressedError);
    expect(mocks.fetchWatchedPage).not.toHaveBeenCalled();
    expect(mocks.execute).not.toHaveBeenCalled();
  });
});

describe("an edit or another run moved things while the model was asked", () => {
  it("keeps nothing of a judgement about a source that has since changed", async () => {
    mocks.recordConditionJudgement.mockResolvedValue(false);

    const run = await runRoutine("worker-1");

    expect(run.status).toBe("failed");
    expect(run.conditionState).toBeNull();
    expect(mocks.createBaseline).not.toHaveBeenCalled();
    expect(mocks.notifyRunOutcome.mock.calls.map(([n]) => n.kind)).not.toContain(
      "website-condition-met",
    );
  });

  it("keeps nothing when the baseline moved underneath it", async () => {
    mocks.getWebsiteSnapshot.mockResolvedValue(snapshotOf(OLD));
    mocks.advanceIfCurrent.mockResolvedValue(false);

    const run = await runRoutine("worker-1");

    expect(run.status).toBe("failed");
    expect(run.conditionState).toBeNull();
  });
});

/**
 * An undecided page is judged again only when its text differs from the text
 * that was judged **and** six hours have passed since. The clock is fixed so
 * that "six hours" is an exact instant here, not whatever the machine says.
 */
describe("an undecided check", () => {
  const JUDGED_AT = new Date("2026-12-01T00:00:00Z");
  const undecided = (judgedHash: string) => ({
    ...SOURCE,
    conditionCheckState: "unknown",
    conditionCheckedHash: judgedHash,
    conditionCheckedAt: JUDGED_AT,
  });
  const at = (ms: number) => vi.setSystemTime(new Date(JUDGED_AT.getTime() + ms));
  const HOUR = 60 * 60 * 1000;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  /** The page as judged (OLD) is the baseline; the page now reads CURRENT. */
  function textChanged() {
    mocks.getWebsiteSource.mockResolvedValue(undecided(OLD.contentHash));
    mocks.getWebsiteSnapshot.mockResolvedValue(snapshotOf(OLD));
  }
  function textSame() {
    mocks.getWebsiteSource.mockResolvedValue(undecided(CURRENT.contentHash));
    mocks.getWebsiteSnapshot.mockResolvedValue(snapshotOf(CURRENT));
  }
  function expectNotJudged(run: Awaited<ReturnType<typeof runRoutine>>, output: string) {
    expect(mocks.execute).not.toHaveBeenCalled();
    expect(allowance.reserveAiProcessing).not.toHaveBeenCalled();
    expect(mocks.recordConditionJudgement).not.toHaveBeenCalled();
    expect(mocks.notifyRunOutcome).not.toHaveBeenCalled();
    expect(run.status).toBe("completed");
    expect(run.output).toBe(output);
    // Not a judgement, so no decision is recorded on the run.
    expect(run.conditionState).toBeNull();
  }

  it("same text, under six hours: not judged, nothing spent", async () => {
    textSame();
    at(HOUR);

    expectNotJudged(await runRoutine("worker-1"), WEBSITE_CONDITION_UNKNOWN_SAME_TEXT_OUTPUT);
  });

  it("same text, six hours or more: still not judged — on this run or the next", async () => {
    textSame();
    at(7 * HOUR);

    expectNotJudged(await runRoutine("worker-1"), WEBSITE_CONDITION_UNKNOWN_SAME_TEXT_OUTPUT);
    expectNotJudged(await runRoutine("worker-1"), WEBSITE_CONDITION_UNKNOWN_SAME_TEXT_OUTPUT);
  });

  it("different text, under six hours: not judged, and the baseline only marked as looked at", async () => {
    textChanged();
    at(CONDITION_RECHECK_INTERVAL_MS - 1);

    expectNotJudged(await runRoutine("worker-1"), WEBSITE_CONDITION_UNKNOWN_TOO_SOON_OUTPUT);
    // The change was not dealt with: the baseline keeps the judged text, so the
    // judged hash and the baseline stay distinct things.
    expect(mocks.advanceIfCurrent).not.toHaveBeenCalled();
    expect(mocks.markCheckedIfCurrent).toHaveBeenCalledWith(
      SOURCE.id,
      expect.objectContaining({ contentHash: OLD.contentHash }),
      expect.any(Date),
      TX,
    );
  });

  it("different text, exactly six hours: judged, once", async () => {
    textChanged();
    at(CONDITION_RECHECK_INTERVAL_MS);

    await runRoutine("worker-1");

    expect(allowance.reserveAiProcessing).toHaveBeenCalledTimes(1);
    expect(mocks.execute).toHaveBeenCalledTimes(1);
    expect(mocks.recordConditionJudgement.mock.calls[0][1].expected).toMatchObject({
      state: "unknown",
      hash: OLD.contentHash,
      version: SOURCE.updatedAt,
    });
  });

  it("different text, over six hours: judged, and the baseline moves to the judged text", async () => {
    textChanged();
    at(CONDITION_RECHECK_INTERVAL_MS + 1);

    await runRoutine("worker-1");

    expect(mocks.execute).toHaveBeenCalledTimes(1);
    expect(mocks.advanceIfCurrent).toHaveBeenCalledWith(
      SOURCE.id,
      expect.objectContaining({ contentHash: OLD.contentHash }),
      expect.objectContaining({ contentHash: CURRENT.contentHash }),
      expect.any(Date),
      TX,
    );
    expect(mocks.recordConditionJudgement.mock.calls[0][1].next).toMatchObject({
      hash: CURRENT.contentHash,
    });
  });

  it("a run that was not judged leaves the judged hash and time exactly as they were", async () => {
    textChanged();
    at(HOUR);

    await runRoutine("worker-1");

    // Nothing writes the check: the only write that could is never reached.
    expect(mocks.recordConditionJudgement).not.toHaveBeenCalled();
  });

  /**
   * A manual run and a scheduled one both arrive at `runRoutine` and nowhere
   * else (`enqueueRoutine` hands straight to it), so the same rule holds for
   * both: repeating runs by hand inside six hours asks nothing.
   */
  it("repeated runs inside six hours ask nothing, however many", async () => {
    textChanged();
    at(HOUR);

    for (let i = 0; i < 5; i += 1) {
      await runRoutine("worker-1");
    }

    expect(mocks.execute).not.toHaveBeenCalled();
    expect(allowance.reserveAiProcessing).not.toHaveBeenCalled();
  });

  it("a failed re-judgement is a failure, not an undecided answer, and is tried again on the next run", async () => {
    textChanged();
    at(7 * HOUR);
    mocks.execute.mockRejectedValue(new ProviderError("timeout", "slow", { cause: new Error("x") }));

    const first = await runRoutine("worker-1");
    const second = await runRoutine("worker-1");

    for (const run of [first, second]) {
      expect(run.status).toBe("failed");
      expect(run.conditionState).toBeNull();
    }
    // The state, hash and time are untouched, so the six hours still count from
    // the last judgement that worked — and each retry spends again.
    expect(mocks.recordConditionJudgement).not.toHaveBeenCalled();
    expect(allowance.reserveAiProcessing).toHaveBeenCalledTimes(2);
    expect(mocks.execute).toHaveBeenCalledTimes(2);
    expect(mocks.notifyRunOutcome.mock.calls.map(([n]) => n.kind)).not.toContain(
      "website-condition-met",
    );
  });

  it("an unusable answer on a re-judgement writes no decision", async () => {
    textChanged();
    at(7 * HOUR);
    mocks.execute.mockResolvedValue(answer("not json"));

    const run = await runRoutine("worker-1");

    expect(run.status).toBe("failed");
    expect(run.conditionState).toBeNull();
    expect(mocks.recordConditionJudgement).not.toHaveBeenCalled();
  });
});

/**
 * A stored state this version did not write, or one that contradicts itself,
 * is neither the old behaviour nor a judgement: the run stops before the page
 * is fetched, and nothing is asked, moved or announced as a match.
 */
describe("a condition check state that cannot be read", () => {
  it.each([
    ["an unknown word", { conditionCheckState: "checking" }],
    ["unknown without its hash", { conditionCheckState: "unknown", conditionCheckedHash: null, conditionCheckedAt: new Date() }],
    ["unknown without its time", { conditionCheckState: "unknown", conditionCheckedHash: "h1", conditionCheckedAt: null }],
    ["resolved without its hash", { conditionCheckState: "resolved", conditionCheckedHash: null, conditionCheckedAt: new Date() }],
    ["pending carrying a judgement", { conditionCheckState: "pending", conditionCheckedHash: "h1", conditionCheckedAt: null }],
  ])("%s: the run fails before the fetch, with nothing spent or moved", async (_name, state) => {
    mocks.getWebsiteSource.mockResolvedValue({ ...SOURCE, ...state });

    const run = await runRoutine("worker-1");

    expect(run.status).toBe("failed");
    expect(run.errorMessage).toBe("This worker's condition check state could not be read.");
    expect(mocks.fetchWatchedPage).not.toHaveBeenCalled();
    expect(allowance.reserveAiProcessing).not.toHaveBeenCalled();
    expect(mocks.execute).not.toHaveBeenCalled();
    expect(mocks.createBaseline).not.toHaveBeenCalled();
    expect(mocks.advanceIfCurrent).not.toHaveBeenCalled();
    expect(mocks.markCheckedIfCurrent).not.toHaveBeenCalled();
    expect(mocks.recordConditionJudgement).not.toHaveBeenCalled();
    expect(mocks.notifyRunOutcome.mock.calls.map(([n]) => n.kind)).not.toContain(
      "website-condition-met",
    );
  });

  it("does not stop a worker on the old behaviour", async () => {
    mocks.getWebsiteSource.mockResolvedValue({ ...SOURCE, conditionCheckState: null });

    const run = await runRoutine("worker-1");

    expect(run.status).toBe("completed");
    expect(run.output).toBe(WEBSITE_BASELINE_OUTPUT);
  });
});

describe("the judgement is written only onto the source it was made about", () => {
  it("names the source's version as read when the run began", async () => {
    await runRoutine("worker-1");

    expect(mocks.recordConditionJudgement.mock.calls[0][1].expected).toEqual({
      url: SOURCE.url,
      state: "pending",
      hash: null,
      targetCondition: CONDITION,
      version: SOURCE.updatedAt,
    });
  });

  it("a transaction that fails keeps nothing and announces no match", async () => {
    mocks.transaction.mockRejectedValue(new Error("connection reset"));

    const run = await runRoutine("worker-1");

    expect(run.status).toBe("failed");
    expect(run.conditionState).toBeNull();
    expect(mocks.notifyRunOutcome.mock.calls.map(([n]) => n.kind)).not.toContain(
      "website-condition-met",
    );
  });
});

describe("workers this does not apply to", () => {
  it("a worker on the old behaviour records a baseline and asks no model", async () => {
    mocks.getWebsiteSource.mockResolvedValue({ ...SOURCE, conditionCheckState: null });

    const run = await runRoutine("worker-1");

    expect(mocks.execute).not.toHaveBeenCalled();
    expect(run.output).toBe(WEBSITE_BASELINE_OUTPUT);
    expect(mocks.recordConditionJudgement).not.toHaveBeenCalled();
  });

  it("a worker with no condition runs as it always did, whatever its state says", async () => {
    mocks.findUniqueOrThrow.mockResolvedValue({
      ...(await mocks.findUniqueOrThrow()),
      targetCondition: null,
    });

    const run = await runRoutine("worker-1");

    expect(mocks.execute).not.toHaveBeenCalled();
    expect(run.output).toBe(WEBSITE_BASELINE_OUTPUT);
  });

  it("an answered check goes on judging changes as before, and an unchanged page asks nothing", async () => {
    mocks.getWebsiteSource.mockResolvedValue({
      ...SOURCE,
      conditionCheckState: "resolved",
      conditionCheckedHash: CURRENT.contentHash,
      conditionCheckedAt: new Date("2026-11-30T12:00:00Z"),
    });
    mocks.getWebsiteSnapshot.mockResolvedValue(snapshotOf(CURRENT));

    const run = await runRoutine("worker-1");

    expect(mocks.execute).not.toHaveBeenCalled();
    expect(run.status).toBe("completed");
    expect(run.conditionState).toBeNull();
    expect(mocks.recordConditionJudgement).not.toHaveBeenCalled();
  });
});

/**
 * A run that no longer holds its worker's lease keeps nothing: it is checked
 * before spending allowance, before asking the model, and — with the row locked —
 * inside every write of the check. What it records is its own run, as a failure
 * nobody is emailed about.
 */
describe("a run that has lost its lease", () => {
  function expectKeptNothing(run: Awaited<ReturnType<typeof runRoutine>>) {
    expect(run.status).toBe("failed");
    expect(run.errorMessage).toBe(EXECUTION_LEASE_LOST_MESSAGE);
    expect(run.conditionState ?? null).toBeNull();
    expect(mocks.recordConditionJudgement).not.toHaveBeenCalled();
    expect(mocks.createBaseline).not.toHaveBeenCalled();
    expect(mocks.advanceIfCurrent).not.toHaveBeenCalled();
    expect(mocks.markCheckedIfCurrent).not.toHaveBeenCalled();
    expect(mocks.notifyRunOutcome).not.toHaveBeenCalled();
    // It gives back only its own lease — the release is by token.
    expect(mocks.release).toHaveBeenCalledWith("worker-1", LEASE.token);
  }

  it("already lost before spending: nothing reserved, nothing asked", async () => {
    mocks.holds.mockResolvedValue(false);

    const run = await runRoutine("worker-1");

    expect(mocks.holds).toHaveBeenCalledWith("worker-1", LEASE.token);
    expect(allowance.reserveAiProcessing).not.toHaveBeenCalled();
    expect(mocks.execute).not.toHaveBeenCalled();
    expectKeptNothing(run);
  });

  it("lost while reserving: the unit stays spent, the model is not asked", async () => {
    mocks.holds.mockResolvedValueOnce(true).mockResolvedValueOnce(false);

    const run = await runRoutine("worker-1");

    expect(allowance.reserveAiProcessing).toHaveBeenCalledTimes(1);
    expect(mocks.execute).not.toHaveBeenCalled();
    expectKeptNothing(run);
  });

  it("lost while the model answered: the answer is not written, and no match is told", async () => {
    mocks.confirm.mockResolvedValue(false);

    const run = await runRoutine("worker-1");

    expect(mocks.execute).toHaveBeenCalledTimes(1);
    expect(mocks.confirm).toHaveBeenCalledWith(TX, "worker-1", LEASE.token);
    expectKeptNothing(run);
  });

  it("is confirmed inside the transaction, before anything of the judgement is written", async () => {
    await runRoutine("worker-1");

    expect(mocks.confirm).toHaveBeenCalledTimes(1);
    expect(mocks.confirm.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.recordConditionJudgement.mock.invocationCallOrder[0],
    );
    // The two reads come first: before reserving, then before asking.
    expect(mocks.holds.mock.invocationCallOrder[0]).toBeLessThan(
      allowance.reserveAiProcessing.mock.invocationCallOrder[0],
    );
    expect(mocks.holds.mock.invocationCallOrder[1]).toBeLessThan(
      mocks.execute.mock.invocationCallOrder[0],
    );
  });

  it("a model failure after the lease was lost sends no failure email and leaves the page alone", async () => {
    mocks.getWebsiteSnapshot.mockResolvedValue(snapshotOf(CURRENT));
    mocks.execute.mockRejectedValue(new ProviderError("timeout", "slow", { cause: new Error("x") }));
    mocks.confirm.mockResolvedValue(false);

    const run = await runRoutine("worker-1");

    expectKeptNothing(run);
  });

  it("an undecided page not asked again marks nothing once the lease is lost", async () => {
    mocks.getWebsiteSource.mockResolvedValue({
      ...SOURCE,
      conditionCheckState: "unknown",
      conditionCheckedHash: CURRENT.contentHash,
      conditionCheckedAt: new Date(),
    });
    mocks.getWebsiteSnapshot.mockResolvedValue(snapshotOf(CURRENT));
    mocks.confirm.mockResolvedValue(false);

    const run = await runRoutine("worker-1");

    expect(allowance.reserveAiProcessing).not.toHaveBeenCalled();
    expectKeptNothing(run);
  });

  it("a worker on the old behaviour is not asked about the lease at all", async () => {
    mocks.getWebsiteSource.mockResolvedValue({ ...SOURCE, conditionCheckState: null });

    const run = await runRoutine("worker-1");

    expect(run.status).toBe("completed");
    expect(mocks.holds).not.toHaveBeenCalled();
    expect(mocks.confirm).not.toHaveBeenCalled();
  });
});

/**
 * A condition about a change from an earlier version ("the price drops", "a new
 * article is added") cannot be settled by one version of the page. The initial
 * check records the page and hands the worker to ordinary change monitoring —
 * in one AI call, and without telling anybody anything.
 */
describe("a condition that needs a comparison", () => {
  const recorded = (summary = "The condition compares with an earlier price.") =>
    decision("comparison_required", summary);

  it("1: on the first check, records the page as the baseline and emails nobody", async () => {
    mocks.execute.mockResolvedValue(recorded());

    const run = await runRoutine("worker-1");

    expect(run.status).toBe("completed");
    expect(run.conditionState).toBe("comparison_required");
    expect(run.output).toBe("The condition compares with an earlier price.");
    expect(mocks.recordConditionJudgement.mock.calls[0][1].next).toMatchObject({
      state: "resolved",
      hash: CURRENT.contentHash,
    });
    expect(mocks.createBaseline).toHaveBeenCalledWith(
      SOURCE.id,
      expect.objectContaining({ contentHash: CURRENT.contentHash }),
      TX,
    );
    expect(allowance.reserveAiProcessing).toHaveBeenCalledTimes(1);
    expect(mocks.execute).toHaveBeenCalledTimes(1);
    expect(mocks.notifyRunOutcome).not.toHaveBeenCalled();
  });

  it("8: from undecided, on a page that has moved, keeps the old baseline so the change is still judged", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-01T12:00:00Z"));
    mocks.getWebsiteSource.mockResolvedValue({
      ...SOURCE,
      conditionCheckState: "unknown",
      conditionCheckedHash: OLD.contentHash,
      conditionCheckedAt: new Date("2026-12-01T00:00:00Z"),
    });
    mocks.getWebsiteSnapshot.mockResolvedValue(snapshotOf(OLD));
    mocks.execute.mockResolvedValue(recorded());

    const run = await runRoutine("worker-1");
    vi.useRealTimers();

    expect(run.conditionState).toBe("comparison_required");
    expect(mocks.recordConditionJudgement.mock.calls[0][1]).toMatchObject({
      expected: { state: "unknown", hash: OLD.contentHash },
      next: { state: "resolved", hash: CURRENT.contentHash },
    });
    // Not advanced: the next run compares OLD with what the page is then.
    expect(mocks.advanceIfCurrent).not.toHaveBeenCalled();
    expect(mocks.markCheckedIfCurrent).toHaveBeenCalledWith(
      SOURCE.id,
      expect.objectContaining({ contentHash: OLD.contentHash }),
      expect.any(Date),
      TX,
    );
    expect(mocks.notifyRunOutcome).not.toHaveBeenCalled();
  });

  it("a decided answer on a moved page still moves the baseline, as before", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-01T12:00:00Z"));
    mocks.getWebsiteSource.mockResolvedValue({
      ...SOURCE,
      conditionCheckState: "unknown",
      conditionCheckedHash: OLD.contentHash,
      conditionCheckedAt: new Date("2026-12-01T00:00:00Z"),
    });
    mocks.getWebsiteSnapshot.mockResolvedValue(snapshotOf(OLD));
    mocks.execute.mockResolvedValue(decision("no_match"));

    await runRoutine("worker-1");
    vi.useRealTimers();

    expect(mocks.advanceIfCurrent).toHaveBeenCalled();
    expect(mocks.markCheckedIfCurrent).not.toHaveBeenCalled();
  });

  it("11: a run that lost its lease records no comparison and moves nothing", async () => {
    mocks.execute.mockResolvedValue(recorded());
    mocks.confirm.mockResolvedValue(false);

    const run = await runRoutine("worker-1");

    expect(run.status).toBe("failed");
    expect(run.errorMessage).toBe(EXECUTION_LEASE_LOST_MESSAGE);
    expect(run.conditionState ?? null).toBeNull();
    expect(mocks.recordConditionJudgement).not.toHaveBeenCalled();
    expect(mocks.createBaseline).not.toHaveBeenCalled();
    expect(mocks.notifyRunOutcome).not.toHaveBeenCalled();
  });

  it("14: a classification that is not one of the four fails the run and records nothing", async () => {
    mocks.execute.mockResolvedValue(decision("comparison"));

    const run = await runRoutine("worker-1");

    expect(run.status).toBe("failed");
    expect(run.conditionState).toBeNull();
    expect(mocks.recordConditionJudgement).not.toHaveBeenCalled();
    expect(mocks.createBaseline).not.toHaveBeenCalled();
    expect(mocks.notifyRunOutcome.mock.calls.map(([n]) => n.kind)).not.toContain(
      "website-condition-met",
    );
  });

  describe("after the comparison was recorded", () => {
    const afterComparison = () => {
      mocks.getWebsiteSource.mockResolvedValue({
        ...SOURCE,
        conditionCheckState: "resolved",
        conditionCheckedHash: OLD.contentHash,
        conditionCheckedAt: new Date(),
      });
      mocks.getWebsiteSnapshot.mockResolvedValue(snapshotOf(OLD));
    };

    it("2: a changed page goes to the ordinary change decision at once, with both versions", async () => {
      afterComparison();
      mocks.execute.mockResolvedValue(
        answer(JSON.stringify({ notify: true, summary: "The price dropped from 10,000 to 8,000 yen." })),
      );

      const run = await runRoutine("worker-1");

      expect(run.status).toBe("completed");
      expect(run.conditionState).toBeNull();
      const request = mocks.execute.mock.calls[0][0];
      expect(request.user).toContain("PREVIOUS:");
      expect(request.user).toContain(OLD.normalizedContent);
      expect(request.user).toContain(CURRENT.normalizedContent);
      // The ordinary path: no initial check, no lease re-checks of its own.
      expect(mocks.recordConditionJudgement).not.toHaveBeenCalled();
      expect(mocks.holds).not.toHaveBeenCalled();
      expect(mocks.advanceIfCurrent).toHaveBeenCalled();
      expect(mocks.notifyRunOutcome.mock.calls.map(([n]) => n.kind)).toEqual(["website-changed"]);
    });

    it("4: the same page asks nothing", async () => {
      afterComparison();
      mocks.fetchWatchedPage.mockResolvedValue(page("<p>Blue Mug — sold out</p>"));

      const run = await runRoutine("worker-1");

      expect(run.status).toBe("completed");
      expect(allowance.reserveAiProcessing).not.toHaveBeenCalled();
      expect(mocks.execute).not.toHaveBeenCalled();
      expect(mocks.notifyRunOutcome).not.toHaveBeenCalled();
    });
  });
});
