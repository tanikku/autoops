import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The initial condition check against a real PostgreSQL.
 *
 * **What only a real database can answer.** The unit tests fix what the run
 * does with the answers a fake client gives it; they cannot say whether the
 * columns really keep what was written once the process is gone, whether an
 * edit really moves the source's `updatedAt` so that a judgement started before
 * it no longer matches, or whether a run that outlived its lease really fails
 * to overwrite the run that took over. Those are this file's questions.
 *
 * **Everything that would leave the machine is stood in**: the page fetch, the
 * model, the allowance and usage records, the entitlement and the email. The
 * run itself, the lease, the source and snapshot repositories and the
 * transaction are the real ones, against the disposable database.
 *
 * **Two processes, on purpose.** `KQ_PHASE=1` hires a worker and has its first
 * judgement come back undecided, then exits. `KQ_PHASE=2` is a new process that
 * reads that state back and checks what the next runs do with it, then runs
 * the race cases and removes every row it created. `KQ_RUN` names the fixture
 * so the second process finds the first one's rows.
 *
 * Opt-in, like every file here: see `integration/README.md`.
 */

const mocks = vi.hoisted(() => ({
  execute: vi.fn(),
  fetch: vi.fn(),
  reserve: vi.fn(),
  notify: vi.fn(),
}));

vi.mock("@/lib/prisma", async () => {
  const { PrismaPg } = await import("@prisma/adapter-pg");
  const { PrismaClient } = await import("@/lib/generated/prisma/client");
  const { requireTestDatabaseUrl } = await import("@/integration/test-database");
  return {
    prisma: new PrismaClient({
      adapter: new PrismaPg({ connectionString: requireTestDatabaseUrl() }),
    }),
  };
});
vi.mock("@/lib/ai/factory", () => ({
  createAIProvider: () => ({ mode: "real", execute: mocks.execute }),
}));
vi.mock("@/lib/watcher/fetch", () => ({ fetchWatchedPage: mocks.fetch }));
vi.mock("@/lib/usage/ai-allowance", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/usage/ai-allowance")>()),
  reserveAiProcessing: mocks.reserve,
}));
vi.mock("@/lib/usage/record", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/usage/record")>()),
  recordAIExecution: vi.fn(async () => undefined),
  recordAIFailure: vi.fn(async () => undefined),
}));
vi.mock("@/lib/entitlements/worker-execution", () => ({
  requireWorkerExecutionEntitlement: vi.fn(async () => undefined),
}));
vi.mock("@/lib/entitlements/index", () => ({
  getEffectiveEntitlement: vi.fn(async () => ({ entitled: true })),
}));
vi.mock("@/lib/notify/email-entitlement", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/notify/email-entitlement")>()),
  entitlementAllowsEmail: () => true,
}));
vi.mock("@/lib/notify/run-notification", () => ({ notifyRunOutcome: mocks.notify }));

const { prisma } = await import("@/lib/prisma");
const { runRoutine } = await import("@/lib/runs");
const { enqueueRoutine } = await import("@/lib/queue");
const { acquireExecutionLease, EXECUTION_LEASE_LOST_MESSAGE, EXECUTION_LEASE_MS } = await import(
  "@/lib/execution-lease"
);
const { resetConditionCheck, updateWebsiteSourceUrl } = await import("@/lib/website-sources");
const { normalizeWebsiteContent } = await import("@/lib/watcher/normalize");
const { CONDITION_RECHECK_INTERVAL_MS } = await import("@/lib/condition-check");

const PHASE = process.env.KQ_PHASE ?? "";
const RUN = process.env.KQ_RUN ?? "";
if (PHASE !== "" && !/^[a-z0-9-]{4,40}$/.test(RUN)) {
  throw new Error("KQ_RUN must name the fixture (a-z, 0-9, -)");
}

const USER = `kq3b-user-${RUN}`;
const CONDITION = "Notify when the Blue Mug in size M can be bought.";
const URL_A = "https://shop.example/mug";
const SOLD_OUT = "<html><body><h1>Blue Mug</h1><p>Size M: sold out</p></body></html>";
const MAYBE = "<html><body><h1>Blue Mug</h1><p>Size M: check back soon</p></body></html>";
const IN_STOCK = "<html><body><h1>Blue Mug</h1><p>Size M: in stock</p></body></html>";
const hashOf = (markup: string) => normalizeWebsiteContent(markup, "text/html").contentHash;

const PRICE_DROP = "Notify when the Blue Mug's price drops from before.";
const PRICE_10000 = "<html><body><h1>Blue Mug</h1><p>Price: 10,000 yen</p></body></html>";
const PRICE_8000 = "<html><body><h1>Blue Mug</h1><p>Price: 8,000 yen</p></body></html>";
const recordedForComparison = () => decision("comparison_required");
/** The ordinary change decision's answer (`lib/watcher/target-decision.ts`). */
const changeDecision = (notify: boolean, summary: string) => ({
  ...decision("match"),
  text: JSON.stringify({ notify, summary }),
});
const changedEmails = () => mocks.notify.mock.calls.filter(([n]) => n.kind === "website-changed");

const HOUR = 60 * 60 * 1000;

