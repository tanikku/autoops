import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { advanceSchedule, calculateNextRunAt } from "@/lib/schedule";

/**
 * Saving an edit, and the prompt contract it has to enforce.
 *
 * A worker left on a cadence with nothing to run is a state this action can
 * create and the hire form cannot, because the status may arrive by fallback
 * rather than in the submission — so the rule has to be asked about the value
 * that will be saved, not the one that was sent.
 */

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  getRoutineForEdit: vi.fn(),
  updateRoutine: vi.fn(),
  getUserTimezone: vi.fn(),
  getUserLanguage: vi.fn(),
  getWebsiteSource: vi.fn(),
  updateWebsiteSourceUrl: vi.fn(),
  resetConditionCheck: vi.fn(),
  deleteWebsiteSnapshot: vi.fn(),
  createDiscoveryProvider: vi.fn(),
  getDiscoverySource: vi.fn(),
  saveDiscoverySource: vi.fn(),
  transaction: vi.fn(),
  lockUser: vi.fn(),
  countRoutines: vi.fn(),
  findSubscription: vi.fn(),
  createSubscription: vi.fn(),
  createUsagePeriod: vi.fn(),
  aggregateUsageCounters: vi.fn(),
  revalidatePath: vi.fn(),
  notFound: vi.fn(),
  redirect: vi.fn(),
}));

vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("next/navigation", () => ({
  notFound: mocks.notFound,
  redirect: mocks.redirect,
}));
vi.mock("@/auth", () => ({ auth: mocks.auth }));
vi.mock("@/lib/routines", () => ({
  getRoutineForEdit: mocks.getRoutineForEdit,
  updateRoutine: mocks.updateRoutine,
}));
vi.mock("@/lib/users", () => ({
  getUserTimezone: mocks.getUserTimezone,
  getUserLanguage: mocks.getUserLanguage,
}));
vi.mock("@/lib/website-sources", () => ({
  getWebsiteSource: mocks.getWebsiteSource,
  updateWebsiteSourceUrl: mocks.updateWebsiteSourceUrl,
  resetConditionCheck: mocks.resetConditionCheck,
}));
vi.mock("@/lib/website-snapshots", () => ({
  deleteWebsiteSnapshot: mocks.deleteWebsiteSnapshot,
}));
vi.mock("@/lib/discovery/factory", () => ({
  createDiscoveryProvider: mocks.createDiscoveryProvider,
}));
vi.mock("@/lib/discovery/repository", () => ({
  getDiscoverySource: mocks.getDiscoverySource,
  saveDiscoverySource: mocks.saveDiscoverySource,
}));
// The transaction is the boundary under test, so the fake runs the callback and
// hands it a marker: what the assertions want is that all three writes were
// given the *same* client, and that it was not the module's own.
vi.mock("@/lib/prisma", () => ({
  prisma: { $transaction: mocks.transaction },
}));

// **The emailing-worker choice runs for real**, against these: the chosen
// worker as the account reads it, and the writes a choice makes.
const emailChoice = vi.hoisted(() => ({
  findChosen: vi.fn(),
  switchOff: vi.fn(),
  setChosen: vi.fn(),
  clearChosen: vi.fn(),
}));

/**
 * The client a transaction hands its callback.
 *
 * **It carries the two tables the account quota reads**, so the quota runs for
 * real rather than being stood in for: turning a worker on has to lock the
 * account, count what is already active, and write — all in the transaction
 * the marker identifies.
 */
const TX = {
  tag: "transaction-client",
  user: { update: mocks.lockUser },
  routine: {
    count: mocks.countRoutines,
    findFirst: emailChoice.findChosen,
    updateMany: emailChoice.switchOff,
  },
  // **The trial runs for real here too**, for the same reason the quota does:
  // turning on an account's first worker is what starts one, and a stub of it
  // would leave the boundary untested in the only place it exists. See
  // `startTrialOnFirstWorkerActivation`.
  subscription: {
    findUnique: mocks.findSubscription,
    create: mocks.createSubscription,
    update: emailChoice.setChosen,
    updateMany: emailChoice.clearChosen,
  },
  usagePeriod: { create: mocks.createUsagePeriod },
  // **What the account already spent on AI, carried into the trial.** Read
  // from the product's own counters rather than the cost telemetry — see
  // `startTrialOnFirstWorkerActivation`.
  usageCounter: { aggregate: mocks.aggregateUsageCounters },
} as const;

const { updateRoutineAction } = await import(
  "@/app/dashboard/workers/[id]/edit/actions"
);
// The limit itself belongs to the quota module; these read it rather than
// restating it, so raising it does not silently leave these testing nothing.
/**
 * The active limit these tests run against.
 *
 * **Read from the catalogue, not written down.** The account in this file has
 * no entitlement, so the quota judges it by what a trial allows — the same
 * number the trial it is about to start will carry. Stating it as a constant
 * here would be a second opinion about a plan.
 */
const ACTIVE_WORKER_LIMIT = (await import("@/lib/plans")).getPlanDefinition(
  "trial",
).activeWorkerLimit;

class RedirectSignal extends Error {}
class NotFoundSignal extends Error {}

/** The worker as it stands before the edit. */
function stored(overrides?: Record<string, unknown>) {
  return {
    id: "worker-1",
    userId: "google-sub-1",
    name: "Daily digest",
    description: "",
    prompt: "Summarise today's news.",
    kind: "prompt",
    status: "draft",
    frequency: "manual",
    runAtMinutes: null,
    runAtWeekday: null,
    runAtDay: null,
    nextRunAt: null,
    emailNotificationsEnabled: false,
    createdAt: new Date("2026-08-01T00:00:00.000Z"),
    updatedAt: new Date("2026-08-01T00:00:00.000Z"),
    ...overrides,
  };
}

/** What the form submits. Anything omitted here is omitted from the post. */
function form(fields: Record<string, string>) {
  const data = new FormData();
  data.set("name", "Daily digest");
  for (const [key, value] of Object.entries(fields)) {
    data.set(key, value);
  }
  return data;
}

function save(data: FormData) {
  return updateRoutineAction("worker-1", null, data);
}

beforeEach(() => {
  mocks.auth.mockReset().mockResolvedValue({
    user: { id: "google-sub-1", email: "someone@example.com", name: null, image: null },
  });
  mocks.getRoutineForEdit.mockReset().mockResolvedValue(stored());
  mocks.updateRoutine.mockReset().mockResolvedValue(stored());
  mocks.getWebsiteSource.mockReset().mockResolvedValue(null);
  mocks.updateWebsiteSourceUrl.mockReset().mockResolvedValue(true);
  mocks.resetConditionCheck.mockReset().mockResolvedValue(undefined);
  mocks.deleteWebsiteSnapshot.mockReset().mockResolvedValue(1);
  mocks.createDiscoveryProvider.mockReset().mockReturnValue({
    available: true,
    provider: { source: "youtube", search: vi.fn() },
  });
  mocks.getDiscoverySource.mockReset().mockResolvedValue(null);
  mocks.saveDiscoverySource
    .mockReset()
    .mockResolvedValue({ id: "discovery-source-1" });
  mocks.transaction
    .mockReset()
    .mockImplementation((run: (tx: unknown) => Promise<unknown>) => run(TX));
  mocks.lockUser.mockReset().mockResolvedValue({ id: "google-sub-1" });
  // No entitlement, which is the ordinary state of an account that has not
  // bought anything and been given nothing.
  mocks.findSubscription.mockReset().mockResolvedValue(null);
  mocks.createSubscription.mockReset().mockResolvedValue({ id: "subscription-1" });
  mocks.createUsagePeriod.mockReset().mockResolvedValue({ id: "usage-period-1" });
  mocks.aggregateUsageCounters
    .mockReset()
    .mockResolvedValue({ _sum: { used: null } });
  // An account with room to turn another worker on, unless a test says so.
  mocks.countRoutines.mockReset().mockResolvedValue(0);
  mocks.getUserTimezone.mockReset().mockResolvedValue("UTC");
  // English by default, so the assertions above stay about what was saved
  // rather than about what it was called.
  mocks.getUserLanguage.mockReset().mockResolvedValue("en");
  mocks.revalidatePath.mockReset();
  mocks.notFound.mockReset().mockImplementation(() => {
    throw new NotFoundSignal();
  });
  mocks.redirect.mockReset().mockImplementation(() => {
    throw new RedirectSignal();
  });
  vi.spyOn(console, "error").mockImplementation(() => {});
});

/**
 * Turning email notifications on and off.
 *
 * **The column is written on every save, in both directions.** A checkbox that
 * is not ticked submits nothing, so an action that only wrote the field when it
 * arrived would be able to turn notifications on and never off again — the
 * worker would keep emailing and the form would keep showing the box unticked.
 */
describe("updateRoutineAction — email notifications", () => {
  it("turns them on when the box was ticked", async () => {
    const result = await save(
      form({
      emailNotificationsEnabledInitial: "false", status: "draft", frequency: "manual", emailNotificationsEnabled: "on" }),
    );

    expect(result?.status).toBe("success");
    // Inside the account's transaction: email may move the account's choice.
    expect(mocks.updateRoutine).toHaveBeenCalledWith(
      "worker-1",
      expect.objectContaining({ emailNotificationsEnabled: true }),
      "google-sub-1",
      TX,
    );
  });

  it("turns them off when the box was not ticked", async () => {
    mocks.getRoutineForEdit.mockResolvedValue(
      stored({ emailNotificationsEnabled: true }),
    );

    const result = await save(form({
      emailNotificationsEnabledInitial: "true", status: "draft", frequency: "manual" }));

    expect(result?.status).toBe("success");
    // Inside the account's transaction: email may move the account's choice.
    expect(mocks.updateRoutine).toHaveBeenCalledWith(
      "worker-1",
      expect.objectContaining({ emailNotificationsEnabled: false }),
      "google-sub-1",
      TX,
    );
  });

  /** A rejected save must not quietly untick what the person had just ticked. */
  it("carries the setting back with a rejected submission", async () => {
    const result = await save(
      form({ name: "", emailNotificationsEnabled: "on" }),
    );

    expect(result?.status).toBe("error");
    expect(result?.values?.emailNotificationsEnabled).toBe(true);
    expect(mocks.updateRoutine).not.toHaveBeenCalled();
  });
});

/**
 * Turning a worker on, when the account has only so many it may run at once.
 *
 * **Only the transition asks.** A worker that is already active is part of the
 * count rather than an addition to it, so editing one must not be refused
 * because the account is full — it is what the account is full *of*. What has
 * to hold is that the answer and the write are the same transaction: a decision
 * committed on its own is a decision about a moment that has passed.
 *
 * The limit itself is fixed in `lib/worker-quota.test.ts`; what these fix is
 * which edits ask, and what an account at its limit is told.
 */
describe("updateRoutineAction — the active-worker limit", () => {
  /** A worker that is on, and one the account has yet to turn on. */
  const paused = () => stored({ status: "paused" });
  const draft = () => stored({ status: "draft" });

  it("turns a paused worker on when there is room", async () => {
    mocks.getRoutineForEdit.mockResolvedValue(paused());
    mocks.countRoutines.mockResolvedValue(ACTIVE_WORKER_LIMIT - 1);

    const result = await save(form({ status: "active", frequency: "manual" }));

    expect(result?.status).toBe("success");
    expect(mocks.updateRoutine).toHaveBeenCalledTimes(1);
  });

  it("refuses to turn one on when the account is at its limit", async () => {
    mocks.getRoutineForEdit.mockResolvedValue(paused());
    mocks.countRoutines.mockResolvedValue(ACTIVE_WORKER_LIMIT);

    const result = await save(form({ status: "active", frequency: "manual" }));

    expect(result?.status).toBe("error");
    expect(mocks.updateRoutine).not.toHaveBeenCalled();
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });

  it("refuses a draft the same way", async () => {
    mocks.getRoutineForEdit.mockResolvedValue(draft());
    mocks.countRoutines.mockResolvedValue(ACTIVE_WORKER_LIMIT);

    expect(
      (await save(form({ status: "active", frequency: "manual" })))?.status,
    ).toBe("error");
    expect(mocks.updateRoutine).not.toHaveBeenCalled();
  });

  it("says so under the Status control, keeping what was typed", async () => {
    mocks.getRoutineForEdit.mockResolvedValue(paused());
    mocks.countRoutines.mockResolvedValue(ACTIVE_WORKER_LIMIT);

    const result = await save(
      form({ name: "Renamed", status: "active", frequency: "manual" }),
    );

    expect(result?.errors?.status).toBe(
      `You can have ${ACTIVE_WORKER_LIMIT} active Workers at a time. Pause one to activate another.`,
    );
    expect(result?.message).toBe(result?.errors?.status);
    expect(result?.values?.name).toBe("Renamed");
  });

  it("says it in Japanese for an account that reads Japanese", async () => {
    mocks.getUserLanguage.mockResolvedValue("ja");
    mocks.getRoutineForEdit.mockResolvedValue(paused());
    mocks.countRoutines.mockResolvedValue(ACTIVE_WORKER_LIMIT);

    const result = await save(form({ status: "active", frequency: "manual" }));

    expect(result?.errors?.status).toBe(
      `同時に Active にできる Worker は ${ACTIVE_WORKER_LIMIT} 個までです。別の Worker を Active にするには、どれかを一時停止してください。`,
    );
  });

  it("counts only this account's active workers", async () => {
    mocks.getRoutineForEdit.mockResolvedValue(paused());

    await save(form({ status: "active", frequency: "manual" }));

    expect(mocks.countRoutines).toHaveBeenCalledWith({
      where: { userId: "google-sub-1", status: "active" },
    });
  });

  it("locks the account, counts, then writes — in that order", async () => {
    mocks.getRoutineForEdit.mockResolvedValue(paused());

    await save(form({ status: "active", frequency: "manual" }));

    expect(mocks.lockUser.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.countRoutines.mock.invocationCallOrder[0],
    );
    expect(mocks.countRoutines.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.updateRoutine.mock.invocationCallOrder[0],
    );
    // And all of it in the transaction the write belongs to.
    expect(mocks.updateRoutine).toHaveBeenCalledWith(
      "worker-1",
      expect.anything(),
      "google-sub-1",
      TX,
    );
  });

  it("asks nothing of the quota when editing a worker that is already on", async () => {
    mocks.getRoutineForEdit.mockResolvedValue(stored({ status: "active" }));
    mocks.countRoutines.mockResolvedValue(ACTIVE_WORKER_LIMIT);

    const result = await save(
      form({ name: "Renamed", status: "active", frequency: "manual" }),
    );

    expect(result?.status).toBe("success");
    expect(mocks.lockUser).not.toHaveBeenCalled();
    expect(mocks.countRoutines).not.toHaveBeenCalled();
  });

  it("lets a full account turn a worker off", async () => {
    mocks.getRoutineForEdit.mockResolvedValue(stored({ status: "active" }));
    mocks.countRoutines.mockResolvedValue(ACTIVE_WORKER_LIMIT);

    const result = await save(form({ status: "paused", frequency: "manual" }));

    expect(result?.status).toBe("success");
    expect(mocks.countRoutines).not.toHaveBeenCalled();
  });

  it("asks nothing when a paused worker stays paused", async () => {
    mocks.getRoutineForEdit.mockResolvedValue(paused());

    await save(form({ status: "paused", frequency: "manual" }));

    expect(mocks.countRoutines).not.toHaveBeenCalled();
  });

  /**
   * **A manual worker spends a slot too.** Nothing schedules it, and that is
   * deliberately not the question: the limit is about the state somebody can
   * see on the dashboard.
   */
  it("counts a manual worker being turned on", async () => {
    mocks.getRoutineForEdit.mockResolvedValue(paused());
    mocks.countRoutines.mockResolvedValue(ACTIVE_WORKER_LIMIT);

    expect(
      (await save(form({ status: "active", frequency: "manual" })))?.status,
    ).toBe("error");
  });

  it("moves the address and the baseline in the same transaction as the check", async () => {
    mocks.getRoutineForEdit.mockResolvedValue(
      stored({ status: "paused", kind: "website" }),
    );
    mocks.getWebsiteSource.mockResolvedValue({
      id: "source-1",
      url: "https://example.com/old",
    });

    const result = await save(
      form({
        status: "active",
        frequency: "manual",
        prompt: "Summarise what changed.",
        websiteUrl: "https://example.com/new",
      }),
    );

    expect(result?.status).toBe("success");
    expect(mocks.transaction).toHaveBeenCalledTimes(1);
    expect(mocks.updateWebsiteSourceUrl).toHaveBeenCalledWith(
      "worker-1",
      "google-sub-1",
      "https://example.com/new",
      TX,
    );
    expect(mocks.deleteWebsiteSnapshot).toHaveBeenCalledWith("source-1", TX);
  });

  it("touches neither the address nor the baseline when the quota refuses", async () => {
    mocks.getRoutineForEdit.mockResolvedValue(
      stored({ status: "paused", kind: "website" }),
    );
    mocks.getWebsiteSource.mockResolvedValue({
      id: "source-1",
      url: "https://example.com/old",
    });
    mocks.countRoutines.mockResolvedValue(ACTIVE_WORKER_LIMIT);

    await save(
      form({
        status: "active",
        frequency: "manual",
        prompt: "Summarise what changed.",
        websiteUrl: "https://example.com/new",
      }),
    );

    expect(mocks.updateWebsiteSourceUrl).not.toHaveBeenCalled();
    expect(mocks.deleteWebsiteSnapshot).not.toHaveBeenCalled();
  });

  it("keeps a database failure a database failure", async () => {
    mocks.getRoutineForEdit.mockResolvedValue(paused());
    mocks.countRoutines.mockRejectedValue(new Error("connection terminated"));

    const result = await save(form({ status: "active", frequency: "manual" }));

    expect(result?.message).toBe("Could not save the worker.");
    expect(result?.errors?.status).toBeUndefined();
    expect(console.error).toHaveBeenCalled();
  });

  /**
   * **Turning a worker on is not a schedule change**, so the pending slot it
   * already had is left exactly where it was — including one in the past, which
   * the next tick will pick up. That is the existing catch-up behaviour and the
   * quota does not touch it.
   */
  it("still leaves the pending slot alone when only the status changes", async () => {
    mocks.getRoutineForEdit.mockResolvedValue(paused());

    await save(form({ status: "active", frequency: "manual" }));

    const [, update] = mocks.updateRoutine.mock.calls[0];
    expect(update).not.toHaveProperty("nextRunAt");
  });
});

describe("updateRoutineAction — the prompt contract", () => {
  it("A: a draft with no prompt stays saveable", async () => {
    mocks.getRoutineForEdit.mockResolvedValue(stored({ prompt: "" }));

    const result = await save(
      form({ prompt: "", status: "draft", frequency: "manual" }),
    );

    expect(result?.status).toBe("success");
    expect(mocks.updateRoutine).toHaveBeenCalledTimes(1);
  });

  it("B: a draft with no prompt cannot be put on a schedule", async () => {
    mocks.getRoutineForEdit.mockResolvedValue(stored({ prompt: "" }));

    const result = await save(
      form({ prompt: "", status: "active", frequency: "daily" }),
    );

    expect(result?.status).toBe("error");
    expect(result?.errors?.prompt).toBe(
      "Prompt is required for scheduled active workers.",
    );
    expect(mocks.updateRoutine).not.toHaveBeenCalled();
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });

  it("C: the same worker goes active once it has a prompt", async () => {
    mocks.getRoutineForEdit.mockResolvedValue(stored({ prompt: "" }));

    const result = await save(
      form({ prompt: "Summarise today.", status: "active", frequency: "daily" }),
    );

    expect(result?.status).toBe("success");
    expect(mocks.updateRoutine).toHaveBeenCalledTimes(1);
  });

  /** The one that breaks a worker already running on a schedule. */
  it("D: a scheduled active worker cannot have its prompt emptied", async () => {
    mocks.getRoutineForEdit.mockResolvedValue(
      stored({ status: "active", frequency: "daily", runAtMinutes: 540 }),
    );

    const result = await save(
      form({ prompt: "", status: "active", frequency: "daily", runAt: "09:00" }),
    );

    expect(result?.status).toBe("error");
    expect(mocks.updateRoutine).not.toHaveBeenCalled();
  });

  /**
   * Status and prompt arrive together, so stepping down and clearing it is one
   * save rather than two — there is no order in which this is rejected.
   */
  it("E: clearing the prompt while stepping down to draft is allowed", async () => {
    mocks.getRoutineForEdit.mockResolvedValue(
      stored({ status: "active", frequency: "daily", runAtMinutes: 540 }),
    );

    const result = await save(
      form({ prompt: "", status: "draft", frequency: "daily", runAt: "09:00" }),
    );

    expect(result?.status).toBe("success");
    expect(mocks.updateRoutine).toHaveBeenCalledTimes(1);
  });

  it("F: changing only the schedule leaves the prompt rule satisfied", async () => {
    mocks.getRoutineForEdit.mockResolvedValue(
      stored({ status: "active", frequency: "daily", runAtMinutes: 540 }),
    );

    const result = await save(
      form({
        prompt: "Summarise today's news.",
        status: "active",
        frequency: "weekly",
        runAt: "09:00",
        runAtWeekday: "3",
      }),
    );

    expect(result?.status).toBe("success");
    expect(mocks.updateRoutine.mock.calls[0][1]).toHaveProperty("nextRunAt");
  });

  /**
   * The fallbacks are what a submission that leaves a field out lands on, and
   * the rule has to be asked about those rather than about the absence.
   */
  it("G: a submission with no status is judged against the status it will keep", async () => {
    mocks.getRoutineForEdit.mockResolvedValue(
      stored({ status: "active", frequency: "daily", runAtMinutes: 540 }),
    );

    const result = await save(form({ prompt: "", frequency: "daily" }));

    expect(result?.status).toBe("error");
    expect(result?.errors?.prompt).toBeDefined();
    expect(mocks.updateRoutine).not.toHaveBeenCalled();
  });

  it("H: a submission with no frequency is judged against the cadence it will keep", async () => {
    mocks.getRoutineForEdit.mockResolvedValue(
      stored({ status: "active", frequency: "weekly", runAtWeekday: 3 }),
    );

    const result = await save(form({ prompt: "", status: "active" }));

    expect(result?.status).toBe("error");
    expect(result?.errors?.prompt).toBeDefined();
    expect(mocks.updateRoutine).not.toHaveBeenCalled();
  });

  it("leaves an active manual worker free to have no prompt", async () => {
    mocks.getRoutineForEdit.mockResolvedValue(
      stored({ status: "active", frequency: "manual" }),
    );

    const result = await save(
      form({ prompt: "", status: "active", frequency: "manual" }),
    );

    expect(result?.status).toBe("success");
  });
});