function page(markup: string, url = URL_A) {
  const body = Uint8Array.from(Buffer.from(markup, "utf-8"));
  return {
    url,
    status: 200,
    contentType: "text/html" as const,
    contentTypeHeader: "text/html; charset=utf-8",
    body,
    byteLength: body.byteLength,
  };
}

function decision(state: string) {
  return {
    text: JSON.stringify({ state, summary: `The page says size M is ${state}.` }),
    provider: "anthropic" as const,
    model: "claude-sonnet-5-5",
    usage: { inputTokens: 900, outputTokens: 60, cacheReadTokens: 0, cacheWriteTokens: null },
  };
}

/** A model call that answers only when told to. */
function heldCall() {
  let answer!: (value: ReturnType<typeof decision>) => void;
  const promise = new Promise<ReturnType<typeof decision>>((resolve) => {
    answer = resolve;
  });
  return { promise, answer };
}

/** A page fetch that returns only when told to. */
function heldFetch(markup: string) {
  let release!: () => void;
  const promise = new Promise<ReturnType<typeof page>>((resolve) => {
    release = () => resolve(page(markup));
  });
  return { promise, release };
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function untilCalled(fn: ReturnType<typeof vi.fn>, times: number) {
  for (let i = 0; i < 500 && fn.mock.calls.length < times; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  expect(fn.mock.calls.length).toBeGreaterThanOrEqual(times);
}

async function hire(id: string, overrides: { url?: string; condition?: string } = {}) {
  await prisma.routine.create({
    data: {
      id,
      userId: USER,
      name: `fixture ${id}`,
      prompt: "Report whether the mug can be bought, with the price.",
      kind: "website",
      status: "active",
      frequency: "daily",
      runAtMinutes: 540,
      targetCondition: overrides.condition ?? CONDITION,
      emailNotificationsEnabled: true,
      nextRunAt: new Date(),
    },
  });
  await prisma.websiteSource.create({
    data: { id: `${id}-source`, routineId: id, url: overrides.url ?? URL_A, conditionCheckState: "pending" },
  });
}

const source = (routineId: string) =>
  prisma.websiteSource.findUniqueOrThrow({ where: { routineId } });
const snapshot = (routineId: string) =>
  prisma.websiteSnapshot.findFirst({ where: { websiteSource: { routineId } } });
const conditionMet = () =>
  mocks.notify.mock.calls.filter(([n]) => n.kind === "website-condition-met");
const failureEmails = () => mocks.notify.mock.calls.filter(([n]) => n.kind === "failed");
const lease = async (routineId: string) => {
  const row = await prisma.routine.findUniqueOrThrow({ where: { id: routineId } });
  return { owner: row.executionOwner, until: row.executionLeaseUntil };
};
/** Moves the clock past a lease taken now, with a minute to spare. */
const pastTheLease = () => vi.setSystemTime(new Date(Date.now() + EXECUTION_LEASE_MS + 60_000));

/** What a run that outlived its lease leaves: its own row, failed, and nothing else. */
function expectLeaseLost(run: { status: string; conditionState: string | null; errorMessage: string | null }) {
  expect(run.status).toBe("failed");
  expect(run.conditionState).toBeNull();
  expect(run.errorMessage).toBe(EXECUTION_LEASE_LOST_MESSAGE);
}

beforeEach(() => {
  mocks.execute.mockReset();
  mocks.fetch.mockReset();
  mocks.reserve.mockReset().mockResolvedValue({ granted: true, usagePeriodId: null });
  mocks.notify.mockReset().mockResolvedValue(undefined);
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe.runIf(PHASE === "1")("process 1 — an undecided first judgement is written", () => {
  beforeAll(async () => {
    await prisma.user.create({ data: { id: USER, email: `${USER}@example.invalid` } });
    await hire(`${USER}-persist`);
    await hire(`${USER}-cmp-persist`, { condition: PRICE_DROP });
  });

  it("writes unknown, the judged text's hash and the time, and nothing else", async () => {
    mocks.fetch.mockResolvedValue(page(SOLD_OUT));
    mocks.execute.mockResolvedValue(decision("unknown"));

    const run = await runRoutine(`${USER}-persist`);

    expect(run.status).toBe("completed");
    expect(run.conditionState).toBe("unknown");
    const stored = await source(`${USER}-persist`);
    expect(stored.conditionCheckState).toBe("unknown");
    expect(stored.conditionCheckedHash).toBe(hashOf(SOLD_OUT));
    expect(stored.conditionCheckedAt).toBeInstanceOf(Date);
    expect(conditionMet()).toHaveLength(0);
  });

  it("1/16: a comparison records the first page, finishes the check, and tells nobody", async () => {
    const ID = `${USER}-cmp-persist`;
    mocks.fetch.mockResolvedValue(page(PRICE_10000));
    mocks.execute.mockResolvedValue(recordedForComparison());

    const run = await runRoutine(ID);

    expect(run.status).toBe("completed");
    expect(run.conditionState).toBe("comparison_required");
    const stored = await source(ID);
    expect(stored.conditionCheckState).toBe("resolved");
    expect(stored.conditionCheckedHash).toBe(hashOf(PRICE_10000));
    expect((await snapshot(ID))?.contentHash).toBe(hashOf(PRICE_10000));
    expect(mocks.reserve).toHaveBeenCalledTimes(1);
    expect(mocks.notify).not.toHaveBeenCalled();
  });
});

describe.runIf(PHASE === "2")("process 2 — the state read back by a new process", () => {
  const ID = `${USER}-persist`;
  let judgedAt: Date;
  let judgedHash: string;
  const at = (ms: number) => vi.setSystemTime(new Date(judgedAt.getTime() + ms));

  beforeAll(async () => {
    const stored = await source(ID);
    judgedAt = stored.conditionCheckedAt!;
    judgedHash = stored.conditionCheckedHash!;
  });

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
  });

  it("kept unknown, the hash and the time through the restart", async () => {
    const stored = await source(ID);
    expect(stored.conditionCheckState).toBe("unknown");
    expect(judgedHash).toBe(hashOf(SOLD_OUT));
    expect(judgedAt).toBeInstanceOf(Date);
    const run = await prisma.runHistory.findFirstOrThrow({ where: { routineId: ID } });
    expect(run.conditionState).toBe("unknown");
  });

  it("the same text asks nothing, even after six hours", async () => {
    mocks.fetch.mockResolvedValue(page(SOLD_OUT));
    at(7 * HOUR);

    const run = await runRoutine(ID);

    expect(run.status).toBe("completed");
    expect(mocks.execute).not.toHaveBeenCalled();
    expect(mocks.reserve).not.toHaveBeenCalled();
    const stored = await source(ID);
    expect(stored.conditionCheckState).toBe("unknown");
    expect(stored.conditionCheckedHash).toBe(judgedHash);
    expect(stored.conditionCheckedAt).toEqual(judgedAt);
  });

  it("changed text under six hours asks nothing — and neither does a manual run", async () => {
    mocks.fetch.mockResolvedValue(page(MAYBE));
    at(HOUR);

    const scheduled = await runRoutine(ID);
    const manual = await enqueueRoutine(ID);

    for (const run of [scheduled, manual]) {
      expect(run.status).toBe("completed");
      expect(run.conditionState).toBeNull();
    }
    expect(mocks.execute).not.toHaveBeenCalled();
    expect(mocks.reserve).not.toHaveBeenCalled();
    const stored = await source(ID);
    expect(stored.conditionCheckedHash).toBe(judgedHash);
    expect(stored.conditionCheckedAt).toEqual(judgedAt);
    // The change was not dealt with: the baseline is still the judged text.
    expect((await snapshot(ID))?.contentHash).toBe(judgedHash);
  });

  it("changed text at six hours is judged once, and the result is kept", async () => {
    mocks.fetch.mockResolvedValue(page(MAYBE));
    mocks.execute.mockResolvedValue(decision("no_match"));
    at(CONDITION_RECHECK_INTERVAL_MS);

    const run = await runRoutine(ID);

    expect(run.status).toBe("completed");
    expect(run.conditionState).toBe("no_match");
    expect(mocks.execute).toHaveBeenCalledTimes(1);
    expect(mocks.reserve).toHaveBeenCalledTimes(1);
    const stored = await source(ID);
    expect(stored.conditionCheckState).toBe("resolved");
    expect(stored.conditionCheckedHash).toBe(hashOf(MAYBE));
    expect(stored.conditionCheckedAt).toEqual(new Date(judgedAt.getTime() + CONDITION_RECHECK_INTERVAL_MS));
    expect((await snapshot(ID))?.contentHash).toBe(hashOf(MAYBE));
    expect(conditionMet()).toHaveLength(0);
  });
});

describe.runIf(PHASE === "2")("process 2 — runs and edits that overlap", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-01T00:00:00.000Z"));
  });

  /**
   * A run outlives its lease; another takes over and finishes first; the first
   * one then finishes. The older one must not overwrite anything, must not
   * announce a match, and must not release the claim of whoever holds it now.
   */
  it("a run that outlived its lease writes nothing over the run that took over", async () => {
    const ID = `${USER}-lease`;
    await hire(ID);
    mocks.fetch.mockResolvedValue(page(IN_STOCK));
    const held = heldCall();
    mocks.execute.mockReturnValueOnce(held.promise);

    const first = runRoutine(ID);
    await untilCalled(mocks.execute, 1);

    // The first run's lease lapses; the second takes it and finishes.
    vi.setSystemTime(new Date(Date.now() + EXECUTION_LEASE_MS + 60_000));
    mocks.execute.mockResolvedValueOnce(decision("match"));
    const second = await runRoutine(ID);
    expect(second.status).toBe("completed");
    expect(second.conditionState).toBe("match");
    const afterSecond = await source(ID);
    const baselineAfterSecond = await snapshot(ID);

    // Somebody else holds the worker now.
    vi.setSystemTime(new Date(Date.now() + 1000));
    const newer = await acquireExecutionLease(ID);
    expect(newer).not.toBeNull();

    // The first run comes back with its answer.
    held.answer(decision("match"));
    const late = await first;

    // G: stopped at the lease, which is checked before the version.
    expectLeaseLost(late);
    expect(await source(ID)).toEqual(afterSecond);
    expect(await snapshot(ID)).toEqual(baselineAfterSecond);
    // One match, from the run that took over — none from the late one, and no
    // failure email either.
    expect(conditionMet()).toHaveLength(1);
    expect(conditionMet()[0][0].runId).toBe(second.id);
    expect(failureEmails()).toHaveLength(0);
    // The newer claim survives the late run's release.
    const routine = await prisma.routine.findUniqueOrThrow({ where: { id: ID } });
    expect(routine.executionOwner).toBe(newer!.token);
    // Both calls were reserved before they were made, and nothing was given back.
    expect(mocks.reserve).toHaveBeenCalledTimes(2);
  });

  it.each([
    [
      "the condition changed and changed back",
      async (id: string) => {
        await prisma.routine.update({ where: { id }, data: { targetCondition: "Notify when size L can be bought." } });
        await resetConditionCheck(`${id}-source`);
        vi.setSystemTime(new Date(Date.now() + 1000));
        await prisma.routine.update({ where: { id }, data: { targetCondition: CONDITION } });
        await resetConditionCheck(`${id}-source`);
      },
    ],
    [
      "the condition changed",
      async (id: string) => {
        await prisma.routine.update({ where: { id }, data: { targetCondition: "Notify when size L can be bought." } });
        await resetConditionCheck(`${id}-source`);
      },
    ],
    [
      "the condition removed",
      async (id: string) => {
        await prisma.routine.update({ where: { id }, data: { targetCondition: null } });
        await resetConditionCheck(`${id}-source`);
      },
    ],
    [
      "the address changed",
      async (id: string) => {
        await updateWebsiteSourceUrl(id, USER, "https://shop.example/mug-v2");
        await resetConditionCheck(`${id}-source`);
      },
    ],
    [
      "the address changed and changed back",
      async (id: string) => {
        await updateWebsiteSourceUrl(id, USER, "https://shop.example/mug-v2");
        await resetConditionCheck(`${id}-source`);
        vi.setSystemTime(new Date(Date.now() + 1000));
        await updateWebsiteSourceUrl(id, USER, URL_A);
        await resetConditionCheck(`${id}-source`);
      },
    ],
  ])("an edit while the model is asked — %s — keeps nothing of the old judgement", async (name, edit) => {
    const ID = `${USER}-edit-${name.replace(/[^a-z]+/g, "-")}`.slice(0, 60);
    await hire(ID);
    mocks.fetch.mockResolvedValue(page(IN_STOCK));
    const held = heldCall();
    mocks.execute.mockReturnValueOnce(held.promise);

    const running = runRoutine(ID);
    await untilCalled(mocks.execute, 1);
    vi.setSystemTime(new Date(Date.now() + 1000));
    await edit(ID);
    const afterEdit = await source(ID);

    held.answer(decision("match"));
    const run = await running;

    expect(run.status).toBe("failed");
    expect(run.conditionState).toBeNull();
    expect(await source(ID)).toEqual(afterEdit);
    expect((await source(ID)).conditionCheckState).toBe("pending");
    expect(await snapshot(ID)).toBeNull();
    expect(conditionMet()).toHaveLength(0);
  });

  /**
   * Pausing is not an edit to what is judged, and nothing about it is in the
   * judgement's `WHERE`: a run already under way finishes, as every other kind
   * of run does when its worker is paused mid-run.
   */
  it("pausing while the model is asked does not stop the run already under way", async () => {
    const ID = `${USER}-pause`;
    await hire(ID);
    mocks.fetch.mockResolvedValue(page(IN_STOCK));
    const held = heldCall();
    mocks.execute.mockReturnValueOnce(held.promise);

    const running = runRoutine(ID);
    await untilCalled(mocks.execute, 1);
    await prisma.routine.update({ where: { id: ID }, data: { status: "paused" } });
    held.answer(decision("match"));
    const run = await running;

    expect(run.status).toBe("completed");
    expect(run.conditionState).toBe("match");
  });
});