/**
 * A separate concern at the other end of the same function: whether the write
 * landed at all. Nothing here is about the prompt.
 */
describe("updateRoutineAction — a write that matched no row", () => {
  it("does not report success when nothing was updated", async () => {
    mocks.updateRoutine.mockResolvedValue(null);

    const result = await save(form({ prompt: "Summarise today." }));

    expect(result?.status).toBe("error");
    expect(result?.message).toBe("Worker not found.");
  });

  it("does not revalidate anything when nothing was updated", async () => {
    mocks.updateRoutine.mockResolvedValue(null);

    await save(form({ prompt: "Summarise today." }));

    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });

  it("hands the submitted values back so the form keeps them", async () => {
    mocks.updateRoutine.mockResolvedValue(null);

    const result = await save(form({ prompt: "Summarise today." }));

    expect(result?.values?.prompt).toBe("Summarise today.");
  });

  it("still reports success, and revalidates, when a row was updated", async () => {
    const result = await save(form({ prompt: "Summarise today." }));

    expect(result?.status).toBe("success");
    expect(result?.message).toBe('Worker "Daily digest" saved.');
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/dashboard/workers");
    // Home too: its active count moves with a worker's status, and its activity
    // rows carry the worker's name.
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/dashboard");
    expect(mocks.revalidatePath).toHaveBeenCalledWith(
      "/dashboard/workers/worker-1",
    );
  });

  it("reports a write that threw as a failure rather than as a missing worker", async () => {
    mocks.updateRoutine.mockRejectedValue(new Error("connection terminated"));

    const result = await save(form({ prompt: "Summarise today." }));

    expect(result?.message).toBe("Could not save the worker.");
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });
});

describe("updateRoutineAction — ownership", () => {
  it("404s on a worker that is not the signed-in owner's", async () => {
    mocks.getRoutineForEdit.mockResolvedValue(null);

    await expect(save(form({ prompt: "x" }))).rejects.toBeInstanceOf(
      NotFoundSignal,
    );
    expect(mocks.updateRoutine).not.toHaveBeenCalled();
  });
});

/**
 * Editing a worker that watches a page.
 *
 * Two things are being held apart, and they are easy to confuse because both
 * are "saving an edit". Changing what a worker *says* — its name, its
 * instructions, when it runs — says nothing about the page it watches, and must
 * leave the baseline alone: losing it means the next run reports a page it has
 * already reported. Changing *which page* it watches invalidates the baseline
 * completely, because a baseline only means anything against the page it came
 * from.
 *
 * So the question every test here asks is which of those happened, and the
 * answer is decided by comparing canonical URLs — never the strings as typed.
 */
describe("updateRoutineAction — website workers", () => {
  const WATCHED = "https://example.com/news";
  const MOVED = "https://example.com/updates";

  function website(fields?: Record<string, string>) {
    return form({
      websiteUrl: WATCHED,
      prompt: "Tell me what changed.",
      ...fields,
    });
  }

  beforeEach(() => {
    mocks.getRoutineForEdit.mockResolvedValue(
      stored({ kind: "website", prompt: "Tell me what changed." }),
    );
    mocks.updateRoutine.mockResolvedValue(
      stored({ kind: "website", prompt: "Tell me what changed." }),
    );
    mocks.getWebsiteSource.mockResolvedValue({
      id: "source-1",
      routineId: "worker-1",
      url: WATCHED,
      createdAt: new Date("2026-08-01T00:00:00.000Z"),
      updatedAt: new Date("2026-08-01T00:00:00.000Z"),
    });
  });

  describe("when the page is the same one", () => {
    it("saves without touching the source or the baseline", async () => {
      const result = await save(website({ name: "Renamed" }));

      expect(result?.status).toBe("success");
      expect(mocks.updateRoutine).toHaveBeenCalledTimes(1);
      expect(mocks.transaction).not.toHaveBeenCalled();
      expect(mocks.updateWebsiteSourceUrl).not.toHaveBeenCalled();
      expect(mocks.deleteWebsiteSnapshot).not.toHaveBeenCalled();
    });

    /**
     * The fragment is never sent, so `parseWatchUrl` drops it — which means an
     * address written with one is the same page as the address without it.
     * Comparing what was typed would call that a move and spend the baseline.
     */
    it.each([
      ["a fragment", `${WATCHED}#section`],
      ["surrounding space", `  ${WATCHED}  `],
      ["a redundant port", "https://example.com:443/news"],
      ["a capitalised host", "https://Example.com/news"],
    ])("treats %s as the same page", async (_label, websiteUrl) => {
      const result = await save(website({ websiteUrl }));

      expect(result?.status).toBe("success");
      expect(mocks.deleteWebsiteSnapshot).not.toHaveBeenCalled();
      expect(mocks.transaction).not.toHaveBeenCalled();
    });

    it.each([
      ["the instructions", { prompt: "Say what moved." }],
      ["the name", { name: "Renamed" }],
      ["the description", { description: "Now with a description." }],
      ["the status", { status: "paused" }],
      ["the cadence", { frequency: "daily", runAt: "09:00" }],
      ["it to manual", { frequency: "manual" }],
    ])("keeps the baseline when %s changes", async (_label, fields) => {
      await save(website(fields));

      expect(mocks.deleteWebsiteSnapshot).not.toHaveBeenCalled();
    });
  });

  describe("when the page changes", () => {
    it("updates the worker, the address and the baseline in one transaction", async () => {
      const result = await save(website({ websiteUrl: MOVED }));

      expect(result?.status).toBe("success");
      expect(mocks.transaction).toHaveBeenCalledTimes(1);
      expect(mocks.updateRoutine).toHaveBeenCalledWith(
        "worker-1",
        expect.any(Object),
        "google-sub-1",
        TX,
      );
      expect(mocks.updateWebsiteSourceUrl).toHaveBeenCalledWith(
        "worker-1",
        "google-sub-1",
        MOVED,
        TX,
      );
      expect(mocks.deleteWebsiteSnapshot).toHaveBeenCalledWith("source-1", TX);
    });

    it("throws the baseline away only after the address has moved", async () => {
      await save(website({ websiteUrl: MOVED }));

      expect(
        mocks.updateWebsiteSourceUrl.mock.invocationCallOrder[0],
      ).toBeLessThan(mocks.deleteWebsiteSnapshot.mock.invocationCallOrder[0]);
    });

    /**
     * A worker edited before it has ever run has no baseline yet, and that is
     * ordinary rather than a problem — otherwise a brand-new website worker
     * would be the only kind whose address could not be corrected.
     */
    it("succeeds when there is no baseline to throw away", async () => {
      mocks.deleteWebsiteSnapshot.mockResolvedValue(0);

      const result = await save(website({ websiteUrl: MOVED }));

      expect(result?.status).toBe("success");
    });

    it("does not report a save when the address could not be moved", async () => {
      mocks.updateWebsiteSourceUrl.mockResolvedValue(false);

      const result = await save(website({ websiteUrl: MOVED }));

      expect(result?.status).toBe("error");
      expect(mocks.revalidatePath).not.toHaveBeenCalled();
    });

    it("does not report a save when the baseline could not be thrown away", async () => {
      mocks.deleteWebsiteSnapshot.mockRejectedValue(new Error("boom"));

      const result = await save(website({ websiteUrl: MOVED }));

      expect(result?.status).toBe("error");
      expect(result?.message).toBe("Could not save the worker.");
      expect(mocks.revalidatePath).not.toHaveBeenCalled();
    });

    it("does not report a save when the worker was deleted mid-save", async () => {
      mocks.updateRoutine.mockResolvedValue(null);

      const result = await save(website({ websiteUrl: MOVED }));

      expect(result?.status).toBe("error");
      expect(result?.message).toBe("Worker not found.");
      expect(mocks.revalidatePath).not.toHaveBeenCalled();
    });
  });

  describe("what it will not save", () => {
    it.each([
      ["blank", ""],
      ["not a URL at all", "example"],
      ["a scheme this does not fetch", "ftp://example.com/news"],
      ["carrying credentials", "https://user:pass@example.com/news"],
      ["on another port", "https://example.com:8443/news"],
      ["nothing but a scheme", "https://"],
    ])("refuses an address that is %s", async (_label, websiteUrl) => {
      const result = await save(website({ websiteUrl }));

      expect(result?.status).toBe("error");
      expect(result?.errors?.websiteUrl).toBeDefined();
      expect(mocks.updateRoutine).not.toHaveBeenCalled();
      expect(mocks.deleteWebsiteSnapshot).not.toHaveBeenCalled();
    });

    it("refuses an address longer than the limit", async () => {
      const long = `https://example.com/${"a".repeat(8_192)}`;

      const result = await save(website({ websiteUrl: long }));

      expect(result?.errors?.websiteUrl).toBeDefined();
      expect(mocks.updateRoutine).not.toHaveBeenCalled();
    });

    it.each([
      ["blank", ""],
      ["only whitespace", "   "],
    ])("refuses instructions that are %s", async (_label, prompt) => {
      const result = await save(website({ prompt }));

      expect(result?.status).toBe("error");
      expect(result?.errors?.prompt).toBeDefined();
      expect(mocks.updateRoutine).not.toHaveBeenCalled();
    });

    /** Stricter than a prompt worker: nothing about the status relaxes it. */
    it("requires instructions even on a manual draft", async () => {
      const result = await save(
        website({ prompt: "", status: "draft", frequency: "manual" }),
      );

      expect(result?.errors?.prompt).toBeDefined();
    });

    it("accepts instructions exactly at the limit", async () => {
      const result = await save(website({ prompt: "a".repeat(10_000) }));

      expect(result?.status).toBe("success");
    });

    it("refuses instructions past the limit", async () => {
      const result = await save(website({ prompt: "a".repeat(10_001) }));

      expect(result?.errors?.prompt).toBeDefined();
      expect(mocks.updateRoutine).not.toHaveBeenCalled();
    });

    it("keeps the address in the values it hands back", async () => {
      const result = await save(website({ name: "", websiteUrl: MOVED }));

      expect(result?.values?.websiteUrl).toBe(MOVED);
    });
  });

  /**
   * A website worker with nothing to watch is a state that should not exist.
   * Saving the form as though it were a prompt worker would make it permanent —
   * the conversion this whole boundary refuses, arrived at by accident.
   */
  it("refuses to save a website worker that has no page", async () => {
    mocks.getWebsiteSource.mockResolvedValue(null);

    const result = await save(website());

    expect(result?.status).toBe("error");
    expect(mocks.updateRoutine).not.toHaveBeenCalled();
    expect(mocks.transaction).not.toHaveBeenCalled();
  });
});

/**
 * What a worker is cannot be edited.
 *
 * The type system carries most of this — `updateRoutine` takes a
 * `Partial<RoutineInput>`, which has no kind in it, so there is no value it
 * could be handed that would write one. What the tests add is the boundary
 * either side: a submission claiming a kind is read past, and a stored kind
 * nothing recognises stops the save rather than being repaired into one.
 */
describe("updateRoutineAction — the kind cannot be edited", () => {
  it.each(["website", "webhook", ""])(
    "ignores a submitted kind of %s on a prompt worker",
    async (kind) => {
      const result = await save(form({ prompt: "Summarise.", kind }));

      expect(result?.status).toBe("success");
      expect(mocks.updateRoutine).toHaveBeenCalledWith(
        "worker-1",
        expect.not.objectContaining({ kind: expect.anything() }),
        "google-sub-1",
      );
      expect(mocks.getWebsiteSource).not.toHaveBeenCalled();
      expect(mocks.updateWebsiteSourceUrl).not.toHaveBeenCalled();
      expect(mocks.deleteWebsiteSnapshot).not.toHaveBeenCalled();
    },
  );

  it("ignores a submitted kind of prompt on a website worker", async () => {
    mocks.getRoutineForEdit.mockResolvedValue(stored({ kind: "website" }));
    mocks.getWebsiteSource.mockResolvedValue({
      id: "source-1",
      routineId: "worker-1",
      url: "https://example.com/news",
      createdAt: new Date("2026-08-01T00:00:00.000Z"),
      updatedAt: new Date("2026-08-01T00:00:00.000Z"),
    });

    // Reads as a website worker throughout: the address is still required, and
    // leaving it out is what proves the submitted kind was not believed.
    const result = await save(form({ kind: "prompt", prompt: "Summarise." }));

    expect(result?.status).toBe("error");
    expect(result?.errors?.websiteUrl).toBeDefined();
  });

  /**
   * `getRoutineForEdit` answers null for a kind it cannot read, which is the
   * same answer it gives for somebody else's worker — in both cases there is
   * nothing here this caller may change.
   */
  it("404s rather than editing a worker of an unrecognised kind", async () => {
    mocks.getRoutineForEdit.mockResolvedValue(null);

    await expect(save(form({ prompt: "x" }))).rejects.toBeInstanceOf(
      NotFoundSignal,
    );
    expect(mocks.updateRoutine).not.toHaveBeenCalled();
  });
});

/**
 * What saving a worker says back, in the account's language.
 *
 * **The worker inside the sentence is the owner's**, and so is everything the
 * form saved: a language decides the wording of the answer and nothing about
 * what was written.
 */
describe("updateRoutineAction — the words it answers in", () => {
  beforeEach(() => {
    mocks.getUserLanguage.mockResolvedValue("ja");
  });

  it("says a worker was saved, keeping its name as typed", async () => {
    const result = await save(form({ name: "宝塚市 パブリック・コメント" }));

    expect(result).toMatchObject({
      status: "success",
      message: "Worker「宝塚市 パブリック・コメント」を保存しました。",
    });
  });

  it("refuses a blank name in Japanese", async () => {
    const result = await save(form({ name: "" }));

    expect(result?.message).toBe("名前は必須です。");
    expect(result?.errors?.name).toBe("名前は必須です。");
  });

  it("says a worker was not found in Japanese", async () => {
    mocks.updateRoutine.mockResolvedValue(null);

    const result = await save(form({}));

    expect(result?.message).toBe("Worker が見つかりません。");
  });

  it("reports a failed write in Japanese", async () => {
    mocks.updateRoutine.mockRejectedValue(new Error("connection lost"));

    const result = await save(form({}));

    expect(result?.message).toBe("Worker を保存できませんでした。");
  });

  it("saves the same values whichever language it answers in", async () => {
    await save(form({ name: "Watcher" }));

    const call = mocks.updateRoutine.mock.calls.at(-1) as unknown[];

    expect(call[1]).toMatchObject({ name: "Watcher" });
  });
});

/**
 * Editing a worker that searches.
 *
 * **The kind comes from the stored worker, never from the submission**, which
 * is what makes a conversion unrepresentable rather than merely unattempted.
 * What is new here is the second row: a search that has to be saved with the
 * worker, and a missing one that has to stop the save rather than be invented.
 */
describe("updateRoutineAction — discovery", () => {
  const SOURCE = {
    id: "discovery-source-1",
    routineId: "worker-1",
    source: "youtube",
    query: "ハリネズミ",
    maxResults: 5,
    createdAt: new Date("2026-09-14T00:00:00.000Z"),
    updatedAt: new Date("2026-09-14T00:00:00.000Z"),
  };

  function discoveryWorker(overrides?: Record<string, unknown>) {
    mocks.getRoutineForEdit.mockResolvedValue(
      stored({ kind: "discovery", prompt: "", ...overrides }),
    );
    mocks.getDiscoverySource.mockResolvedValue(SOURCE);
  }

  function discoveryForm(fields: Record<string, string> = {}) {
    return form({
      name: "Hedgehog recommendations",
      status: "draft",
      frequency: "manual",
      discoverySource: "youtube",
      discoveryQuery: "ハリネズミ 飼い方",
      ...fields,
    });
  }

  it("saves the worker and its search in one transaction", async () => {
    discoveryWorker();

    const result = await save(discoveryForm());

    expect(result).toMatchObject({ status: "success" });
    expect(mocks.transaction).toHaveBeenCalledTimes(1);
    expect(mocks.updateRoutine).toHaveBeenCalledWith(
      "worker-1",
      expect.objectContaining({ name: "Hedgehog recommendations" }),
      "google-sub-1",
      TX,
    );
    expect(mocks.saveDiscoverySource).toHaveBeenCalledWith(
      "worker-1",
      "google-sub-1",
      { source: "youtube", query: "ハリネズミ 飼い方", maxResults: 5 },
      TX,
    );
  });

  /** A submission that leaves the count out keeps whatever the worker had. */
  it("keeps the stored count when the form did not say", async () => {
    discoveryWorker();
    mocks.getDiscoverySource.mockResolvedValue({ ...SOURCE, maxResults: 8 });

    await save(discoveryForm());

    expect(mocks.saveDiscoverySource.mock.calls[0][2]).toMatchObject({
      maxResults: 8,
    });
  });

  it("writes a changed count", async () => {
    discoveryWorker();

    await save(discoveryForm({ discoveryMaxResults: "2" }));

    expect(mocks.saveDiscoverySource.mock.calls[0][2]).toMatchObject({
      maxResults: 2,
    });
  });

  /**
   * **Changing the search does not clear the history.** What a worker has
   * already recommended belongs to the worker rather than to the words it was
   * searching for.
   */
  it("leaves the history alone when the search changes", async () => {
    discoveryWorker();

    await save(discoveryForm({ discoveryQuery: "something else entirely" }));

    expect(mocks.deleteWebsiteSnapshot).not.toHaveBeenCalled();
    expect(mocks.saveDiscoverySource.mock.calls[0][2]).toMatchObject({
      query: "something else entirely",
    });
  });

  /**
   * **Fail closed, and nothing is recreated.** A search this action invented
   * would be a search nobody chose, running on a schedule somebody else set.
   */
  it("refuses to save a discovery worker whose search is missing", async () => {
    mocks.getRoutineForEdit.mockResolvedValue(
      stored({ kind: "discovery", prompt: "" }),
    );
    mocks.getDiscoverySource.mockResolvedValue(null);

    const result = await save(discoveryForm());

    expect(result).toMatchObject({ status: "error" });
    expect(result?.message).toMatch(/no search configured/);
    expect(mocks.updateRoutine).not.toHaveBeenCalled();
    expect(mocks.saveDiscoverySource).not.toHaveBeenCalled();
  });

  /**
   * A key can go away after a worker was made, and saving then would save a
   * worker that cannot run.
   */
  it("refuses to save when the source is no longer reachable", async () => {
    discoveryWorker();
    mocks.createDiscoveryProvider.mockReturnValue({
      available: false,
      reason: "not-configured",
    });

    const result = await save(discoveryForm());

    expect(result).toMatchObject({ status: "error" });
    expect(mocks.updateRoutine).not.toHaveBeenCalled();
  });

  it.each([
    ["a source this version does not know", { discoverySource: "vimeo" }],
    ["no search", { discoveryQuery: "" }],
    ["a search past the limit", { discoveryQuery: "x".repeat(301) }],
    ["a count past the ceiling", { discoveryMaxResults: "11" }],
  ])("refuses %s, and writes nothing", async (_label, fields) => {
    discoveryWorker();

    const result = await save(discoveryForm(fields));

    expect(result).toMatchObject({ status: "error" });
    expect(mocks.updateRoutine).not.toHaveBeenCalled();
    expect(mocks.saveDiscoverySource).not.toHaveBeenCalled();
  });

  /**
   * **The kind is read from the stored worker.** A submission claiming another
   * one is a stale form or an attempt to convert, and this reads past both.
   */
  it("ignores a kind the submission claims", async () => {
    discoveryWorker();

    await save(discoveryForm({ kind: "prompt" }));

    expect(mocks.saveDiscoverySource).toHaveBeenCalledTimes(1);
  });

  it("cannot turn a prompt worker into a discovery one", async () => {
    mocks.getRoutineForEdit.mockResolvedValue(stored({ kind: "prompt" }));

    await save(
      form({
        name: "Daily digest",
        prompt: "Summarise the news.",
        kind: "discovery",
        discoverySource: "youtube",
        discoveryQuery: "anything",
      }),
    );

    expect(mocks.getDiscoverySource).not.toHaveBeenCalled();
    expect(mocks.saveDiscoverySource).not.toHaveBeenCalled();
  });

  /** Another account's worker is indistinguishable from one that does not exist. */
  it("does not reach a search for somebody else's worker", async () => {
    mocks.getRoutineForEdit.mockResolvedValue(null);

    await expect(save(discoveryForm())).rejects.toBeInstanceOf(NotFoundSignal);
    expect(mocks.getDiscoverySource).not.toHaveBeenCalled();
    expect(mocks.saveDiscoverySource).not.toHaveBeenCalled();
  });

  it("reads the search as the signed-in account", async () => {
    discoveryWorker();

    await save(discoveryForm());

    expect(mocks.getDiscoverySource).toHaveBeenCalledWith(
      "worker-1",
      "google-sub-1",
    );
  });

  it("reports not found when the worker vanished during the save", async () => {
    discoveryWorker();
    mocks.saveDiscoverySource.mockResolvedValue(null);

    const result = await save(discoveryForm());

    expect(result).toMatchObject({ status: "error" });
    expect(result?.message).toMatch(/not found/i);
  });
});

/**
 * What editing the other two kinds still does.
 *
 * Neither goes near a discovery source, and the cheapest way to say so is to
 * check that the new collaborators are never reached.
 */