/**
 * R4 — a run that outlived its execution lease keeps nothing of the check.
 *
 * Asked three times: before spending allowance and before asking the model
 * (reads, so a lapse right after either is still possible), and inside the
 * write, with the worker's row locked and the time read after the lock. The
 * last is what these cases rest on; the first two only save work.
 */
describe.runIf(PHASE === "2")("process 2 — a run that outlived its lease", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-01T00:00:00.000Z"));
  });

  it("A: the newer run holds the lease but has not written when the older finishes", async () => {
    const ID = `${USER}-r4-a`;
    await hire(ID);
    mocks.fetch.mockResolvedValue(page(IN_STOCK));
    const heldA = heldCall();
    const heldB = heldCall();
    mocks.execute.mockReturnValueOnce(heldA.promise).mockReturnValueOnce(heldB.promise);

    const a = runRoutine(ID);
    await untilCalled(mocks.execute, 1);
    pastTheLease();
    const b = runRoutine(ID);
    await untilCalled(mocks.execute, 2);
    const leaseOfB = await lease(ID);

    heldA.answer(decision("match"));
    const ranA = await a;

    expectLeaseLost(ranA);
    expect((await source(ID)).conditionCheckState).toBe("pending");
    expect(await snapshot(ID)).toBeNull();
    expect(conditionMet()).toHaveLength(0);
    // A gave back nothing of B's.
    expect(await lease(ID)).toEqual(leaseOfB);

    heldB.answer(decision("match"));
    const ranB = await b;

    expect(ranB.status).toBe("completed");
    expect(ranB.conditionState).toBe("match");
    const stored = await source(ID);
    expect(stored.conditionCheckState).toBe("resolved");
    expect(stored.conditionCheckedHash).toBe(hashOf(IN_STOCK));
    expect((await snapshot(ID))?.contentHash).toBe(hashOf(IN_STOCK));
    expect(conditionMet()).toHaveLength(1);
    expect(conditionMet()[0][0].runId).toBe(ranB.id);
    expect(failureEmails()).toHaveLength(0);
    // Both reserved before either lost anything; nothing is given back.
    expect(mocks.reserve).toHaveBeenCalledTimes(2);
    expect(mocks.execute).toHaveBeenCalledTimes(2);
    expect((await lease(ID)).owner).toBeNull();
  });

  it("B: lost while the page was fetched — nothing is reserved or asked", async () => {
    const ID = `${USER}-r4-b`;
    await hire(ID);
    const fetching = heldFetch(IN_STOCK);
    mocks.fetch.mockReturnValueOnce(fetching.promise);
    mocks.execute.mockResolvedValue(decision("match"));

    const a = runRoutine(ID);
    await untilCalled(mocks.fetch, 1);
    pastTheLease();
    const newer = await acquireExecutionLease(ID);
    expect(newer).not.toBeNull();

    fetching.release();
    const ranA = await a;

    expectLeaseLost(ranA);
    expect(mocks.reserve).not.toHaveBeenCalled();
    expect(mocks.execute).not.toHaveBeenCalled();
    expect((await source(ID)).conditionCheckState).toBe("pending");
    expect(await snapshot(ID)).toBeNull();
    expect(mocks.notify).not.toHaveBeenCalled();
    expect(await lease(ID)).toEqual({ owner: newer!.token, until: newer!.expiresAt });
  });

  it("C: a lapsed run releases nothing of the newer lease", async () => {
    const ID = `${USER}-r4-c`;
    await hire(ID);
    mocks.fetch.mockResolvedValue(page(IN_STOCK));
    const held = heldCall();
    mocks.execute.mockReturnValueOnce(held.promise);

    const a = runRoutine(ID);
    await untilCalled(mocks.execute, 1);
    pastTheLease();
    const newer = await acquireExecutionLease(ID);

    held.answer(decision("no_match"));
    expectLeaseLost(await a);
    expect(await lease(ID)).toEqual({ owner: newer!.token, until: newer!.expiresAt });
  });

  it("D: still its own token, but past its time, and nobody has taken over — nothing is asked", async () => {
    const ID = `${USER}-r4-d`;
    await hire(ID);
    const fetching = heldFetch(IN_STOCK);
    mocks.fetch.mockReturnValueOnce(fetching.promise);

    const a = runRoutine(ID);
    await untilCalled(mocks.fetch, 1);
    const own = await lease(ID);
    pastTheLease();

    fetching.release();
    const ranA = await a;

    expect(own.owner).not.toBeNull();
    expectLeaseLost(ranA);
    expect(mocks.reserve).not.toHaveBeenCalled();
    expect(mocks.execute).not.toHaveBeenCalled();
    expect((await source(ID)).conditionCheckState).toBe("pending");
    expect(mocks.notify).not.toHaveBeenCalled();
    // Its own lapsed lease is the one thing it gives back.
    expect((await lease(ID)).owner).toBeNull();
  });

  it("E: lapsed while reserving — the unit stays spent and the model is not asked", async () => {
    const ID = `${USER}-r4-e`;
    await hire(ID);
    mocks.fetch.mockResolvedValue(page(IN_STOCK));
    mocks.reserve.mockImplementationOnce(async () => {
      pastTheLease();
      return { granted: true, usagePeriodId: null };
    });

    const ranA = await runRoutine(ID);

    expectLeaseLost(ranA);
    expect(mocks.reserve).toHaveBeenCalledTimes(1);
    expect(mocks.execute).not.toHaveBeenCalled();
    expect((await source(ID)).conditionCheckState).toBe("pending");
    expect(await snapshot(ID)).toBeNull();
    expect(mocks.notify).not.toHaveBeenCalled();
  });

  it("F: lapsed while the model answered — the answer is not written and no match is told", async () => {
    const ID = `${USER}-r4-f`;
    await hire(ID);
    mocks.fetch.mockResolvedValue(page(IN_STOCK));
    const held = heldCall();
    mocks.execute.mockReturnValueOnce(held.promise);

    const a = runRoutine(ID);
    await untilCalled(mocks.execute, 1);
    pastTheLease();
    held.answer(decision("match"));
    const ranA = await a;

    expectLeaseLost(ranA);
    const stored = await source(ID);
    expect(stored.conditionCheckState).toBe("pending");
    expect(stored.conditionCheckedHash).toBeNull();
    expect(stored.conditionCheckedAt).toBeNull();
    expect(await snapshot(ID)).toBeNull();
    expect(mocks.notify).not.toHaveBeenCalled();
    expect(mocks.reserve).toHaveBeenCalledTimes(1);
  });

  /**
   * The write waits for the worker's row while somebody else holds it, and the
   * lease lapses during the wait. The time is read after the lock, so the wait
   * counts.
   */
  it("H: lapsed while waiting for the row lock — nothing is written", async () => {
    const ID = `${USER}-r4-h`;
    await hire(ID);
    mocks.fetch.mockResolvedValue(page(IN_STOCK));
    const held = heldCall();
    mocks.execute.mockReturnValueOnce(held.promise);

    const a = runRoutine(ID);
    await untilCalled(mocks.execute, 1);

    let unlock!: () => void;
    const gate = new Promise<void>((resolve) => {
      unlock = resolve;
    });
    let locked!: () => void;
    const isLocked = new Promise<void>((resolve) => {
      locked = resolve;
    });
    const holder = prisma.$transaction(
      async (tx) => {
        await tx.routine.updateMany({ where: { id: ID }, data: { name: `fixture ${ID}` } });
        locked();
        await gate;
      },
      { timeout: 20_000, maxWait: 20_000 },
    );
    await isLocked;

    held.answer(decision("match"));
    // Long enough for the run to be waiting on the row.
    await sleep(500);
    pastTheLease();
    unlock();
    await holder;
    const ranA = await a;

    expectLeaseLost(ranA);
    expect((await source(ID)).conditionCheckState).toBe("pending");
    expect(await snapshot(ID)).toBeNull();
    expect(mocks.notify).not.toHaveBeenCalled();
  });

  it("J: an undecided page asked again keeps its last judgement when the lease lapses", async () => {
    const ID = `${USER}-r4-j`;
    await hire(ID);
    const judgedAt = new Date(Date.now() - 7 * HOUR);
    const judged = normalizeWebsiteContent(SOLD_OUT, "text/html");
    await prisma.websiteSource.update({
      where: { id: `${ID}-source` },
      data: { conditionCheckState: "unknown", conditionCheckedHash: judged.contentHash, conditionCheckedAt: judgedAt },
    });
    await prisma.websiteSnapshot.create({
      data: {
        websiteSourceId: `${ID}-source`,
        normalizedContent: judged.normalizedContent,
        contentHash: judged.contentHash,
        lastCheckedAt: judgedAt,
      },
    });
    const before = await source(ID);
    const baselineBefore = await snapshot(ID);
    mocks.fetch.mockResolvedValue(page(IN_STOCK));
    const held = heldCall();
    mocks.execute.mockReturnValueOnce(held.promise);

    const a = runRoutine(ID);
    await untilCalled(mocks.execute, 1);
    pastTheLease();
    held.answer(decision("match"));
    const ranA = await a;

    expectLeaseLost(ranA);
    expect(await source(ID)).toEqual(before);
    expect(await snapshot(ID)).toEqual(baselineBefore);
    expect(mocks.notify).not.toHaveBeenCalled();
  });

  /**
   * K: the lapsed run's own failed row must not change what the next run's
   * failure is told. Here the run between them was refused allowance — a
   * silent failure — so the lapsed run's row is the next one the streak rule
   * would read. Read as a reported failure, it would swallow a real one.
   */
  it("K: a lapsed run's failure sends nothing and does not hide the next real failure", async () => {
    const ID = `${USER}-r4-k`;
    await hire(ID);
    mocks.fetch.mockResolvedValue(page(IN_STOCK));
    const held = heldCall();
    mocks.execute.mockReturnValueOnce(held.promise);

    const a = runRoutine(ID);
    await untilCalled(mocks.execute, 1);
    pastTheLease();
    // B takes over and is refused allowance: failed, and silent.
    mocks.reserve.mockResolvedValueOnce({ granted: false, refusal: "exhausted" });
    const ranB = await runRoutine(ID);
    expect(ranB.status).toBe("failed");

    // A's model call fails after its lease is gone.
    held.answer(Promise.reject(new Error("provider down")) as never);
    const ranA = await a;
    expectLeaseLost(ranA);
    expect(failureEmails()).toHaveLength(0);

    // A real failure on the next run is still news.
    vi.setSystemTime(new Date(Date.now() + 60_000));
    mocks.execute.mockRejectedValueOnce(new Error("provider down"));
    const ranC = await runRoutine(ID);

    expect(ranC.status).toBe("failed");
    expect(ranC.errorMessage).not.toBe(EXECUTION_LEASE_LOST_MESSAGE);
    expect(failureEmails()).toHaveLength(1);
    expect(failureEmails()[0][0].runId).toBe(ranC.id);
    expect((await source(ID)).conditionCheckState).toBe("pending");
  });

  it.each(["match", "no_match", "unknown"])(
    "L: %s with a lease held throughout is written once, and only a match is told",
    async (answered) => {
      const ID = `${USER}-r4-l-${answered.replace("_", "-")}`;
      await hire(ID);
      mocks.fetch.mockResolvedValue(page(IN_STOCK));
      mocks.execute.mockResolvedValueOnce(decision(answered));

      const ran = await runRoutine(ID);

      expect(ran.status).toBe("completed");
      expect(ran.conditionState).toBe(answered);
      const stored = await source(ID);
      expect(stored.conditionCheckState).toBe(answered === "unknown" ? "unknown" : "resolved");
      expect(stored.conditionCheckedHash).toBe(hashOf(IN_STOCK));
      expect(stored.conditionCheckedAt).toEqual(new Date("2026-12-01T00:00:00.000Z"));
      expect((await snapshot(ID))?.contentHash).toBe(hashOf(IN_STOCK));
      expect(mocks.reserve).toHaveBeenCalledTimes(1);
      expect(mocks.execute).toHaveBeenCalledTimes(1);
      expect(conditionMet()).toHaveLength(answered === "match" ? 1 : 0);
      expect(failureEmails()).toHaveLength(0);
      expect(await lease(ID)).toEqual({ owner: null, until: null });
    },
  );

  it("taking a lease moves Routine.updatedAt, as the check's lock does", async () => {
    const ID = `${USER}-r4-updated`;
    await hire(ID);
    const before = (await prisma.routine.findUniqueOrThrow({ where: { id: ID } })).updatedAt;
    vi.setSystemTime(new Date(Date.now() + 1000));

    await acquireExecutionLease(ID);

    const after = (await prisma.routine.findUniqueOrThrow({ where: { id: ID } })).updatedAt;
    expect(after.getTime()).toBeGreaterThan(before.getTime());
  });
});