describe("updateRoutineAction — the other kinds are unchanged", () => {
  it("edits a prompt worker without touching discovery", async () => {
    const result = await save(
      form({ name: "Renamed", prompt: "Summarise the news." }),
    );

    expect(result).toMatchObject({ status: "success" });
    expect(mocks.getDiscoverySource).not.toHaveBeenCalled();
    expect(mocks.createDiscoveryProvider).not.toHaveBeenCalled();
    expect(mocks.saveDiscoverySource).not.toHaveBeenCalled();
  });

  it("edits a website worker without touching discovery", async () => {
    mocks.getRoutineForEdit.mockResolvedValue(stored({ kind: "website" }));
    mocks.getWebsiteSource.mockResolvedValue({
      id: "source-1",
      routineId: "worker-1",
      url: "https://example.com/news",
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const result = await save(
      form({
        name: "Watcher",
        prompt: "Say what changed.",
        websiteUrl: "https://example.com/news",
      }),
    );

    expect(result).toMatchObject({ status: "success" });
    expect(mocks.getDiscoverySource).not.toHaveBeenCalled();
    expect(mocks.saveDiscoverySource).not.toHaveBeenCalled();
  });
});

/**
 * Switching a worker on, and the fourteen days that may start with it.
 *
 * **Only a transition starts a trial**, for the same reason only a transition
 * asks the quota: a worker that is already active is not becoming active, and
 * re-saving one must not spend an offer. What these fix is which edits start a
 * trial, which leave one alone, and that a trial and the activation it came
 * with are the same transaction.
 */
describe("updateRoutineAction — the trial", () => {
  const paused = () => stored({ status: "paused" });
  const active = () => stored({ status: "active" });

  /** An account whose one trial is already spent, however it ended. */
  const consumed = (overrides: Record<string, unknown> = {}) => ({
    plan: "trial",
    state: "trialing",
    source: "trial",
    trialStartedAt: new Date("2026-08-01T00:00:00.000Z"),
    trialEndsAt: new Date("2026-08-15T00:00:00.000Z"),
    trialConsumedAt: new Date("2026-08-01T00:00:00.000Z"),
    currentPeriodStart: null,
    currentPeriodEnd: null,
    notificationWorkerId: null,
    expiresAt: null,
    ...overrides,
  });

  /** §12: turning on the account's first worker is what starts a trial. */
  it("starts a trial when the account's first worker is switched on", async () => {
    mocks.getRoutineForEdit.mockResolvedValue(paused());
    mocks.countRoutines.mockResolvedValue(0);

    await save(form({ prompt: "Summarise today's news.", status: "active" }));

    expect(mocks.createSubscription).toHaveBeenCalledTimes(1);
    expect(mocks.createSubscription.mock.calls[0][0].data).toMatchObject({
      plan: "trial",
      state: "trialing",
      source: "trial",
    });
    expect(mocks.createUsagePeriod).toHaveBeenCalledTimes(1);
  });

  it("writes the trial in the transaction that activates the worker", async () => {
    mocks.getRoutineForEdit.mockResolvedValue(paused());
    mocks.countRoutines.mockResolvedValue(0);

    await save(form({ prompt: "Summarise today's news.", status: "active" }));

    expect(mocks.transaction).toHaveBeenCalledTimes(1);
    expect(mocks.updateRoutine.mock.calls[0][3]).toBe(TX);
  });

  /** §13: a second worker joins a trial rather than restarting one. */
  it("starts no trial when another worker of the account is already active", async () => {
    mocks.getRoutineForEdit.mockResolvedValue(paused());
    mocks.countRoutines.mockResolvedValue(1);

    await save(form({ prompt: "Summarise today's news.", status: "active" }));

    expect(mocks.createSubscription).not.toHaveBeenCalled();
    expect(mocks.createUsagePeriod).not.toHaveBeenCalled();
  });

  /**
   * §14: pausing everything and switching one back on does not wind the clock
   * back. The count is zero again, and the trial row is what answers.
   */
  it("does not restart a trial when the last worker is switched back on", async () => {
    mocks.getRoutineForEdit.mockResolvedValue(paused());
    mocks.countRoutines.mockResolvedValue(0);
    mocks.findSubscription.mockResolvedValue(consumed());

    await save(form({ prompt: "Summarise today's news.", status: "active" }));

    expect(mocks.createSubscription).not.toHaveBeenCalled();
    expect(mocks.createUsagePeriod).not.toHaveBeenCalled();
  });

  /** §5: re-saving a worker that is already on is not an activation at all. */
  it("starts no trial when an already active worker is edited", async () => {
    mocks.getRoutineForEdit.mockResolvedValue(active());
    mocks.countRoutines.mockResolvedValue(0);

    await save(form({ prompt: "Something else entirely.", status: "active" }));

    expect(mocks.findSubscription).not.toHaveBeenCalled();
    expect(mocks.createSubscription).not.toHaveBeenCalled();
  });

  it("starts no trial when a worker is paused", async () => {
    mocks.getRoutineForEdit.mockResolvedValue(active());

    await save(form({ prompt: "Summarise today's news.", status: "paused" }));

    expect(mocks.createSubscription).not.toHaveBeenCalled();
  });

  /** §20: the carried-over accounts are left exactly as they are. */
  it("starts no trial for an account that was given the beta allowance", async () => {
    mocks.getRoutineForEdit.mockResolvedValue(paused());
    mocks.countRoutines.mockResolvedValue(0);
    mocks.findSubscription.mockResolvedValue({
      ...consumed(),
      plan: "beta",
      state: "active",
      source: "admin",
      trialStartedAt: null,
      trialEndsAt: null,
      trialConsumedAt: null,
      trialForfeitedAt: null,
      expiresAt: new Date("2026-12-31T23:59:59.000Z"),
    });

    await save(form({ prompt: "Summarise today's news.", status: "active" }));

    expect(mocks.createSubscription).not.toHaveBeenCalled();
    expect(mocks.createUsagePeriod).not.toHaveBeenCalled();
  });

  /**
   * **An account at its active limit spends no trial.** The quota answers
   * before the trial is offered anything, so a refused activation cannot take
   * somebody's one fortnight.
   *
   * **The entitlement is read, and that is not the trial starting.** The
   * active limit is the account's plan's, so working out whether there is room
   * means reading which plan it is on — see `resolveActiveWorkerLimit`. What
   * must not happen is a write, and neither write happens.
   */
  it("starts no trial when the activation is refused by the quota", async () => {
    mocks.getRoutineForEdit.mockResolvedValue(paused());
    mocks.countRoutines.mockResolvedValue(ACTIVE_WORKER_LIMIT);

    const result = await save(
      form({ prompt: "Summarise today's news.", status: "active" }),
    );

    expect(result?.status).toBe("error");
    expect(mocks.createSubscription).not.toHaveBeenCalled();
    expect(mocks.createUsagePeriod).not.toHaveBeenCalled();
    expect(mocks.updateRoutine).not.toHaveBeenCalled();
  });
});


/**
 * Turning a Worker on, against the plan the account is actually on.
 *
 * **Only a transition asks, and only the plan's number answers.** A worker that
 * is already active is part of the count rather than an addition to it; the
 * limit it is counted against is whatever its account's entitlement allows,
 * which for these accounts is what a trial allows.
 *
 * **Nothing is ever paused or deleted to make room.** An account over its
 * limit keeps every worker it has; what it cannot do is turn on one more. That
 * is the whole of the enforcement, and the absence of anything else is fixed
 * below.
 */
describe("updateRoutineAction — the plan's active-worker limit", () => {
  const paused = () => stored({ status: "paused" });
  const draft = () => stored({ status: "draft" });
  const active = () => stored({ status: "active" });

  /** Puts the account on a plan, for the entitlement the quota computes. */
  function onPlan(overrides: Record<string, unknown>) {
    mocks.findSubscription.mockResolvedValue({
      plan: "standard",
      state: "active",
      trialStartedAt: null,
      trialEndsAt: null,
      trialConsumedAt: null,
      trialForfeitedAt: null,
      currentPeriodStart: null,
      currentPeriodEnd: null,
      notificationWorkerId: null,
      source: "stripe",
      expiresAt: null,
      ...overrides,
    });
  }

  it.each([
    ["a paused worker", paused],
    ["a draft", draft],
  ])("checks the limit when %s is turned on", async (_label, fixture) => {
    mocks.getRoutineForEdit.mockResolvedValue(fixture());
    mocks.countRoutines.mockResolvedValue(ACTIVE_WORKER_LIMIT);

    const result = await save(
      form({ prompt: "Summarise today's news.", status: "active" }),
    );

    expect(result?.status).toBe("error");
    expect(mocks.updateRoutine).not.toHaveBeenCalled();
  });

  /** The boundary: below the limit it goes ahead, at the limit it does not. */
  it("turns one on at the slot before the limit", async () => {
    mocks.getRoutineForEdit.mockResolvedValue(paused());
    mocks.countRoutines.mockResolvedValue(ACTIVE_WORKER_LIMIT - 1);

    const result = await save(
      form({ prompt: "Summarise today's news.", status: "active" }),
    );

    expect(result?.status).toBe("success");
  });

  /**
   * **An account already past its limit keeps everything it has.** Nothing is
   * paused, nothing is deleted, no worker is chosen for it, and no status is
   * rewritten — only the new activation is refused.
   */
  it("changes no worker when the account is already over its limit", async () => {
    mocks.getRoutineForEdit.mockResolvedValue(paused());
    mocks.countRoutines.mockResolvedValue(ACTIVE_WORKER_LIMIT + 2);

    const result = await save(
      form({ prompt: "Summarise today's news.", status: "active" }),
    );

    expect(result?.status).toBe("error");
    expect(mocks.updateRoutine).not.toHaveBeenCalled();
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });

  /**
   * **Editing an already active worker is not an activation.** The account
   * being full is what it is full *of*, so renaming one must not be refused.
   */
  it("saves an already active worker even when the account is at its limit", async () => {
    mocks.getRoutineForEdit.mockResolvedValue(active());
    mocks.countRoutines.mockResolvedValue(ACTIVE_WORKER_LIMIT);

    const result = await save(
      form({ prompt: "Something else entirely.", status: "active" }),
    );

    expect(result?.status).toBe("success");
    expect(mocks.updateRoutine).toHaveBeenCalled();
  });

  it("pauses a worker without asking the limit at all", async () => {
    mocks.getRoutineForEdit.mockResolvedValue(active());
    mocks.countRoutines.mockResolvedValue(ACTIVE_WORKER_LIMIT);

    const result = await save(
      form({ prompt: "Summarise today's news.", status: "paused" }),
    );

    expect(result?.status).toBe("success");
  });

  /** The granted beta allowance is ten, and the message says ten. */
  it("judges a granted beta account by its own allowance", async () => {
    onPlan({
      plan: "beta",
      state: "active",
      source: "admin",
      expiresAt: new Date("2026-12-31T23:59:59.000Z"),
    });
    mocks.getRoutineForEdit.mockResolvedValue(paused());
    mocks.countRoutines.mockResolvedValue(9);

    expect(
      (await save(form({ prompt: "Summarise today's news.", status: "active" })))
        ?.status,
    ).toBe("success");
  });

  it("refuses a granted beta account at ten, naming ten", async () => {
    onPlan({
      plan: "beta",
      state: "active",
      source: "admin",
      expiresAt: new Date("2026-12-31T23:59:59.000Z"),
    });
    mocks.getRoutineForEdit.mockResolvedValue(paused());
    mocks.countRoutines.mockResolvedValue(10);

    const result = await save(
      form({ prompt: "Summarise today's news.", status: "active" }),
    );

    expect(result?.status).toBe("error");
    expect(result?.errors?.status).toBe(
      "You can have 10 active Workers at a time. Pause one to activate another.",
    );
  });

  it.each([
    ["Lite", "lite", 2],
    ["Standard", "standard", 6],
    ["Pro", "pro", 12],
  ])("refuses %s at its own limit, naming it", async (_label, plan, limit) => {
    onPlan({ plan });
    mocks.getRoutineForEdit.mockResolvedValue(paused());
    mocks.countRoutines.mockResolvedValue(limit);

    const result = await save(
      form({ prompt: "Summarise today's news.", status: "active" }),
    );

    expect(result?.errors?.status).toBe(
      `You can have ${limit} active Workers at a time. Pause one to activate another.`,
    );
  });

  it.each([
    ["Lite", "lite", 2],
    ["Standard", "standard", 6],
    ["Pro", "pro", 12],
  ])("lets %s activate one below its limit", async (_label, plan, limit) => {
    onPlan({ plan });
    mocks.getRoutineForEdit.mockResolvedValue(paused());
    mocks.countRoutines.mockResolvedValue(limit - 1);

    expect(
      (await save(form({ prompt: "Summarise today's news.", status: "active" })))
        ?.status,
    ).toBe("success");
  });

  /**
   * **The refusal offers a way out that costs nothing.** Pausing a worker is
   * the self-service recovery path, so no message asks anybody to pay, and
   * none tells them to wait — a plan's capacity does not come back on its own.
   */
  it("tells the owner to pause one, and asks for nothing else", async () => {
    mocks.getRoutineForEdit.mockResolvedValue(paused());
    mocks.countRoutines.mockResolvedValue(ACTIVE_WORKER_LIMIT);

    const result = await save(
      form({ prompt: "Summarise today's news.", status: "active" }),
    );

    const message = `${result?.message ?? ""} ${result?.errors?.status ?? ""}`;

    expect(message).toMatch(/Pause one/i);
    expect(message).not.toMatch(/upgrade|choose a plan|subscribe|pay|pricing/i);
    expect(message).not.toMatch(/try again later/i);
  });

  it("says the same in Japanese, with no upgrade and no waiting", async () => {
    mocks.getUserLanguage.mockResolvedValue("ja");
    mocks.getRoutineForEdit.mockResolvedValue(paused());
    mocks.countRoutines.mockResolvedValue(ACTIVE_WORKER_LIMIT);

    const result = await save(
      form({ prompt: "Summarise today's news.", status: "active" }),
    );

    const message = `${result?.message ?? ""} ${result?.errors?.status ?? ""}`;

    expect(message).toContain("一時停止");
    expect(message).not.toContain("しばらくしてから");
    expect(message).not.toContain("プラン");
    expect(message).not.toContain("アップグレード");
  });
});

/**
 * Editing a worker's email switch, on a plan that lets one worker email.
 *
 * **Saved under the account lock, with the choice decided first.** Another
 * worker already chosen stops the save until the owner confirms; switching the
 * chosen worker off leaves nobody chosen.
 */
describe("updateRoutineAction — the one emailing worker", () => {
  function lite(chosen: string | null) {
    const CHOSEN = chosen;
    mocks.findSubscription.mockResolvedValue({
      userId: "google-sub-1",
      plan: "lite",
      state: "active",
      trialStartedAt: null,
      trialEndsAt: null,
      trialConsumedAt: null,
      trialForfeitedAt: null,
      currentPeriodStart: null,
      currentPeriodEnd: null,
      notificationWorkerId: CHOSEN,
      source: "stripe",
      expiresAt: null,
    });
  }

  beforeEach(() => {
    emailChoice.findChosen.mockReset().mockResolvedValue(null);
    emailChoice.switchOff.mockReset().mockResolvedValue({ count: 1 });
    emailChoice.setChosen.mockReset().mockResolvedValue({});
    emailChoice.clearChosen.mockReset().mockResolvedValue({ count: 1 });
  });

  it("saves nothing while another worker is chosen and the move is unconfirmed", async () => {
    lite("worker-0");
    emailChoice.findChosen.mockResolvedValue({ id: "worker-0", name: "Morning brief" });

    const result = await save(
      form({
      emailNotificationsEnabledInitial: "false", status: "draft", frequency: "manual", emailNotificationsEnabled: "on" }),
    );

    expect(result?.status).toBe("error");
    expect(result?.errors?.emailNotificationsEnabled).toContain("Morning brief");
    expect(mocks.updateRoutine).not.toHaveBeenCalled();
    expect(emailChoice.setChosen).not.toHaveBeenCalled();
  });

  /**
   * **N1-F8, one save.** With nobody chosen the edit page shows a switched-on
   * worker as off; turning it on is a move the save notices, so the existing
   * selection makes this the chosen worker — no off-then-on round trip.
   */
  it("chooses this worker in one save when nobody is chosen", async () => {
    lite(null);

    const result = await save(
      form({
      emailNotificationsEnabledInitial: "false", status: "draft", frequency: "manual", emailNotificationsEnabled: "on" }),
    );

    expect(result?.status).not.toBe("error");
    expect(emailChoice.setChosen).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(emailChoice.setChosen.mock.calls[0][0])).toContain("worker-1");
    expect(emailChoice.switchOff).not.toHaveBeenCalled();
  });

  it("moves email to this worker once the owner confirms", async () => {
    lite("worker-0");
    emailChoice.findChosen.mockResolvedValue({ id: "worker-0", name: "Morning brief" });

    const result = await save(
      form({
      emailNotificationsEnabledInitial: "false",
        status: "draft",
        frequency: "manual",
        emailNotificationsEnabled: "on",
        emailSwitchConfirmed: "on",
      }),
    );

    expect(result?.status).toBe("success");
    expect(emailChoice.switchOff).toHaveBeenCalledWith({
      where: { id: "worker-0", userId: "google-sub-1" },
      data: { emailNotificationsEnabled: false },
    });
    expect(emailChoice.setChosen).toHaveBeenCalledWith({
      where: { userId: "google-sub-1" },
      data: { notificationWorkerId: "worker-1" },
    });
  });

  it("leaves nobody chosen when the chosen worker's email is switched off", async () => {
    lite("worker-1");
    mocks.getRoutineForEdit.mockResolvedValue(stored({ emailNotificationsEnabled: true }));

    const result = await save(form({
      emailNotificationsEnabledInitial: "true", status: "draft", frequency: "manual" }));

    expect(result?.status).toBe("success");
    expect(emailChoice.clearChosen).toHaveBeenCalledWith({
      where: { userId: "google-sub-1", notificationWorkerId: "worker-1" },
      data: { notificationWorkerId: null },
    });
    expect(emailChoice.setChosen).not.toHaveBeenCalled();
  });

  /** A rename of a worker that never emailed touches nothing about the account. */
  it("leaves the account alone for an edit that involves no email", async () => {
    lite("worker-0");

    await save(form({ name: "Renamed", status: "draft", frequency: "manual" }));

    expect(mocks.lockUser).not.toHaveBeenCalled();
    expect(mocks.findSubscription).not.toHaveBeenCalled();
  });
});

/**
 * An ordinary edit racing a save that makes this worker the emailing one.
 *
 * **The edit read the worker with its switch off; by the time it writes, the
 * switch is on and the account has chosen it.** An edit that leaves the switch
 * as it found it must not write the old value back — otherwise the account
 * would be left pointing at a worker whose email is off.
 */
describe("updateRoutineAction — an edit racing the email choice", () => {
  function race() {
    const worker = { ...stored(), emailNotificationsEnabled: false };
    const account = { notificationWorkerId: null as string | null };

    mocks.getRoutineForEdit.mockImplementation(async () => {
      const seen = { ...worker };
      // The other save commits between this read and the write below.
      worker.emailNotificationsEnabled = true;
      account.notificationWorkerId = "worker-1";
      return seen;
    });
    mocks.updateRoutine.mockImplementation(async (_id: string, update: object) => {
      Object.assign(worker, update);
      return { ...worker };
    });

    return { worker, account };
  }

  it("does not put a switch another save turned on back to off", async () => {
    const { worker, account } = race();

    const result = await save(form({ name: "Renamed", status: "draft", frequency: "manual" }));

    expect(result?.status).toBe("success");
    expect(worker.name).toBe("Renamed");
    expect(worker.emailNotificationsEnabled).toBe(true);
    expect(account.notificationWorkerId).toBe("worker-1");
  });

  it("writes no email switch at all for an edit that leaves it off", async () => {
    await save(form({ name: "Renamed", status: "draft", frequency: "manual" }));

    const [, update] = mocks.updateRoutine.mock.calls[0];
    expect(update).not.toHaveProperty("emailNotificationsEnabled");
  });

  /** Switching the chosen worker off is still written, with the choice, at once. */
  it("still switches the chosen worker off and clears the choice in one transaction", async () => {
    mocks.getRoutineForEdit.mockResolvedValue(stored({ emailNotificationsEnabled: true }));
    mocks.findSubscription.mockResolvedValue({
      userId: "google-sub-1",
      plan: "lite",
      state: "active",
      trialStartedAt: null,
      trialEndsAt: null,
      trialConsumedAt: null,
      trialForfeitedAt: null,
      currentPeriodStart: null,
      currentPeriodEnd: null,
      notificationWorkerId: "worker-1",
      source: "stripe",
      expiresAt: null,
    });
    emailChoice.clearChosen.mockReset().mockResolvedValue({ count: 1 });

    await save(form({
      emailNotificationsEnabledInitial: "true", status: "draft", frequency: "manual" }));

    expect(mocks.transaction).toHaveBeenCalledTimes(1);
    expect(mocks.updateRoutine).toHaveBeenCalledWith(
      "worker-1",
      expect.objectContaining({ emailNotificationsEnabled: false }),
      "google-sub-1",
      TX,
    );
    expect(emailChoice.clearChosen).toHaveBeenCalledWith({
      where: { userId: "google-sub-1", notificationWorkerId: "worker-1" },
      data: { notificationWorkerId: null },
    });
  });
});

/**
 * What the owner meant, read from what the form showed when it was opened.
 *
 * **A switch the owner did not move is not written**, whatever the stored
 * value is by now — another save may have changed it while this form was open.
 * Only a moved switch takes the account lock and changes the choice. The hidden
 * value is intent only: who may email is still decided from the account.
 */
describe("updateRoutineAction — the email switch as the form showed it", () => {
  function lite(chosen: string | null) {
    mocks.findSubscription.mockResolvedValue({
      userId: "google-sub-1",
      plan: "lite",
      state: "active",
      trialStartedAt: null,
      trialEndsAt: null,
      trialConsumedAt: null,
      trialForfeitedAt: null,
      currentPeriodStart: null,
      currentPeriodEnd: null,
      notificationWorkerId: chosen,
      source: "stripe",
      expiresAt: null,
    });
  }

  /** The stored worker as it is now, and what an update would leave it as. */
  function storedNow(emailNotificationsEnabled: boolean) {
    const worker = { ...stored(), emailNotificationsEnabled };
    mocks.getRoutineForEdit.mockResolvedValue({ ...worker });
    mocks.updateRoutine.mockImplementation(async (_id: string, update: object) => {
      Object.assign(worker, update);
      return { ...worker };
    });
    return worker;
  }

  beforeEach(() => {
    emailChoice.findChosen.mockReset().mockResolvedValue(null);
    emailChoice.switchOff.mockReset().mockResolvedValue({ count: 1 });
    emailChoice.setChosen.mockReset().mockResolvedValue({});
    emailChoice.clearChosen.mockReset().mockResolvedValue({ count: 1 });
  });

  it("keeps a switch another save turned on, when a form opened with it off edits something else", async () => {
    lite("worker-1");
    const worker = storedNow(true);

    const result = await save(
      form({
        name: "Renamed",
        status: "draft",
        frequency: "manual",
        emailNotificationsEnabledInitial: "false",
      }),
    );

    expect(result?.status).toBe("success");
    expect(worker.name).toBe("Renamed");
    expect(worker.emailNotificationsEnabled).toBe(true);
    expect(mocks.lockUser).not.toHaveBeenCalled();
    expect(emailChoice.clearChosen).not.toHaveBeenCalled();
    expect(emailChoice.setChosen).not.toHaveBeenCalled();
  });

  it("keeps a switch another save turned off, when a form opened with it on edits something else", async () => {
    lite(null);
    const worker = storedNow(false);

    await save(
      form({
        name: "Renamed",
        status: "draft",
        frequency: "manual",
        emailNotificationsEnabled: "on",
        emailNotificationsEnabledInitial: "true",
      }),
    );

    expect(worker.emailNotificationsEnabled).toBe(false);
    expect(emailChoice.setChosen).not.toHaveBeenCalled();
  });

  it("switches it off and clears the choice when the owner unticks it", async () => {
    lite("worker-1");
    const worker = storedNow(true);

    await save(
      form({ status: "draft", frequency: "manual", emailNotificationsEnabledInitial: "true" }),
    );

    expect(worker.emailNotificationsEnabled).toBe(false);
    expect(mocks.transaction).toHaveBeenCalledTimes(1);
    expect(emailChoice.clearChosen).toHaveBeenCalledWith({
      where: { userId: "google-sub-1", notificationWorkerId: "worker-1" },
      data: { notificationWorkerId: null },
    });
  });

  it("chooses this worker when the owner ticks it and nobody is chosen", async () => {
    lite(null);
    const worker = storedNow(false);

    await save(
      form({
        status: "draft",
        frequency: "manual",
        emailNotificationsEnabled: "on",
        emailNotificationsEnabledInitial: "false",
      }),
    );

    expect(worker.emailNotificationsEnabled).toBe(true);
    expect(emailChoice.setChosen).toHaveBeenCalledWith({
      where: { userId: "google-sub-1" },
      data: { notificationWorkerId: "worker-1" },
    });
  });

  it("writes neither the switch nor the choice for an edit that leaves an on switch on", async () => {
    lite("worker-1");
    storedNow(true);

    await save(
      form({
        name: "Renamed",
        status: "draft",
        frequency: "manual",
        emailNotificationsEnabled: "on",
        emailNotificationsEnabledInitial: "true",
      }),
    );

    const [, update] = mocks.updateRoutine.mock.calls[0];
    expect(update).not.toHaveProperty("emailNotificationsEnabled");
    expect(mocks.lockUser).not.toHaveBeenCalled();
    expect(emailChoice.setChosen).not.toHaveBeenCalled();
    expect(emailChoice.clearChosen).not.toHaveBeenCalled();
  });

  /**
   * **A malformed or missing value can only leave the switch alone.** It never
   * turns email on, never chooses a worker, never moves the choice.
   */
  it.each([["yes"], ["1"], [""], ["TRUE"], [null]])(
    "leaves the switch and the choice alone for an initial value of %o",
    async (initial) => {
      lite("worker-0");
      emailChoice.findChosen.mockResolvedValue({ id: "worker-0", name: "Morning brief" });
      const worker = storedNow(false);
      const fields: Record<string, string> = {
        status: "draft",
        frequency: "manual",
        emailNotificationsEnabled: "on",
        emailSwitchConfirmed: "on",
      };
      if (initial !== null) {
        fields.emailNotificationsEnabledInitial = initial;
      }

      await save(form(fields));

      expect(worker.emailNotificationsEnabled).toBe(false);
      expect(emailChoice.setChosen).not.toHaveBeenCalled();
      expect(emailChoice.switchOff).not.toHaveBeenCalled();
    },
  );
});

/**
 * What a worker waits for, edited.
 *
 * **The stored kind decides**, as for everything else on this form: a website
 * worker keeps a condition, any other kind never acquires one.
 */
describe("updateRoutineAction — the target condition", () => {
  const update = () => mocks.updateRoutine.mock.calls[0][1] as { targetCondition: unknown };

  it("saves the condition of a website worker, trimmed", async () => {
    mocks.getRoutineForEdit.mockResolvedValue(
      stored({ kind: "website", prompt: "Tell me what changed." }),
    );
    mocks.getWebsiteSource.mockResolvedValue({
      id: "source-1",
      routineId: "worker-1",
      url: "https://example.com/news",
      createdAt: new Date("2026-08-01T00:00:00.000Z"),
      updatedAt: new Date("2026-08-01T00:00:00.000Z"),
    });

    const result = await save(
      form({
        websiteUrl: "https://example.com/news",
        prompt: "Tell me what changed.",
        status: "draft",
        frequency: "manual",
        targetCondition: "  A room opens for May 2 ",
      }),
    );

    expect(result?.status).toBe("success");
    expect(update().targetCondition).toBe("A room opens for May 2");
  });

  it("clears it when the box is emptied", async () => {
    mocks.getRoutineForEdit.mockResolvedValue(
      stored({ kind: "website", prompt: "Tell me what changed." }),
    );
    mocks.getWebsiteSource.mockResolvedValue({
      id: "source-1",
      routineId: "worker-1",
      url: "https://example.com/news",
      createdAt: new Date("2026-08-01T00:00:00.000Z"),
      updatedAt: new Date("2026-08-01T00:00:00.000Z"),
    });

    await save(
      form({
        websiteUrl: "https://example.com/news",
        prompt: "Tell me what changed.",
        status: "draft",
        frequency: "manual",
        targetCondition: "",
      }),
    );

    expect(update().targetCondition).toBeNull();
  });

  it("never gives a prompt worker one", async () => {
    await save(
      form({ status: "draft", frequency: "manual", targetCondition: "A room opens for May 2" }),
    );

    expect(update().targetCondition).toBeNull();
  });
});

/** An oversized condition posted while editing another kind is dropped, not refused. */
describe("updateRoutineAction — a target condition on another kind", () => {
  it("saves a prompt worker with none, however long the posted value", async () => {
    const result = await save(
      form({ status: "draft", frequency: "manual", targetCondition: "x".repeat(5_000) }),
    );

    expect(result?.status).toBe("success");
    expect(
      (mocks.updateRoutine.mock.calls[0][1] as { targetCondition: unknown }).targetCondition,
    ).toBeNull();
  });

  it("still refuses an oversized condition on a website worker", async () => {
    mocks.getRoutineForEdit.mockResolvedValue(
      stored({ kind: "website", prompt: "Tell me what changed." }),
    );
    mocks.getWebsiteSource.mockResolvedValue({
      id: "source-1",
      routineId: "worker-1",
      url: "https://example.com/news",
      createdAt: new Date("2026-08-01T00:00:00.000Z"),
      updatedAt: new Date("2026-08-01T00:00:00.000Z"),
    });

    const result = await save(
      form({
        websiteUrl: "https://example.com/news",
        prompt: "Tell me what changed.",
        status: "draft",
        frequency: "manual",
        targetCondition: "x".repeat(1_001),
      }),
    );

    expect(result?.status).toBe("error");
    expect(result?.errors?.targetCondition).toBeTruthy();
    expect(mocks.updateRoutine).not.toHaveBeenCalled();
  });
});

/**
 * Moving a worker onto, off and between interval cadences.
 *
 * The account is on UTC and it is 10:00, so 09:00 every three hours next
 * lands at 12:00, every six at 15:00, and daily tomorrow at 09:00.
 */
describe("updateRoutineAction — interval cadences", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-08-04T10:00:00.000Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const update = () =>
    mocks.updateRoutine.mock.calls[0][1] as {
      frequency: string;
      nextRunAt?: Date | null;
      runAtWeekday: number | null;
      runAtDay: number | null;
    };

  it.each([
    ["every-3-hours", "every-6-hours", "2026-08-04T15:00:00.000Z"],
    ["every-6-hours", "daily", "2026-08-05T09:00:00.000Z"],
    ["daily", "every-3-hours", "2026-08-04T12:00:00.000Z"],
    ["manual", "every-6-hours", "2026-08-04T15:00:00.000Z"],
  ])("recalculates %s → %s", async (from, to, expected) => {
    mocks.getRoutineForEdit.mockResolvedValue(
      stored({
        frequency: from,
        runAtMinutes: from === "manual" ? null : 540,
        nextRunAt: from === "manual" ? null : new Date("2026-08-04T11:00:00.000Z"),
      }),
    );

    const result = await save(form({ status: "draft", frequency: to, runAt: "09:00" }));

    expect(result?.status).toBe("success");
    expect(update().frequency).toBe(to);
    expect(update().nextRunAt?.toISOString()).toBe(expected);
  });

  it("requires a starting time when moving onto an interval", async () => {
    const result = await save(form({ status: "draft", frequency: "every-3-hours" }));

    expect(result?.status).toBe("error");
    expect(result?.errors?.runAt).toBeTruthy();
    expect(mocks.updateRoutine).not.toHaveBeenCalled();
  });

  it("refuses a frequency nobody offered rather than keeping the stored one", async () => {
    const result = await save(form({ status: "draft", frequency: "hourly", runAt: "09:00" }));

    expect(result?.status).toBe("error");
    expect(result?.errors?.frequency).toBeTruthy();
    expect(mocks.updateRoutine).not.toHaveBeenCalled();
  });

  it("drops a weekly worker's weekday when it moves to an interval", async () => {
    mocks.getRoutineForEdit.mockResolvedValue(
      stored({ frequency: "weekly", runAtMinutes: 540, runAtWeekday: 2 }),
    );

    await save(
      form({ status: "draft", frequency: "every-6-hours", runAt: "09:00", runAtWeekday: "2" }),
    );

    expect(update().runAtWeekday).toBeNull();
    expect(update().runAtDay).toBeNull();
  });
});