/**
 * R6 — a condition that needs a comparison. Process 1 recorded the first page;
 * this process reads that back and runs the next checks, which must be ordinary
 * change monitoring: no six-hour rule, both versions to the model, the change
 * told the ordinary way.
 */
describe.runIf(PHASE === "2")("process 2 — a condition that needs a comparison", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-01T00:00:00.000Z"));
  });

  it("16 + 2: read back by a new process, the next change goes to the change decision at once", async () => {
    const ID = `${USER}-cmp-persist`;
    const stored = await source(ID);
    expect(stored.conditionCheckState).toBe("resolved");
    expect((await prisma.runHistory.findFirstOrThrow({ where: { routineId: ID } })).conditionState).toBe(
      "comparison_required",
    );
    // Well inside six hours of the record.
    vi.setSystemTime(new Date(stored.conditionCheckedAt!.getTime() + 60_000));
    mocks.fetch.mockResolvedValue(page(PRICE_8000));
    mocks.execute.mockResolvedValue(changeDecision(true, "The price dropped from 10,000 to 8,000 yen."));

    const run = await runRoutine(ID);

    expect(run.status).toBe("completed");
    expect(run.conditionState).toBeNull();
    expect(mocks.execute).toHaveBeenCalledTimes(1);
    const request = mocks.execute.mock.calls[0][0];
    expect(request.user).toContain("PREVIOUS:");
    expect(request.user).toContain("10,000 yen");
    expect(request.user).toContain("8,000 yen");
    expect((await snapshot(ID))?.contentHash).toBe(hashOf(PRICE_8000));
    expect(await source(ID)).toEqual(stored);
    expect(changedEmails()).toHaveLength(1);
    expect(conditionMet()).toHaveLength(0);
  });

  it("4: after the record, the same page asks nothing", async () => {
    const ID = `${USER}-cmp-same`;
    await hire(ID, { condition: PRICE_DROP });
    mocks.fetch.mockResolvedValue(page(PRICE_10000));
    mocks.execute.mockResolvedValueOnce(recordedForComparison());
    await runRoutine(ID);
    mocks.execute.mockClear();
    mocks.reserve.mockClear();

    vi.setSystemTime(new Date(Date.now() + 5 * 60_000));
    const run = await runRoutine(ID);

    expect(run.status).toBe("completed");
    expect(mocks.execute).not.toHaveBeenCalled();
    expect(mocks.reserve).not.toHaveBeenCalled();
    expect(mocks.notify).not.toHaveBeenCalled();
  });

  it("3: an article list recorded first, and a new article judged as a change", async () => {
    const ID = `${USER}-cmp-articles`;
    const BEFORE = "<html><body><h1>News</h1><ul><li>Dec 1 Holiday hours</li></ul></body></html>";
    const AFTER = "<html><body><h1>News</h1><ul><li>Dec 3 New library opens</li><li>Dec 1 Holiday hours</li></ul></body></html>";
    await hire(ID, { condition: "Notify when a new article is added." });
    mocks.fetch.mockResolvedValueOnce(page(BEFORE));
    mocks.execute.mockResolvedValueOnce(recordedForComparison());
    const first = await runRoutine(ID);
    expect(first.conditionState).toBe("comparison_required");

    vi.setSystemTime(new Date(Date.now() + 5 * 60_000));
    mocks.fetch.mockResolvedValueOnce(page(AFTER));
    mocks.execute.mockResolvedValueOnce(changeDecision(true, "A new article was added: New library opens."));
    const second = await runRoutine(ID);

    expect(second.status).toBe("completed");
    const request = mocks.execute.mock.calls[1][0];
    expect(request.user).toContain("PREVIOUS:");
    expect(request.user).toContain("New library opens");
    expect(changedEmails()).toHaveLength(1);
    expect(conditionMet()).toHaveLength(0);
  });

  it("8: an undecided page judged again as a comparison keeps the old baseline, so the change is still judged", async () => {
    const ID = `${USER}-cmp-from-unknown`;
    await hire(ID, { condition: PRICE_DROP });
    const judgedAt = new Date(Date.now() - 7 * HOUR);
    const judged = normalizeWebsiteContent(PRICE_10000, "text/html");
    await prisma.websiteSource.update({
      where: { id: `${ID}-source` },
      data: { conditionCheckState: "unknown", conditionCheckedHash: judged.contentHash, conditionCheckedAt: judgedAt },
    });
    await prisma.websiteSnapshot.create({
      data: {
        websiteSourceId: `${ID}-source`,
        normalizedContent: judged.normalizedContent,
        contentHash: judged.contentHash,
        lastCheckedAt: judgedAt,
      },
    });
    mocks.fetch.mockResolvedValue(page(PRICE_8000));
    mocks.execute.mockResolvedValueOnce(recordedForComparison());

    const run = await runRoutine(ID);

    expect(run.conditionState).toBe("comparison_required");
    expect((await source(ID)).conditionCheckState).toBe("resolved");
    // The baseline still holds the earlier page …
    expect((await snapshot(ID))?.contentHash).toBe(judged.contentHash);
    expect(mocks.notify).not.toHaveBeenCalled();

    // … so the very next run judges the change that happened meanwhile.
    vi.setSystemTime(new Date(Date.now() + 5 * 60_000));
    mocks.execute.mockResolvedValueOnce(changeDecision(true, "The price dropped from 10,000 to 8,000 yen."));
    await runRoutine(ID);

    expect(mocks.execute.mock.calls[1][0].user).toContain("PREVIOUS:");
    expect((await snapshot(ID))?.contentHash).toBe(hashOf(PRICE_8000));
    expect(changedEmails()).toHaveLength(1);
  });

  it("11: a run that lost its lease while asked records no comparison and leaves the check owed", async () => {
    const ID = `${USER}-cmp-lease`;
    await hire(ID, { condition: PRICE_DROP });
    mocks.fetch.mockResolvedValue(page(PRICE_10000));
    const held = heldCall();
    mocks.execute.mockReturnValueOnce(held.promise);

    const a = runRoutine(ID);
    await untilCalled(mocks.execute, 1);
    pastTheLease();
    held.answer(recordedForComparison());
    const ran = await a;

    expectLeaseLost(ran);
    expect((await source(ID)).conditionCheckState).toBe("pending");
    expect(await snapshot(ID)).toBeNull();
    expect(mocks.notify).not.toHaveBeenCalled();
  });

  it("12: a condition edited while a comparison is asked keeps nothing of it", async () => {
    const ID = `${USER}-cmp-edit`;
    await hire(ID, { condition: PRICE_DROP });
    mocks.fetch.mockResolvedValue(page(PRICE_10000));
    const held = heldCall();
    mocks.execute.mockReturnValueOnce(held.promise);

    const running = runRoutine(ID);
    await untilCalled(mocks.execute, 1);
    vi.setSystemTime(new Date(Date.now() + 1000));
    await prisma.routine.update({ where: { id: ID }, data: { targetCondition: "Notify when the price is 5,000 yen or less." } });
    await resetConditionCheck(`${ID}-source`);
    const afterEdit = await source(ID);

    held.answer(recordedForComparison());
    const run = await running;

    expect(run.status).toBe("failed");
    expect(run.conditionState).toBeNull();
    expect(await source(ID)).toEqual(afterEdit);
    expect(await snapshot(ID)).toBeNull();
    // No record and no change is told. The run itself failed on the conflict,
    // which is told as a failure — as every run overtaken by an edit is.
    expect(mocks.notify.mock.calls.map(([n]) => n.kind)).toEqual(["failed"]);
    expect(run.errorMessage).toBe("Website state changed during execution.");
  });

  it("13: a worker on the old behaviour keeps ordinary change monitoring from its first run", async () => {
    const ID = `${USER}-cmp-legacy`;
    await hire(ID, { condition: PRICE_DROP });
    await prisma.websiteSource.update({ where: { id: `${ID}-source` }, data: { conditionCheckState: null } });
    mocks.fetch.mockResolvedValueOnce(page(PRICE_10000));

    const first = await runRoutine(ID);
    expect(first.conditionState).toBeNull();
    expect(mocks.execute).not.toHaveBeenCalled();

    vi.setSystemTime(new Date(Date.now() + 5 * 60_000));
    mocks.fetch.mockResolvedValueOnce(page(PRICE_8000));
    mocks.execute.mockResolvedValueOnce(changeDecision(true, "The price dropped."));
    await runRoutine(ID);

    expect(mocks.execute.mock.calls[0][0].user).toContain("PREVIOUS:");
    expect((await source(ID)).conditionCheckState).toBeNull();
  });
});

describe.runIf(PHASE === "2")("process 2 — clean-up", () => {
  it("removes every row this fixture created", async () => {
    await prisma.runHistory.deleteMany({ where: { userId: USER } });
    await prisma.websiteSnapshot.deleteMany({ where: { websiteSource: { routine: { userId: USER } } } });
    await prisma.websiteSource.deleteMany({ where: { routine: { userId: USER } } });
    await prisma.routine.deleteMany({ where: { userId: USER } });
    await prisma.user.deleteMany({ where: { id: USER } });

    expect(await prisma.routine.count({ where: { userId: USER } })).toBe(0);
  });
});