/**
 * An edit leaves a worker's template origin where it was.
 *
 * The update names only what the form edits; a field it does not name is not
 * written, so an origin recorded at creation survives every save — and a
 * submission cannot set or clear one.
 */
describe("updateRoutineAction — template origin", () => {
  it("never writes the template origin of a worker that has one", async () => {
    mocks.getRoutineForEdit.mockResolvedValue(stored({ templateId: "hotel-availability" }));

    const result = await save(form({ name: "Renamed", status: "draft", frequency: "manual" }));

    expect(result?.status).toBe("success");
    expect(mocks.updateRoutine.mock.calls[0][1]).not.toHaveProperty("templateId");
  });

  it("ignores a template origin in the submission", async () => {
    const result = await save(
      form({ status: "draft", frequency: "manual", templateId: "product-restock" }),
    );

    expect(result?.status).toBe("success");
    expect(mocks.updateRoutine.mock.calls[0][1]).not.toHaveProperty("templateId");
  });
});

/**
 * The initial condition check, through an edit.
 *
 * An edit to the page or the condition makes the last judgement about something
 * else, and the check is owed again — **run by the next cron tick** for an
 * active worker, at a slot whose claim leads to exactly the slot the edit would
 * otherwise leave. Nothing else an edit does becomes a run, and a worker on the
 * old behaviour is never moved onto the check. The clock is fixed so every slot
 * can be compared with the schedule it must preserve.
 */
describe("updateRoutineAction — the initial condition check", () => {
  const NOW = new Date("2026-12-01T06:00:00.000Z");
  const CONDITION = "Notify when size M can be bought.";
  // daily 09:00 UTC; the slot kept from the last claim is today 09:00.
  const SCHEDULE = {
    frequency: "daily" as const,
    runAtMinutes: 540,
    runAtWeekday: null,
    runAtDay: null,
    timezone: "UTC",
  };
  const KEPT = new Date("2026-12-01T09:00:00.000Z");
  const JUDGED = new Date("2026-11-30T00:00:00.000Z");

  const sourceIn = (conditionCheckState: string | null) => ({
    id: "source-1",
    routineId: "worker-1",
    url: "https://example.com/mug",
    conditionCheckState,
    conditionCheckedHash:
      conditionCheckState === "unknown" || conditionCheckState === "resolved" ? "h1" : null,
    conditionCheckedAt:
      conditionCheckState === "unknown" || conditionCheckState === "resolved" ? JUDGED : null,
    createdAt: JUDGED,
    updatedAt: JUDGED,
  });
  const watcher = (overrides: Record<string, unknown> = {}) =>
    stored({
      kind: "website",
      prompt: "Report the price.",
      targetCondition: CONDITION,
      status: "active",
      frequency: "daily",
      runAtMinutes: 540,
      nextRunAt: KEPT,
      ...overrides,
    });
  const fields = (overrides: Record<string, string> = {}) =>
    form({
      websiteUrl: "https://example.com/mug",
      prompt: "Report the price.",
      status: "active",
      frequency: "daily",
      runAt: "09:00",
      targetCondition: CONDITION,
      ...overrides,
    });
  const saved = () => mocks.updateRoutine.mock.calls[0][1] as Record<string, unknown>;

  /** The slot is already due, and its claim leads to exactly `ordinary`. */
  function expectImmediatePreserving(ordinary: Date, schedule = SCHEDULE) {
    const slot = saved().nextRunAt as Date;
    expect(slot).toBeInstanceOf(Date);
    expect(slot.getTime()).toBeLessThanOrEqual(NOW.getTime());
    expect(calculateNextRunAt(schedule, slot)).toEqual(ordinary);
    expect(advanceSchedule(schedule, slot, new Date(NOW.getTime() + 5 * 60 * 1000))).toEqual(ordinary);
  }

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  describe("an active worker", () => {
    it("a changed condition resets the check in the edit's transaction and is run by the next tick", async () => {
      mocks.getRoutineForEdit.mockResolvedValue(watcher());
      mocks.getWebsiteSource.mockResolvedValue(sourceIn("resolved"));

      const result = await save(fields({ targetCondition: "Notify when size L can be bought." }));

      expect(result?.status).toBe("success");
      expect(mocks.transaction).toHaveBeenCalledTimes(1);
      expect(mocks.resetConditionCheck).toHaveBeenCalledWith("source-1", TX);
      expect(mocks.updateRoutine.mock.calls[0][3]).toBe(TX);
      expectImmediatePreserving(KEPT);
    });

    it("a changed address resets the check, drops the baseline and is run by the next tick", async () => {
      mocks.getRoutineForEdit.mockResolvedValue(watcher());
      mocks.getWebsiteSource.mockResolvedValue(sourceIn("unknown"));

      await save(fields({ websiteUrl: "https://example.com/mug-v2" }));

      expect(mocks.resetConditionCheck).toHaveBeenCalledWith("source-1", TX);
      expect(mocks.deleteWebsiteSnapshot).toHaveBeenCalledWith("source-1", TX);
      expectImmediatePreserving(KEPT);
    });

    it("a removed condition clears the judgement and is not judged at all", async () => {
      mocks.getRoutineForEdit.mockResolvedValue(watcher());
      mocks.getWebsiteSource.mockResolvedValue(sourceIn("resolved"));

      await save(fields({ targetCondition: "" }));

      expect(mocks.resetConditionCheck).toHaveBeenCalledWith("source-1", TX);
      expect(saved()).not.toHaveProperty("nextRunAt");
    });

    it("a condition added back stays on the check and is judged with the new words", async () => {
      // After a removal the source still says `pending`: it is a new-style worker.
      mocks.getRoutineForEdit.mockResolvedValue(watcher({ targetCondition: null }));
      mocks.getWebsiteSource.mockResolvedValue(sourceIn("pending"));

      await save(fields({ targetCondition: "Notify when size S can be bought." }));

      expect(mocks.resetConditionCheck).toHaveBeenCalledWith("source-1", TX);
      expect(saved().targetCondition).toBe("Notify when size S can be bought.");
      expectImmediatePreserving(KEPT);
    });

    it("a name or instructions leave the judgement and the slot alone, in a single write", async () => {
      mocks.getRoutineForEdit.mockResolvedValue(watcher());
      mocks.getWebsiteSource.mockResolvedValue(sourceIn("pending"));

      await save(fields({ name: "Renamed", prompt: "Report the price and colour." }));

      expect(mocks.resetConditionCheck).not.toHaveBeenCalled();
      expect(mocks.transaction).not.toHaveBeenCalled();
      expect(saved()).not.toHaveProperty("nextRunAt");
    });

    it("a slot due within the next tick or two is left as it is", async () => {
      const soon = new Date(NOW.getTime() + 5 * 60 * 1000);
      mocks.getRoutineForEdit.mockResolvedValue(watcher({ nextRunAt: soon }));
      mocks.getWebsiteSource.mockResolvedValue(sourceIn("resolved"));

      await save(fields({ targetCondition: "Notify when size L can be bought." }));

      expect(mocks.resetConditionCheck).toHaveBeenCalled();
      expect(saved()).not.toHaveProperty("nextRunAt");
    });

    it("an edit that also changes the schedule keeps the new ordinary slot", async () => {
      mocks.getRoutineForEdit.mockResolvedValue(watcher());
      mocks.getWebsiteSource.mockResolvedValue(sourceIn("resolved"));

      await save(fields({ targetCondition: "Notify when size L can be bought.", runAt: "18:30" }));

      const schedule = { ...SCHEDULE, runAtMinutes: 18 * 60 + 30 };
      expectImmediatePreserving(calculateNextRunAt(schedule, NOW)!, schedule);
    });

    /**
     * A condition that needs a comparison is a condition like any other to an
     * edit: changing to or from one owes the check again, judged with the new
     * words by the next tick — the check then decides which kind it is.
     */
    it.each([
      ["a comparison to a current state", "resolved", "Notify when the price drops from before.", "Notify when the price is 5,000 yen or less."],
      ["a current state to a comparison", "resolved", CONDITION, "Notify when the price drops from before."],
      ["an undecided page to a comparison", "unknown", CONDITION, "Notify when a new article is added."],
    ])("%s resets the check and is run by the next tick", async (_name, state, from, to) => {
      mocks.getRoutineForEdit.mockResolvedValue(watcher({ targetCondition: from }));
      mocks.getWebsiteSource.mockResolvedValue(sourceIn(state));

      await save(fields({ targetCondition: to }));

      expect(mocks.resetConditionCheck).toHaveBeenCalledWith("source-1", TX);
      expect(saved().targetCondition).toBe(to);
      expectImmediatePreserving(KEPT);
    });

    it("removing a comparison condition stops the check", async () => {
      mocks.getRoutineForEdit.mockResolvedValue(watcher({ targetCondition: "Notify when the price drops from before." }));
      mocks.getWebsiteSource.mockResolvedValue(sourceIn("resolved"));

      await save(fields({ targetCondition: "" }));

      expect(mocks.resetConditionCheck).toHaveBeenCalledWith("source-1", TX);
      expect(saved()).not.toHaveProperty("nextRunAt");
    });

    it("a state that cannot be read is put back to pending by an edit to the condition", async () => {
      mocks.getRoutineForEdit.mockResolvedValue(watcher());
      mocks.getWebsiteSource.mockResolvedValue({ ...sourceIn(null), conditionCheckState: "checking" });

      await save(fields({ targetCondition: "Notify when size L can be bought." }));

      expect(mocks.resetConditionCheck).toHaveBeenCalledWith("source-1", TX);
    });
  });

  describe("a worker that is not running", () => {
    it.each(["draft", "paused"])("%s: an edit to the condition resets the check but runs nothing", async (status) => {
      mocks.getRoutineForEdit.mockResolvedValue(watcher({ status }));
      mocks.getWebsiteSource.mockResolvedValue(sourceIn("resolved"));

      await save(fields({ status, targetCondition: "Notify when size L can be bought." }));

      expect(mocks.resetConditionCheck).toHaveBeenCalledWith("source-1", TX);
      expect(saved()).not.toHaveProperty("nextRunAt");
    });

    it("a manual worker keeps having no slot: the check waits for its owner", async () => {
      mocks.getRoutineForEdit.mockResolvedValue(
        watcher({ frequency: "manual", runAtMinutes: null, nextRunAt: null }),
      );
      mocks.getWebsiteSource.mockResolvedValue(sourceIn("resolved"));

      await save(fields({ frequency: "manual", targetCondition: "Notify when size L can be bought." }));

      expect(mocks.resetConditionCheck).toHaveBeenCalled();
      expect(saved().nextRunAt ?? null).toBeNull();
    });
  });

  describe("switching on", () => {
    it.each(["draft", "paused"])(
      "from %s while the check is owed: run by the next tick, schedule preserved",
      async (status) => {
        mocks.getRoutineForEdit.mockResolvedValue(watcher({ status }));
        mocks.getWebsiteSource.mockResolvedValue(sourceIn("pending"));

        await save(fields());

        expectImmediatePreserving(KEPT);
      },
    );

    it("a slot that has already passed is left to be claimed as it is", async () => {
      mocks.getRoutineForEdit.mockResolvedValue(
        watcher({ status: "paused", nextRunAt: new Date("2026-11-20T09:00:00.000Z") }),
      );
      mocks.getWebsiteSource.mockResolvedValue(sourceIn("pending"));

      await save(fields());

      expect(saved()).not.toHaveProperty("nextRunAt");
    });

    it("after the check was answered, the ordinary slot", async () => {
      mocks.getRoutineForEdit.mockResolvedValue(watcher({ status: "paused" }));
      mocks.getWebsiteSource.mockResolvedValue(sourceIn("resolved"));

      await save(fields());

      expect(saved()).not.toHaveProperty("nextRunAt");
    });
  });

  describe("a worker on the old behaviour", () => {
    it("is never moved onto the check, whatever is edited", async () => {
      mocks.getRoutineForEdit.mockResolvedValue(watcher({ status: "paused" }));
      mocks.getWebsiteSource.mockResolvedValue(sourceIn(null));

      await save(fields({ targetCondition: "Notify when size L can be bought." }));

      expect(mocks.resetConditionCheck).not.toHaveBeenCalled();
      expect(saved()).not.toHaveProperty("nextRunAt");
    });
  });

  /**
   * Changing the condition and changing it back is two edits, each a reset.
   * What stops a run that started before both from writing its judgement is the
   * source's version in the judgement's `WHERE` — proven against a real database
   * in `integration/initial-condition.integration.ts`.
   */
  it("changing the condition and back resets the check each time", async () => {
    mocks.getWebsiteSource.mockResolvedValue(sourceIn("pending"));

    mocks.getRoutineForEdit.mockResolvedValue(watcher());
    await save(fields({ targetCondition: "Notify when size L can be bought." }));
    mocks.getRoutineForEdit.mockResolvedValue(
      watcher({ targetCondition: "Notify when size L can be bought." }),
    );
    await save(fields({ targetCondition: CONDITION }));

    expect(mocks.resetConditionCheck).toHaveBeenCalledTimes(2);
  });
});
