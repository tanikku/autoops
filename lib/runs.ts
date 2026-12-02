import "server-only";

import { createAIProvider } from "@/lib/ai/factory";
import {
  type AIExecutionResult,
  providerErrorKind,
  TruncatedAIResponseError,
} from "@/lib/ai/provider";
import {
  isInvalidWebsiteTargetDecision,
  parseWebsiteTargetDecision,
} from "@/lib/watcher/target-decision";
import {
  type DiscoveryExecution,
  type DiscoveryProviderCall,
  executeDiscovery,
} from "@/lib/discovery/execute";
import { recordSeenItems } from "@/lib/discovery/repository";
import { getEffectiveEntitlement } from "@/lib/entitlements/index";
import { requireWorkerExecutionEntitlement } from "@/lib/entitlements/worker-execution";
import {
  entitlementAllowsEmail,
  shouldSendRunEmail,
} from "@/lib/notify/email-entitlement";
import {
  continuesFailureStreak,
  FAILURE_STREAK_LOOKBACK,
} from "@/lib/notify/failure-streak";
import type { DiscoveryCandidate } from "@/lib/discovery/types";
import {
  acquireExecutionLease,
  confirmExecutionLease,
  EXECUTION_LEASE_LOST_MESSAGE,
  ExecutionLeaseLostError,
  ExecutionSuppressedError,
  holdsExecutionLease,
  isExecutionLeaseLost,
  releaseExecutionLease,
} from "@/lib/execution-lease";
import {
  notifyRunOutcome,
  type RunNotificationKind,
} from "@/lib/notify/run-notification";
import { type DbClient, prisma } from "@/lib/prisma";
import { promptVariables, renderPrompt } from "@/lib/prompt";
import {
  detectWebsiteChange,
  type WebsiteChangeState,
} from "@/lib/watcher/change";
import { buildWebsiteChangeContext } from "@/lib/watcher/change-context";
import { decodeWebsiteContent } from "@/lib/watcher/decode";
import { isWatcherError, type WatcherErrorKind } from "@/lib/watcher/errors";
import { fetchWatchedPage } from "@/lib/watcher/fetch";
import { normalizeWebsiteContent } from "@/lib/watcher/normalize";
import {
  buildWebsiteChangeRequest,
  buildWebsiteInitialRequest,
  buildWebsiteTargetRequest,
  MAX_WEBSITE_AI_REQUEST_CHARS,
  websiteRequestSize,
} from "@/lib/watcher/website-request";
import {
  type AiAllowanceRefusal,
  type AiAllowanceReservation,
  allowanceRefusalOfRun,
  aiAllowanceRunMessage,
  reserveAiProcessing,
} from "@/lib/usage/ai-allowance";
import { recordAIExecution, recordAIFailure } from "@/lib/usage/record";
import { workerFieldLimits } from "@/lib/worker-input";
import {
  advanceWebsiteSnapshotIfCurrent,
  createWebsiteSnapshotBaseline,
  getWebsiteSnapshot,
  isWebsiteStateConflict,
  markWebsiteSnapshotCheckedIfCurrent,
  WebsiteStateConflictError,
} from "@/lib/website-snapshots";
import {
  WEBSITE_BASELINE_OUTPUT,
  WEBSITE_CONDITION_UNKNOWN_SAME_TEXT_OUTPUT,
  WEBSITE_CONDITION_UNKNOWN_TOO_SOON_OUTPUT,
  WEBSITE_NOT_TARGET_OUTPUT,
  WEBSITE_UNCHANGED_OUTPUT,
} from "@/lib/run-display";
import { monitoredPageLink } from "@/lib/watcher/monitored-link";
import { getWebsiteSource, recordConditionJudgement } from "@/lib/website-sources";
import {
  type ConditionCheckState,
  type ConditionState,
  type RunConditionState,
  planConditionCheck,
  type StoredConditionCheck,
  readStoredConditionCheck,
  readConditionState,
  stateAfterJudgement,
} from "@/lib/condition-check";
import {
  isInvalidWebsiteInitialDecision,
  parseWebsiteInitialDecision,
} from "@/lib/watcher/initial-decision";
import { acquireWebsiteDomainThrottle } from "@/lib/website-throttle";
import {
  isRoutineKind,
  isRunStatus,
  NO_RUNS,
  type RecentRun,
  type RunHistory,
  type RunHistoryDetail,
  type RunSummary,
  type WorkerRun,
} from "@/types";

const provider = createAIProvider();

type RunRecord = Awaited<ReturnType<typeof prisma.runHistory.findFirstOrThrow>>;

/**
 * Which write could not be made — the record of a success, or of a failure.
 *
 * It exists for the log, where the two read very differently: one says a run
 * that worked may not be written down, the other says a run that did not work
 * may not be either. Nothing branches on it.
 */
type PersistencePhase = "completed" | "failed";

/**
 * The run happened; writing down what it did is what failed.
 *
 * **Not an execution failure, and the whole point is not to record it as
 * one.** Until Sprint 39 the write that stores a success sat inside the same
 * `try` as the execution, so a database that would not take it sent the run
 * through the failure path — and a run that had worked was stored as `failed`,
 * carrying the database's complaint where the model's answer should have been.
 * The answer was gone and the two causes were indistinguishable afterwards.
 *
 * **What it does not claim is that nothing was written.** A driver that throws
 * after reaching the server may be reporting a lost response rather than a
 * rejected statement, and nothing here can tell which — so the row may be
 * `running`, or may be exactly what the write intended. Reading it back to
 * find out is recovery, and there is none.
 *
 * Deliberately unrelated to `ProviderErrorKind`: no model call went wrong.
 */
export class RunPersistenceError extends Error {
  readonly runId: string;
  readonly phase: PersistencePhase;

  constructor(
    phase: PersistencePhase,
    runId: string,
    options?: { cause?: unknown },
  ) {
    super(`Could not record the ${phase} state of run ${runId}.`, options);
    this.name = "RunPersistenceError";
    this.runId = runId;
    this.phase = phase;
  }
}

/** Whether a rejection means the outcome could not be written down. */
export function isRunPersistenceError(error: unknown): boolean {
  return error instanceof RunPersistenceError;
}

/**
 * The row says this worker is something execution does not know how to run.
 *
 * **Nothing happens, and that is the point.** `toRoutine` reads an unrecognised
 * kind as `prompt`, which is the right answer for a screen — it has to show
 * something, and a worker that reaches nothing outside the process is the safe
 * thing to show. It is the wrong answer for a run: executing a worker's prompt
 * because its kind could not be read would produce a confident model answer
 * about a page nobody fetched, recorded as a success.
 *
 * So the reading stays as it is and execution refuses instead. This is raised
 * before the lease, before any row, and before anything leaves the process.
 *
 * The same minimal shape as `ExecutionSuppressedError` and
 * `RunPersistenceError`: one class and one predicate, not a taxonomy.
 */
export class UnsupportedRoutineKindError extends Error {
  readonly routineId: string;
  /** What the column actually held. Kept off the message, which is read aloud. */
  readonly kind: string;

  constructor(routineId: string, kind: string) {
    super(`Worker ${routineId} has a kind execution does not recognise.`);
    this.name = "UnsupportedRoutineKindError";
    this.routineId = routineId;
    this.kind = kind;
  }
}

/** Whether a rejection means the worker's kind could not be acted on. */
export function isUnsupportedRoutineKind(error: unknown): boolean {
  return error instanceof UnsupportedRoutineKindError;
}

/**
 * Turns a stored row into the run the rest of the application sees.
 *
 * `status` is a plain string column, so it is narrowed here — the database
 * will accept anything the application does not. Every other field is named
 * rather than spread, for the same reason `toRoutine` names its own: a run
 * reaches client components, so what a column carries outwards should be
 * something it opts into rather than something it gets by default.
 */
function toRun(record: RunRecord): RunHistory {
  return {
    id: record.id,
    routineId: record.routineId,
    userId: record.userId,
    status: isRunStatus(record.status) ? record.status : "running",
    startedAt: record.startedAt,
    finishedAt: record.finishedAt,
    output: record.output,
    errorMessage: record.errorMessage,
    conditionState: readConditionState(record.conditionState),
  };
}

/**
 * How many runs the activity list shows.
 *
 * **A bound on the page, not on the history.** Every run is still recorded and
 * still reachable from its own worker's summary; what this decides is how many
 * of them one screen loads. The list previously took every run the account had
 * ever had — for a page that shows one line each.
 *
 * Twenty is a screenful and a bit. Nothing derives from it: the summary numbers
 * beside the list are counted by the database over the whole history, so this
 * can be changed without changing what any of them mean.
 */
export const RECENT_ACTIVITY_LIMIT = 20;

/**
 * The newest runs across an account, for the activity list.
 *
 * **Bounded, and narrowed to what the list draws.** Both halves matter: the
 * `take` stops the row count growing with the account's history, and the
 * `select` stops each row carrying columns the list never renders. Before this
 * the page loaded every run in full, `errorMessage` included, to show one
 * truncated line each.
 *
 * **`output` stays**, because the list shows it. Dropping it would be a change
 * to what the page says rather than to how much it reads.
 *
 * Ordered newest first, which is both what the list wants and what makes the
 * bound the *newest* twenty rather than an arbitrary twenty.
 */
export async function listRecentRuns(
  userId: string,
  limit: number = RECENT_ACTIVITY_LIMIT,
): Promise<RecentRun[]> {
  const records = await prisma.runHistory.findMany({
    where: { userId },
    orderBy: { startedAt: "desc" },
    take: limit,
    select: {
      id: true,
      status: true,
      startedAt: true,
      output: true,
      // **The kind comes along because the output cannot be read without it.**
      // Two of the sentences this column holds are AutoOps' own and are shown
      // in the account's language; every other value in it is the worker's
      // product and is not. Only a website worker writes the first kind — see
      // `lib/run-display.ts`.
      routine: { select: { name: true, kind: true } },
    },
  });

  return records.map((record) => ({
    id: record.id,
    status: isRunStatus(record.status) ? record.status : "running",
    startedAt: record.startedAt,
    output: record.output,
    routineName: record.routine.name,
    // Narrowed here as everywhere else: a stored kind this version cannot read
    // is null rather than a guess, and null is not `website`.
    routineKind: isRoutineKind(record.routine.kind) ? record.routine.kind : null,
  }));
}

/**
 * How many runs a worker's own history shows.
 *
 * **Its own number, not the activity list's.** They are both twenty today and
 * they answer different questions: the dashboard's is how much of an account's
 * recent activity fits on a summary screen, and this is how far back the trail
 * from a worker to one of its executions reaches. Sharing a constant would mean
 * a change to one of those decisions silently making the other.
 */
export const WORKER_RUN_HISTORY_LIMIT = 20;

/**
 * The newest runs of one worker, for its own history list.
 *
 * **The way back to a run that is no longer recent.** The activity list is
 * bounded to the newest twenty of an account, so a failure older than that had
 * no route to its own page — the row was still there, and nothing named its id.
 * This is that route, per worker.
 *
 * **Bounded in the query and narrowed to three columns.** `output` and
 * `errorMessage` are not among them: what a run produced and why one failed are
 * shown on the execution's own page, and reading them for a list that shows
 * neither would be paying for both.
 *
 * Scoped by `routineId` *and* `userId`, so the id in a URL cannot reach another
 * account's runs — the same pairing every other read here uses.
 */
export type WorkerRunCursor = {
  startedAt: Date;
  id: string;
};

/**
 * One page of a worker's runs, and where the next one starts.
 *
 * `nextCursor` is null when there is nothing older left — which is how the page
 * knows whether to offer a way further back at all.
 */
export type WorkerRunPage = {
  runs: WorkerRun[];
  nextCursor: WorkerRunCursor | null;
};

/**
 * A page of one worker's runs, newest first, with a way to keep going back.
 *
 * **The bound stayed; the dead end went.** The list has always been the newest
 * twenty, which is what keeps the query small. What it did not have was a way
 * to reach the twenty-first: the rows were in the database with nothing in the
 * product naming them. Production already had a worker sitting exactly on that
 * boundary, so the next scheduled run would have pushed its oldest execution
 * out of reach for good.
 *
 * **Seek, not offset.** A `skip` of twenty means "past the twenty newest *at
 * the moment of asking*", and this list grows at the top while somebody reads
 * it — a run finishing between two pages would shift everything down and show
 * page two's first row twice. A cursor names a position in the ordering
 * instead, so a new run appearing above it changes nothing about where the
 * older page begins.
 *
 * **Two keys, because one is not unique.** `startedAt` is a timestamp, and two
 * runs of the same worker can share one; ordering by it alone leaves the
 * database free to return same-instant rows in either order, and a page
 * boundary landing inside such a group would duplicate one row and lose
 * another. `id` breaks the tie in the same direction, which makes the sequence
 * total.
 *
 * **The cursor is a position, not a permission.** `routineId` and `userId` are
 * always in the filter and are never derived from it, so a cursor copied from
 * somebody else's account selects nothing of theirs — it only says where in
 * *this* worker's runs to continue. That is also why nothing here looks the
 * cursor row up first: there is no ownership to establish, and one list query
 * per page is the whole cost.
 */
export async function listRunsForWorkerPage(
  routineId: string,
  userId: string,
  cursor: WorkerRunCursor | null = null,
  limit: number = WORKER_RUN_HISTORY_LIMIT,
): Promise<WorkerRunPage> {
  const records = await prisma.runHistory.findMany({
    where: {
      routineId,
      userId,
      ...(cursor === null
        ? {}
        : {
            OR: [
              { startedAt: { lt: cursor.startedAt } },
              { startedAt: cursor.startedAt, id: { lt: cursor.id } },
            ],
          }),
    },
    orderBy: [{ startedAt: "desc" }, { id: "desc" }],
    // One more than is shown: the extra row is never rendered, it only answers
    // whether anything older exists.
    take: limit + 1,
    select: { id: true, status: true, startedAt: true },
  });

  const visible = records.slice(0, limit);
  const runs = visible.map((record) => ({
    id: record.id,
    status: isRunStatus(record.status) ? record.status : "running",
    startedAt: record.startedAt,
  }));

  // **The last row shown, not the one beyond it.** Pointing at the extra row
  // would make the next page start after it, and the run in between would be
  // skipped entirely.
  const last = visible[visible.length - 1];

  return {
    runs,
    nextCursor:
      records.length > limit && last !== undefined
        ? { startedAt: last.startedAt, id: last.id }
        : null,
  };
}

/**
 * What every worker's history adds up to, in one query.
 *
 * **Grouped by worker *and* status, which is what makes one query enough.**
 * Each row is a worker, a status, how many runs it has in that status, and the
 * newest of them. From that:
 *
 * - `totalRuns` is the counts added up,
 * - `totalFailures` is the count on the `failed` row,
 * - and the latest run is whichever row has the newest `startedAt` — the run
 *   that is newest overall is also the newest within its own status, so the
 *   greatest of the per-status maxima is it.
 *
 * **The query count does not follow the worker count.** Asking each worker for
 * its own numbers would be one query per card, which is the failure this
 * replaced a different failure with; the database groups them instead, and the
 * rows that come back are at most one per worker per status.
 *
 * **No run's payload is read.** `output` and `errorMessage` are not in the
 * grouping, are not aggregated, and never leave the database on this path.
 *
 * Tenant-scoped, like every other read here.
 */
export async function summarizeRunsByWorker(
  userId: string,
): Promise<Map<string, RunSummary>> {
  const groups = await prisma.runHistory.groupBy({
    by: ["routineId", "status"],
    where: { userId },
    _count: { _all: true },
    _max: { startedAt: true },
  });

  return foldRunGroups(groups);
}

/**
 * The same numbers for one worker.
 *
 * Scoped by `routineId` *and* `userId`, so it cannot report on somebody else's
 * worker — the summary is the only thing the detail page reads about runs, and
 * it used to read all of them to work the same four numbers out.
 */
/**
 * The most recent decision an initial check recorded for this worker, or null.
 *
 * What a finished check's state cannot say on its own: `resolved` is where
 * `match`, `no_match` and `comparison_required` all end, and the worker page
 * tells "recorded for comparison" apart from "decided". One row, one column,
 * scoped to the owner.
 */
export async function latestConditionDecision(
  routineId: string,
  userId: string,
): Promise<RunConditionState | null> {
  const row = await prisma.runHistory.findFirst({
    where: { routineId, userId, conditionState: { not: null } },
    orderBy: { startedAt: "desc" },
    select: { conditionState: true },
  });

  return row === null ? null : readConditionState(row.conditionState);
}

export async function summarizeRunsForWorker(
  routineId: string,
  userId: string,
): Promise<RunSummary> {
  const groups = await prisma.runHistory.groupBy({
    by: ["routineId", "status"],
    where: { routineId, userId },
    _count: { _all: true },
    _max: { startedAt: true },
  });

  return foldRunGroups(groups).get(routineId) ?? NO_RUNS;
}

/** One grouped row, as the aggregate returns it. */
type RunGroup = {
  routineId: string;
  status: string;
  _count: { _all: number };
  _max: { startedAt: Date | null };
};

/**
 * Turns grouped rows into one summary per worker.
 *
 * **A status the database holds but this version cannot read still counts.** It
 * is a run that happened, so it belongs in `totalRuns`; what it cannot do is
 * claim to be the latest result, because there is no word for what it was. That
 * matches `toRun`, which narrows an unreadable status rather than inventing one.
 */
function foldRunGroups(groups: RunGroup[]): Map<string, RunSummary> {
  const summaries = new Map<string, RunSummary>();

  for (const group of groups) {
    const current = summaries.get(group.routineId) ?? { ...NO_RUNS };
    const count = group._count._all;
    const latestOfStatus = group._max.startedAt;

    current.totalRuns += count;
    if (group.status === "failed") {
      current.totalFailures += count;
    }

    if (
      latestOfStatus !== null &&
      (current.lastRunAt === null || latestOfStatus > current.lastRunAt) &&
      isRunStatus(group.status)
    ) {
      current.lastRunAt = latestOfStatus;
      current.lastResult = group.status;
    }

    summaries.set(group.routineId, current);
  }

  return summaries;
}

/** Returns null for both "missing" and "someone else's" — callers 404 on either. */
export async function getRun(
  id: string,
  userId: string,
): Promise<RunHistoryDetail | null> {
  const found = await prisma.runHistory.findFirst({
    where: { id, userId },
    include: {
      routine: {
        select: {
          name: true,
          prompt: true,
          kind: true,
          // The watched page, so the run's own screen can offer it without a
          // detour through the worker's settings. One join rather than a
          // second round trip.
          websiteSource: { select: { url: true } },
        },
      },
    },
  });

  if (!found) {
    return null;
  }

  const { routine, ...record } = found;
  return {
    ...toRun(record),
    routineName: routine.name,
    routinePrompt: routine.prompt,
    // **Narrowed rather than defaulted.** A prompt run and a website run put
    // different things in that prompt column — instructions sent as they are,
    // against instructions applied to a change that was found — so a kind
    // nobody recognises has to stay unrecognised all the way to the page.
    routineKind: isRoutineKind(routine.kind) ? routine.kind : null,
    // Held to the watcher's own standard rather than trusted because it was
    // stored — see `monitoredPageLink`.
    monitoredUrl: monitoredPageLink(routine.websiteSource?.url),
  };
}

/**
 * When execution last failed, anywhere on the platform, or null if it never has.
 *
 * **An observation, and deliberately a thin one.** A failed run is visible to
 * the person who owns the worker — the activity feed, the health summary and
 * the execution's own page all say so — and visible to nobody else. Nothing
 * reads run history across tenants, so an operator watching a Closed Beta has
 * no way to notice that executions have started failing. One timestamp on
 * every tick is the smallest thing that answers that.
 *
 * **It answers "when", not "how many" and not "whose".** A window would need a
 * length, and there is no honest number to derive one from — the cron interval
 * lives in the platform's configuration rather than here. The most recent
 * failure needs no window: it cannot miss one, and it repeats on every tick
 * until something newer replaces it, which is the right direction for
 * something that only ever gets read by accident.
 *
 * **Deliberately not scoped to a tenant.** It is asked on behalf of the
 * platform, the same standing `getDueWorkers` has, and the same reason: no
 * signed-in user is involved. What comes back is a timestamp and nothing else
 * — no prompt, no output, no message, no id, nobody's email.
 *
 * **It reads `RunHistory` and nothing else**, so it survives execution moving
 * off the request: whatever runs a worker, a failure it recorded is a row here.
 * Reading what the dispatcher happened to return would not have survived it.
 *
 * `finishedAt` rather than `startedAt`, because the failure happened when it
 * was recorded, not when the run began. Requiring it to be set also keeps the
 * ordering well defined — a nullable column sorted descending would otherwise
 * put the nulls first.
 */
export async function latestExecutionFailureAt(): Promise<Date | null> {
  const latest = await prisma.runHistory.findFirst({
    where: { status: "failed", finishedAt: { not: null } },
    orderBy: { finishedAt: "desc" },
    select: { finishedAt: true },
  });

  return latest?.finishedAt ?? null;
}

/**
 * A finished run, and whether it is worth telling its owner about.
 *
 * **Internal, and it exists so that the decision is made where the facts
 * are.** Whether a website run found a change is `WebsiteChangeState`'s answer
 * and is gone by the time the run row is returned; whether a fetch was refused
 * by AutoOps' own politeness is a `WatcherErrorKind` and is gone the moment the
 * failure is recorded. Reading either back out of `output` would mean deciding
 * a notification from a string a model could also have written.
 *
 * `null` means there is nothing to send — a first check, a page that had not
 * moved, a fetch this platform declined to make — rather than a send that was
 * suppressed.
 *
 * **`runRoutine` still returns a `RunHistory`.** This shape does not leave the
 * module, so the queue contract, the dispatcher and the manual run action are
 * all untouched.
 */
type ExecutionOutcome = {
  run: RunHistory;
  notification: RunNotificationKind | null;
};

/**
 * The one fetch failure that is AutoOps refusing rather than a site failing.
 *
 * Typed as a `WatcherErrorKind` so that renaming the kind is a compile error
 * here rather than a notification policy that silently stops applying.
 */
const THROTTLED: WatcherErrorKind = "throttled";

/**
 * What a website run is worth saying, once it has finished.
 *
 * **A change that was dealt with, or a failure — and nothing else.** A first
 * check and a page that had not moved are successful runs with nothing to
 * report: an email about either would arrive on every cadence for as long as
 * the page sat still, which is the opposite of what watching a page is for.
 *
 * Read from the run's `status` and the comparison's own state, never from what
 * was written into `output`.
 */
function websiteNotification(
  run: RunHistory,
  change: WebsiteChangeState,
  notify: boolean,
): RunNotificationKind | null {
  if (run.status === "failed") {
    return "failed";
  }

  // **A change judged not to be the one waited for is told to nobody.** The
  // run completed and the page moved on; there is simply nothing to say.
  return change.state === "changed" && notify ? "website-changed" : null;
}

/**
 * Executes a routine.
 *
 * **How long this takes is the provider's business, not this function's.**
 * `ClaudeProvider` takes as long as the model does — seconds, occasionally
 * minutes, and at most the ten it is given. The stand-in returns immediately,
 * and a run that finishes in no measurable time is the honest signal that no
 * model was called.
 *
 * The run inherits the routine's owner, so both the manual and the dispatched
 * path record it without the caller having to pass a user through.
 *
 * **A failing provider is a result, not an exception.** It comes back as a
 * `failed` record, which is what makes the failure countable in the health
 * summary instead of vanishing up the call stack. Callers depend on this: the
 * manual run action reads `status` to choose its message, and the dispatcher
 * advances the schedule without having to ask.
 *
 * **A worker that is already running is the one case with no record at all.**
 * Both paths into execution arrive here — a cron tick that won a slot, and a
 * button someone pressed — and neither knows about the other, so this is the
 * only place that can tell they have met. Taking the lease first means a
 * second arrival stops before anything exists to describe it: no row, no
 * provider call, and an `ExecutionSuppressedError` for whoever asked. That is
 * deliberately not a `failed` run; nothing went wrong, and a run that never
 * started has no outcome to record.
 *
 * **The lease is execution ownership, and the claim is not.** A cron tick has
 * already spent the slot by the time it gets here (`claimRoutineSlot`), and
 * that stays spent — the slot was taken, whatever happens next. Nothing below
 * reads or writes `nextRunAt`.
 *
 * **It is not an unconditional guarantee of one run at a time.** The lease
 * lasts a fixed span and nothing renews it, so a run that outlives its own
 * lease can overlap with the one that takes over. What holds regardless is
 * that the older run cannot release the newer one's claim.
 *
 * **What it may also do is tell the worker's owner**, once the outcome is
 * recorded and the lease is back. That send cannot fail this function — see
 * `lib/notify/run-notification.ts`.
 */
export async function runRoutine(routineId: string): Promise<RunHistory> {
  // Read before taking the lease, so a worker that has been deleted still
  // reports itself as missing. Acquiring first would match no row and be
  // indistinguishable from contention — the dispatcher counts a vanished
  // worker as a failed hand-off, and that should not quietly become silence.
  //
  // **The kind comes from here rather than from `toRoutine`.** What is wanted
  // is the value the column holds, not the value a reader would be shown: the
  // conversion answers `prompt` for anything it cannot read, and running on
  // that answer is the one thing this must not do.
  //
  // **The name and the notification flag are read here rather than after the
  // run.** Both belong to the worker as it was when the run started, which is
  // the worker the message would be about; asking again afterwards would let a
  // setting changed mid-run decide something about a run it did not apply to.
  // Reading them costs nothing extra — this query already happens — and a
  // worker with notifications off never reaches the owner's row at all.
  const routine = await prisma.routine.findUniqueOrThrow({
    where: { id: routineId },
    select: {
      userId: true,
      name: true,
      prompt: true,
      kind: true,
      emailNotificationsEnabled: true,
      targetCondition: true,
    },
  });

  // **Before the lease, before the row, before anything leaves the process.**
  // A worker whose kind cannot be read has no correct execution, so it gets
  // none — no lease taken, no run recorded, no request made. Refusing later
  // would mean deciding what to write down about a run that should not have
  // been started.
  if (!isRoutineKind(routine.kind)) {
    throw new UnsupportedRoutineKindError(routineId, routine.kind);
  }

  // **The authoritative entitlement check, and the only one on this path.**
  // Scheduled and manual runs both arrive here, so a refusal placed anywhere
  // earlier would leave the other one open. Asked before the lease, the row and
  // the provider — a refused run leaves nothing behind — and asked once: a run
  // allowed now finishes even if the entitlement lapses while it is running.
  // Nothing about the worker is changed, so an account that is entitled again
  // simply runs again.
  await requireWorkerExecutionEntitlement(routine.userId);

  const lease = await acquireExecutionLease(routineId);
  if (lease === null) {
    throw new ExecutionSuppressedError(routineId);
  }

  let outcome: ExecutionOutcome;
  try {
    // Every kind shares the lease, the run row, and the release below. What
    // differs is only what happens between them.
    //
    // **A `switch` on the narrowed kind rather than a chain of ternaries**, so
    // that a kind added to `routineKinds` without a branch here is a compile
    // error rather than a worker that quietly runs as a prompt. That is not
    // hypothetical: the failure mode of the previous shape was that a
    // `discovery` worker would have reached `executePrompt` and sent its
    // instruction to a model as if it were the whole of the run.
    switch (routine.kind) {
      case "website":
        outcome = await executeWebsite(
          routineId,
          routine.userId,
          routine.prompt,
          // Absent reads as none: a worker as website workers always were.
          routine.targetCondition ?? null,
          lease.token,
        );
        break;
      case "discovery":
        outcome = await executeDiscoveryRun(routineId, routine.userId);
        break;
      case "prompt":
        outcome = await executePrompt(routineId, routine.userId, routine.prompt);
        break;
    }
  } finally {
    // Every path out of the execution above comes through here — the result,
    // the failure, and the writes that record either. **The release cannot
    // throw**, which is what stops a failed cleanup from replacing the outcome
    // it was cleaning up after. A lease left behind lapses on its own.
    await releaseExecutionLease(routineId, lease.token);
  }

  // **After the lease, and after the outcome is in the database.** Both halves
  // of that order are deliberate. A run whose outcome could not be written
  // leaves through the `try` above as a `RunPersistenceError` and never reaches
  // this line, so nothing announces a run that has no page to link to; and
  // sending outside the lease means a message that takes a moment does not make
  // the worker look busy for that moment.
  //
  // **Nothing here can change the run.** `notifyRunOutcome` returns a promise
  // that always resolves, whatever the provider did.
  // **A run the allowance refused is not a failure anybody is emailed about.**
  // It is `failed` only because a run has no other way to finish; nothing went
  // wrong, and the next scheduled run tries again on its own cadence.
  if (allowanceRefusalOfRun(outcome.run) !== null) {
    outcome = { ...outcome, notification: null };
  }

  // **Nor is a run that outlived its lease.** Another run holds the worker, or
  // will; this one only recorded that it kept nothing. See `runFinalization`.
  if (outcome.run.status === "failed" && outcome.run.errorMessage === EXECUTION_LEASE_LOST_MESSAGE) {
    outcome = { ...outcome, notification: null };
  }

  // **One failure email per streak.** A worker already reported broken, and
  // not working since, is not news again — whichever error it hit this time.
  // Read only when an email could follow; the run itself is left as recorded.
  if (
    outcome.notification === "failed" &&
    routine.emailNotificationsEnabled &&
    (await failureAlreadyReported(outcome.run))
  ) {
    outcome = { ...outcome, notification: null };
  }

  // **The run decides whether there is anything to tell, the worker whether
  // to tell it, and the plan whether this worker may.** The plan is read last
  // and only when the first two already say yes.
  if (
    outcome.notification !== null &&
    shouldSendRunEmail({
      notification: outcome.notification,
      emailNotificationsEnabled: routine.emailNotificationsEnabled,
      entitlementAllows:
        outcome.notification !== null &&
        routine.emailNotificationsEnabled &&
        (await planAllowsEmail(routineId, routine.userId)),
    })
  ) {
    // **Read only when the message will carry it.** A changed page is the one
    // notification whose reader's next move is the page itself, so the address
    // is fetched here rather than threaded through the execution — this branch
    // is reached only when a page actually moved, which is rare and has just
    // finished doing far more expensive work.
    //
    // **A read that fails costs the message nothing.** `getWebsiteSource`
    // answering null, or throwing, leaves a notification with no watched-page
    // action rather than no notification.
    const sourceUrl =
      outcome.notification === "website-changed" ||
      outcome.notification === "website-condition-met"
        ? await websiteSourceUrlForNotification(routineId, routine.userId)
        : null;

    await notifyRunOutcome({
      runId: outcome.run.id,
      routineId,
      userId: routine.userId,
      workerName: routine.name,
      kind: outcome.notification,
      sourceUrl,
      // Set by whichever write recorded the outcome. The fallback is for the
      // shape rather than for a case that happens: a run that reaches here has
      // been finished by `recordSuccess` or `recordFailure`, and both write it.
      finishedAt: outcome.run.finishedAt ?? new Date(),
      output: outcome.run.output,
    });
  }

  return outcome.run;
}

/**
 * Whether this worker was already failing before `run`, so its owner has
 * already been emailed about it.
 *
 * **Earlier runs only, by when they started.** Runs of one worker never
 * overlap — each holds the execution lease from its row being written to its
 * outcome being recorded — so every run that started before this one has
 * already finished, and the answer does not depend on when this is asked.
 * `run` itself is excluded by id as well as by time.
 *
 * At most `FAILURE_STREAK_LOOKBACK` rows are read; see `continuesFailureStreak`
 * for how they are judged.
 *
 * **Not knowing sends.** A read that fails is logged and treated as a first
 * failure: one extra email is a smaller loss than a failure nobody hears about.
 */
async function failureAlreadyReported(run: RunHistory): Promise<boolean> {
  try {
    const earlier = await prisma.runHistory.findMany({
      where: {
        routineId: run.routineId,
        id: { not: run.id },
        startedAt: { lt: run.startedAt },
      },
      orderBy: { startedAt: "desc" },
      take: FAILURE_STREAK_LOOKBACK,
      select: { status: true, errorMessage: true },
    });

    return continuesFailureStreak(earlier);
  } catch (error) {
    console.error("[worker] earlier runs could not be read — failure email sent", run.routineId, error);
    return false;
  }
}

/**
 * Whether the account's plan lets this worker email it, read when the email is
 * about to go rather than when the run began — a run can take minutes, and the
 * plan is whatever it is now.
 *
 * **Not knowing is not permission.** A read that fails sends nothing and is
 * logged; the run's own outcome is already recorded and is left exactly as it
 * is.
 */
async function planAllowsEmail(routineId: string, userId: string): Promise<boolean> {
  try {
    return entitlementAllowsEmail(await getEffectiveEntitlement(userId), routineId);
  } catch (error) {
    console.error("[worker] email entitlement could not be read — not sent", routineId, error);
    return false;
  }
}

/**
 * The watched address, for a notification that is about to mention it.
 *
 * **Best effort, like the notification it feeds.** Everything here happens
 * after the run's outcome is in the database, and a message that arrives
 * without its watched-page action is better than one that does not arrive —
 * so a read that fails is a missing link rather than a missing email.
 *
 * **Scoped by owner, through the reader that already enforces it.** The id of
 * a worker is not a secret, and `getWebsiteSource` answers null for somebody
 * else's — which is the same answer as "has none", and the right one.
 */
async function websiteSourceUrlForNotification(
  routineId: string,
  userId: string,
): Promise<string | null> {
  try {
    return (await getWebsiteSource(routineId, userId))?.url ?? null;
  } catch {
    // The driver's own complaint names tables and connection strings; a run
    // that has already been recorded is not made wrong by it.
    console.warn("[notify] watched address could not be read —", routineId);
    return null;
  }
}

/**
 * How long the model is given to answer a prompt worker.
 *
 * **Named here because it belongs to this caller, not to the provider.** The
 * provider still keeps its own ten-minute fallback for anything that asks for
 * nothing; what that fallback was never meant to be is a decision about how
 * long a scheduled worker may hold a tick. It arrived as the number the SDK
 * would have calculated from `max_tokens`, and it stayed because nothing had
 * chosen anything else.
 *
 * **Three minutes, and the two numbers it sits between are the reason.** A
 * tick answers an HTTP request that is cut off at the edge after five minutes
 * of silence, and the dispatcher stops starting workers after four. At three
 * minutes a single run finishes inside both: one worker cannot spend the whole
 * response on its own, and a run that reaches the limit still leaves the
 * dispatcher a check to make before it starts the next one. Ten minutes fits
 * inside neither, which is the whole of what this changes.
 *
 * **Deliberately not `WEBSITE_AI_TIMEOUT_MS`, and not derived from it.** That
 * one is two minutes because a website change is *one step* of a run that has
 * already spent time fetching a page; this is the whole of a prompt worker's
 * run. The two answer different questions and happen to be close, which is not
 * a reason to write them once.
 *
 * **It is not a claim about how long a generation takes.** No prompt worker has
 * ever been observed running long in production, so this is a bound taken from
 * what the platform allows rather than from what the model needs — and a
 * generation that would have finished at four minutes now fails at three.
 */
export const PROMPT_AI_TIMEOUT_MS = 180_000;

/**
 * The most a prompt worker's answer may run to.
 *
 * **Room for the longest answer seen, with some to spare** — the largest
 * observed was about three quarters of this. An answer that reaches it is cut
 * off and fails the run rather than being kept as if it were whole.
 */
export const PROMPT_AI_MAX_TOKENS = 10_000;

/**
 * Writes down the one call a discovery run may make, whichever way it went.
 *
 * **Three outcomes, and the common one is silence.** A worker with no search, a
 * search that found nothing, and a search whose every result had already been
 * recommended all reach this with nothing: no model was asked, so there is
 * nothing to record. Only a call that actually left the machine produces a row.
 *
 * Best-effort throughout — neither branch can throw, and neither changes what
 * the run is about to be recorded as.
 */
async function recordDiscoveryCall(
  userId: string,
  runId: string,
  call: DiscoveryProviderCall,
): Promise<void> {
  if (call === null) {
    return;
  }

  const context = {
    userId,
    feature: "discovery",
    runId,
    usagePeriodId: call.usagePeriodId,
  } as const;

  if (call.kind === "result") {
    await recordAIExecution(context, call.result);
    return;
  }

  await recordAIFailure(context, call.error);
}

/**
 * A prompt worker's execution, once the right to run it is held.
 *
 * Split out so the lease has a single, obvious span: everything in here
 * happens while it is held, and the caller's `finally` gives it back.
 *
 * **Unchanged by the arrival of website workers.** They take a different
 * branch above rather than a flag inside this one, so what a prompt worker
 * does is exactly what it did.
 */
async function executePrompt(
  routineId: string,
  userId: string,
  routinePrompt: string,
): Promise<ExecutionOutcome> {
  // **Outside everything below**, because a run that has no row has not
  // started. The dispatcher counts a worker it could not start as `failed`,
  // and this is one of the ways that happens — it is not the same event as a
  // run that ran and could not be written down.
  const run = await prisma.runHistory.create({
    data: { routineId, userId, status: "running" },
  });

  // **Only the execution is inside this `try`.** The write that records a
  // success used to be in here too, which meant a database that refused it
  // sent a working run down the failure path. What can fail here is the
  // prompt and the model, and both of those are results a run can have.
  let call:
    | { readonly sent: true; readonly result: AIExecutionResult }
    | { readonly sent: false; readonly refusal: AiAllowanceRefusal };
  // Outside the `try`, so a call that failed is recorded against its period too.
  let usagePeriodId: string | null = null;
  try {
    const prompt = renderPrompt(routinePrompt, promptVariables());

    // After the prompt is rendered and immediately before it is sent: a prompt
    // that cannot be rendered never takes a unit.
    const reservation = await reserveAiProcessingFor(routineId, userId);

    if (reservation?.granted) {
      usagePeriodId = reservation.usagePeriodId;
    }

    // **No `system`.** A prompt worker's instruction and its material are the
    // same text, exactly as they have always been — the field exists for the
    // caller that has two separate things to send.
    //
    // **The deadline is said rather than left to the provider.** Every other
    // caller already names its own; this one was the last taking whatever the
    // provider happened to allow, which was longer than the tick it runs
    // inside. See `PROMPT_AI_TIMEOUT_MS`.
    call =
      reservation === null || reservation.granted
        ? {
            sent: true,
            result: await provider.execute({
              user: prompt,
              timeoutMs: PROMPT_AI_TIMEOUT_MS,
              maxTokens: PROMPT_AI_MAX_TOKENS,
            }),
          }
        : { sent: false, refusal: reservation.refusal };
  } catch (error) {
    // **Before the failure is recorded, and it cannot change it.** A call
    // that was made was billable whether or not it answered, and
    // `recordAIFailure` writes nothing for the failures that never reached a
    // provider. Nothing here is awaited for its result: it cannot throw.
    await recordUnusableOrFailedCall(
      { userId, feature: "prompt", runId: run.id, usagePeriodId },
      error,
    );

    // **The kind is logged, not stored**, and it is logged only here — this is
    // the one place the failure is a provider's. Naming a column for it means
    // deciding what `failed` means, and that is not settled.
    console.error(
      "[worker] run failed —",
      error instanceof TruncatedAIResponseError
        ? "truncated"
        : providerErrorKind(error),
      "—",
      error,
    );

    return {
      run: await recordFailure(run.id, providerFailureMessage(error)),
      notification: "failed",
    };
  }

  if (!call.sent) {
    return {
      run: await recordFailure(run.id, aiAllowanceRunMessage(call.refusal)),
      notification: null,
    };
  }

  const { result } = call;

  // **Outside the transaction that records the run, and before it.** A row
  // about what a call used is not part of what a run produced, and putting
  // the two writes together would let a bookkeeping failure take a finished
  // run down with it. Nothing is recorded for the stand-in.
  await recordAIExecution(
    { userId, feature: "prompt", runId: run.id, usagePeriodId },
    result,
  );

  // **Every completed prompt run is worth telling somebody about, including
  // one that produced nothing.** A prompt worker exists to answer, so the
  // answer arriving is the event — there is no equivalent of a page that had
  // not moved, and judging an answer by its length would be AutoOps deciding
  // whether a model's reply was worth reading.
  return {
    run: await recordSuccess(run.id, result.text),
    notification: "prompt-completed",
  };
}

/**
 * A discovery worker's execution, once the right to run it is held.
 *
 * ```
 * row → search, subtract, choose (no transaction) → write what it chose (one)
 * ```
 *
 * **Thin on purpose.** What a discovery run consists of lives in
 * `lib/discovery/execute.ts`; what is here is the part every kind shares — a
 * row before anything starts, a transaction after everything has finished, and
 * the decision about whether the owner hears about it.
 *
 * **The provider and the model are asked outside any transaction.** A search
 * takes up to twenty seconds and a selection up to two minutes; a transaction
 * held across either would hold one of ten connections for that long and put
 * the network in the middle of two writes.
 */
async function executeDiscoveryRun(
  routineId: string,
  userId: string,
): Promise<ExecutionOutcome> {
  // A row first, for the same reason the other two kinds get one: an attempt
  // that reached execution is an attempt, however it turns out.
  const run = await prisma.runHistory.create({
    data: { routineId, userId, status: "running" },
  });

  let execution: DiscoveryExecution;
  try {
    execution = await executeDiscovery(routineId, userId, { aiProvider: provider });
  } catch (error) {
    // Everything this module expects to go wrong comes back as a `failed`
    // execution rather than a throw; reaching here means something unexpected
    // did. The row still gets a fixed sentence — an unexpected error's message
    // was not written for anybody.
    console.error("[worker] discovery run failed unexpectedly", routineId, error);
    return {
      run: await recordFailure(run.id, "Execution failed."),
      notification: "failed",
    };
  }

  // **One place for both outcomes, because a discovery run makes at most one
  // call.** Whether it succeeded, failed, or was never made at all is decided
  // where the call happened; what is added here is whose run it was.
  await recordDiscoveryCall(userId, run.id, execution.call);

  if (execution.status === "failed") {
    return {
      run: await recordFailure(run.id, execution.errorMessage),
      notification: "failed",
    };
  }

  const finished = await finalizeDiscoveryRun(
    routineId,
    run.id,
    execution.selected,
    execution.output,
  );

  return {
    run: finished,
    // **A run that chose nothing tells nobody.** It is a successful run with
    // nothing to report, exactly as a website worker's unchanged page is, and
    // an email about it would arrive on every cadence for as long as the search
    // stayed quiet. A finalization that failed is a `failed` row and is told
    // about like any other.
    notification:
      finished.status === "failed"
        ? "failed"
        : execution.selected.length > 0
          ? "prompt-completed"
          : null,
  };
}

/**
 * Writes down what the run chose and that it finished, together.
 *
 * **One transaction, two writes, no network.** A run recorded as completed
 * whose choices were not written down would offer the same things again
 * tomorrow and nothing on any screen would say why; choices written against a
 * run that was never finished would exclude items on behalf of a run nobody can
 * see. Both go in, or neither does.
 *
 * **The unique constraint on `(routineId, itemKey)` is the last defence and is
 * allowed to absorb a conflict.** Two runs of the same worker can overlap — a
 * lease that lapsed, a hand-started run beside a scheduled one — and both can
 * choose the same thing. `recordSeenItems` passes `skipDuplicates`, so the
 * second write records what it can and the run still finishes: a duplicate row
 * is prevented without a duplicate *failure* being invented. **Nothing retries.**
 */
async function finalizeDiscoveryRun(
  routineId: string,
  runId: string,
  selected: readonly DiscoveryCandidate[],
  output: string,
): Promise<RunHistory> {
  try {
    return await prisma.$transaction(async (tx) => {
      await recordSeenItems(routineId, selected, tx);

      return recordSuccess(runId, output, tx);
    });
  } catch (error) {
    console.error("[worker] discovery finalization did not commit", routineId, error);

    return recordFailure(runId, "Execution failed.");
  }
}

/**
 * What a website worker's run says when nothing went wrong.
 *
 * **Written by AutoOps, not by a model**, which is the whole difference between
 * these and a prompt worker's output: no model is called on either of these
 * paths, so the row has to say something for itself. They are fixed sentences
 * rather than composed ones so that two runs of the same worker in the same
 * state are identical.
 *
 * **Imported rather than spelled out here**, because a screen has to recognise
 * exactly these two strings to show them in the account's language
 * (`lib/run-display.ts`). Two copies of a sentence would not fail anything —
 * the write would keep working and the recognition would quietly stop.
 */
const BASELINE_NOT_ESTABLISHED = WEBSITE_BASELINE_OUTPUT;
const CONTENT_UNCHANGED = WEBSITE_UNCHANGED_OUTPUT;

/**
 * Why a change could not be dealt with.
 *
 * **Each of these leaves the baseline where it was**, so the same change is
 * found again on the next run and can be dealt with then. What they cost is one
 * run; what they do not cost is the change.
 *
 * Short and fixed, because they are stored and read by the person whose worker
 * it is. Whatever detail there is — a provider's own wording, the kind of
 * failure, which stage it happened at — goes to the log, where it belongs.
 */
const AI_NOT_CONFIGURED =
  "AI service is not configured for website change processing.";
const INSTRUCTIONS_INVALID = "Website change instructions are invalid.";
const REQUEST_TOO_LARGE = "Website change request is too large.";
const CHANGE_PROCESSING_FAILED = "Website change processing failed.";

/** A website worker with nowhere to look. Configuration, not a failure to fetch. */
const NO_WEBSITE_CONFIGURED = "This worker has no website address to watch.";

/**
 * Somebody else moved the baseline while this run was looking at the page.
 *
 * **Not a failure of the page and not a failure of the platform.** The run did
 * its work on a state that is no longer current, so its conclusion is about
 * something that has already been superseded. Nothing is written, and the next
 * run starts from what is there now.
 */
const STATE_CHANGED_DURING_RUN = "Website state changed during execution.";

/**
 * A stored condition-check state this version did not write, or one that
 * contradicts itself. The run stops before the model, the baseline or any email
 * about a match; the value is left exactly as it is for somebody to look at.
 */
const CONDITION_CHECK_STATE_INVALID =
  "This worker's condition check state could not be read.";

/**
 * A website worker's execution, once the right to run it is held.
 *
 * ```
 * source → fetch → decode → normalize → baseline → compare
 * ```
 *
 * **Every step is somebody else's module.** Nothing here parses HTML, resolves
 * a charset, or decides what counts as a change; doing any of that a second
 * time in here is how two answers to the same question start disagreeing.
 *
 * **The reading is separate from the writing, and only the writing is in a
 * transaction.** Fetching a page takes seconds and can take twenty; holding a
 * database transaction open across it would hold one of ten connections for
 * the duration and put the network in the middle of something that should only
 * ever contain two writes.
 */
async function executeWebsite(
  routineId: string,
  userId: string,
  routinePrompt: string,
  targetCondition: string | null,
  /** Checked by the initial condition check only; no other path reads it. */
  leaseToken: string,
): Promise<ExecutionOutcome> {
  // A row first, for the same reason a prompt worker gets one: an attempt that
  // reached execution is an attempt, however it turns out. One run, one row.
  const run = await prisma.runHistory.create({
    data: { routineId, userId, status: "running" },
  });

  let inspection: WebsiteInspection;
  // Read once, before the fetch: its condition state and hash are what any
  // initial judgement below is written against.
  let source: NonNullable<Awaited<ReturnType<typeof getWebsiteSource>>>;
  let stored: StoredConditionCheck;

  try {
    // Scoped to the owner, through the routine — a source has no owner column
    // of its own, and this is the only thing that says who it belongs to.
    const found = await getWebsiteSource(routineId, userId);
    if (found === null) {
      // **Not a fallback to running the prompt.** A website worker with no
      // address configured has nothing to do, and doing something else instead
      // would answer a question nobody asked.
      console.error("[worker] website run has no source configured", routineId);
      return {
        run: await recordFailure(run.id, NO_WEBSITE_CONFIGURED),
        notification: "failed",
      };
    }

    source = found;

    // **Null and nonsense are read apart, and before the page is fetched.** A
    // null state is the old behaviour; a value this version did not write, or a
    // state missing what it must carry, is neither the old behaviour nor a
    // judgement — the run stops before the fetch, the model, the baseline or any
    // email about a match, and the value is left as it is for somebody to see.
    stored = readStoredConditionCheck({
      state: source.conditionCheckState,
      hash: source.conditionCheckedHash,
      at: source.conditionCheckedAt,
    });
    if (stored.kind === "invalid") {
      console.error(
        "[worker] condition check state cannot be read — reason=" + stored.reason,
        routineId,
        source.id,
      );
      return {
        run: await recordFailure(run.id, CONDITION_CHECK_STATE_INVALID),
        notification: "failed",
      };
    }

    inspection = await inspectWebsite(source.id, source.url);
  } catch (error) {
    // **The kind is logged, not stored**, the same standing the provider's kind
    // has. Nothing about the page itself is logged — not the body, not the
    // text, not the address.
    console.error(
      "[worker] website run failed —",
      watcherFailureKind(error),
      "—",
      error,
    );

    // Nothing got as far as comparing, so nothing about the stored state is
    // touched — not even the time it was last looked at.
    const failed = await recordFailure(run.id, watcherFailureMessage(error));

    // **The one failure nobody is emailed about.** A throttled fetch is AutoOps
    // declining to ask a site for a page it asked for a moment ago — our own
    // politeness, not the site's failure and not anything the owner can act on.
    // **Only the notification is excluded**: the run is still `failed`, still
    // carries its reason, and is still what `latestExecutionFailureAt` reads.
    return {
      run: failed,
      notification:
        isWatcherError(error) && error.kind === THROTTLED ? null : "failed",
    };
  }

  // **The initial condition check comes first, and only for the workers that owe
  // one.** Everything else — a worker with no condition, one on the old
  // behaviour, one whose initial question is answered — takes the path below,
  // unchanged. See `lib/condition-check.ts`.
  const plan = planConditionCheck({
    stored,
    targetCondition,
    currentHash: inspection.current.contentHash,
    now: new Date(),
  });

  // Already stopped above; kept so that an unreadable state can never fall
  // through to the old behaviour below.
  if (plan.kind === "invalid") {
    return {
      run: await recordFailure(run.id, CONDITION_CHECK_STATE_INVALID),
      notification: "failed",
    };
  }

  if (plan.kind === "judge" && targetCondition !== null && stored.kind === "tracked") {
    return processInitialCondition(routineId, userId, run.id, routinePrompt, {
      source: {
        id: source.id,
        url: source.url,
        state: stored.state,
        hash: stored.hash,
        version: source.updatedAt,
      },
      targetCondition,
      inspection,
      leaseToken,
    });
  }

  if (plan.kind === "skip-same-text" || plan.kind === "skip-too-soon") {
    // Undecided before, and not judged again now: the text is the text that was
    // judged, or the last judgement is too recent. **Nothing about the check is
    // written** — not its state, not the judged hash, not its time — and nothing
    // is spent. The baseline is only marked as looked at: a change seen here has
    // not been dealt with, exactly as the change path leaves a change it could
    // not process (`finalizeChecked`).
    return {
      run: await finalizeChecked(routineId, run.id, inspection.websiteSourceId, inspection.baseline, {
        status: "completed",
        output:
          plan.kind === "skip-same-text"
            ? WEBSITE_CONDITION_UNKNOWN_SAME_TEXT_OUTPUT
            : WEBSITE_CONDITION_UNKNOWN_TOO_SOON_OUTPUT,
      }, leaseToken),
      notification: null,
    };
  }

  const finished =
    inspection.change.state === "changed"
      ? await processWebsiteChange(
          routineId,
          userId,
          run.id,
          routinePrompt,
          targetCondition,
          inspection,
        )
      : { run: await finalizeWebsiteRun(routineId, run.id, inspection), notify: true };

  return {
    run: finished.run,
    notification: websiteNotification(finished.run, inspection.change, finished.notify),
  };
}

/**
 * Turns a detected change into something a person can read, and only then moves
 * the baseline past it.
 *
 * ```
 * can we? → what to say → what changed → ask the model → keep it, atomically
 * ```
 *
 * **Every way this can fail leaves the baseline alone.** That is the property
 * the whole ordering exists for: the change stays undealt-with, the next run
 * finds it again, and nothing is lost except one run. The opposite arrangement
 * — move the baseline, then try to describe the change — would spend the change
 * on a run that could not use it.
 *
 * **The model is asked before anything is written and outside any transaction.**
 * It can take minutes; a transaction held across it would hold a database
 * connection for the same minutes.
 */
async function processWebsiteChange(
  routineId: string,
  userId: string,
  runId: string,
  routinePrompt: string,
  targetCondition: string | null,
  inspection: WebsiteInspection,
): Promise<WebsiteChangeOutcome> {
  const { websiteSourceId, baseline, current } = inspection;

  if (baseline === null) {
    // Unreachable by construction — `changed` implies a baseline — but the
    // narrowing has to go somewhere, and treating it as a conflict is the
    // reading that writes nothing.
    return told(finalizeChecked(routineId, runId, websiteSourceId, null, {
      status: "failed",
      message: STATE_CHANGED_DURING_RUN,
    }));
  }

  const failWithoutAdvancing = (message: string) =>
    told(
      finalizeChecked(routineId, runId, websiteSourceId, baseline, {
        status: "failed",
        message,
      }),
    );

  // **The stand-in cannot be allowed near this.** It answers everything with a
  // fixed sentence; storing that as the summary and advancing the baseline
  // would consume a change and leave a description of nothing in its place.
  // A prompt worker getting that sentence is confusing. Here it is lossy.
  if (provider.mode !== "real") {
    console.error(
      "[worker] website change needs a real provider — stand-in refused",
      routineId,
    );
    return failWithoutAdvancing(AI_NOT_CONFIGURED);
  }

  // The instruction is checked again here rather than trusted from the form.
  // The column has no length of its own, so a row written before the limit
  // existed, or by anything that skipped the form, would otherwise arrive
  // unbounded at a paid API.
  const instruction = routinePrompt.trim();
  if (
    instruction.length === 0 ||
    instruction.length > workerFieldLimits.prompt
  ) {
    console.error("[worker] website change instructions are unusable", routineId);
    return failWithoutAdvancing(INSTRUCTIONS_INVALID);
  }

  const context = buildWebsiteChangeContext(
    baseline.normalizedContent,
    current.normalizedContent,
  );
  // **The condition, when there is one, changes only what is asked and how the
  // answer is read.** Without one the request is the one a website worker has
  // always sent, answered in free text exactly as before.
  const request =
    targetCondition === null
      ? buildWebsiteChangeRequest(instruction, context)
      : buildWebsiteTargetRequest(instruction, targetCondition, context);

  if (websiteRequestSize(request) > MAX_WEBSITE_AI_REQUEST_CHARS) {
    console.error("[worker] website change request exceeds the limit", routineId);
    return failWithoutAdvancing(REQUEST_TOO_LARGE);
  }

  // **Every refusal above this line is free.** A stand-in provider, an
  // unusable instruction and an oversized request all end the run before
  // anything is sent, so none of them is recorded as a call — which is why
  // the recording lives here rather than at the top of the function, and why
  // the allowance is taken here and not before them.
  let reservation: AiAllowanceReservation | null;
  try {
    reservation = await reserveAiProcessingFor(routineId, userId);
  } catch {
    return failWithoutAdvancing(CHANGE_PROCESSING_FAILED);
  }

  // The baseline stays where it was, so the same change is found again once
  // there is allowance to describe it.
  if (reservation !== null && !reservation.granted) {
    return failWithoutAdvancing(aiAllowanceRunMessage(reservation.refusal));
  }

  const usagePeriodId = reservation?.usagePeriodId ?? null;

  let result: AIExecutionResult;
  try {
    result = await provider.execute(request);
  } catch (error) {
    // A cut-off summary fails here too, before the baseline can move past it.
    await recordUnusableOrFailedCall(
      { userId, feature: "website", runId, usagePeriodId },
      error,
    );
    console.error(
      "[worker] website change processing failed —",
      error instanceof TruncatedAIResponseError
        ? "truncated"
        : providerErrorKind(error),
      "—",
      error,
    );
    return failWithoutAdvancing(CHANGE_PROCESSING_FAILED);
  }

  // **Recorded before the answer is judged.** A summary that comes back empty
  // fails the run, but the call that produced it was made and paid for all
  // the same.
  await recordAIExecution(
    { userId, feature: "website", runId, usagePeriodId },
    result,
  );

  if (targetCondition !== null) {
    return decideTargetChange(
      routineId,
      runId,
      inspection,
      baseline,
      result.text,
      failWithoutAdvancing,
    );
  }

  const output = result.text;

  // **An answer of nothing is not an answer.** Storing it would leave a run
  // marked as dealt-with whose description is blank, and the baseline would
  // have moved past the change that produced it.
  if (output.trim().length === 0) {
    console.error("[worker] website change produced no summary", routineId);
    return failWithoutAdvancing(CHANGE_PROCESSING_FAILED);
  }

  return told(advanceWebsiteBaseline(routineId, runId, inspection, baseline, output));
}

/**
 * Keeps the summary and moves the baseline past the change, together.
 *
 * **The only place a change is consumed.** Both writes are conditional on the
 * baseline still being the one that was described: a run that spent a minute
 * waiting for a model may find another run has already dealt with the same
 * change, and in that case this one's work is discarded rather than written
 * over the newer state.
 *
 * **A discarded summary is not stored on the failed run either.** It describes
 * a transition from a baseline that no longer exists, so keeping it would mean
 * a run whose output is about something that did not happen from here.
 */
/**
 * An initial condition check: the page as it is now, judged against the owner's
 * condition — for a worker hired after the check existed that still owes one.
 *
 * ```
 * can we? → reserve one unit → ask once → read the answer → write it, atomically
 * ```
 *
 * **Every failure leaves the check owed and the page untouched.** No judgement,
 * no baseline move, no state change: the next run asks again. That retry spends
 * AI processing again, exactly as a change that could not be described does.
 *
 * **One write, guarded by everything the judgement depended on.** The source's
 * address, its state and hash as read before the fetch, and the worker's
 * condition text are all in the `WHERE` (`recordConditionJudgement`). An edit
 * that changed any of them while the model was being asked makes the write match
 * nothing, and the whole finalisation — baseline, state, run — is abandoned.
 *
 * **Only a match is told.** No-match, unknown and comparison-required complete
 * quietly; the reason is on the run either way. A comparison is recorded, not
 * decided: nothing has changed yet that could be told.
 */
async function processInitialCondition(
  routineId: string,
  userId: string,
  runId: string,
  routinePrompt: string,
  input: {
    source: {
      id: string;
      url: string;
      state: ConditionCheckState;
      hash: string | null;
      /** The source's `updatedAt` when the run read it: see `recordConditionJudgement`. */
      version: Date;
    };
    targetCondition: string;
    inspection: WebsiteInspection;
    /** This run's lease, confirmed before spending, before asking, and when writing. */
    leaseToken: string;
  },
): Promise<ExecutionOutcome> {
  const { source, targetCondition, inspection, leaseToken } = input;
  const { baseline, current } = inspection;

  // **A failure is written under the lease too**, so a run that has lost it
  // touches neither the baseline nor the failure streak of the run that took
  // over: it records only that it kept nothing (`runFinalization`).
  const fail = async (message: string): Promise<ExecutionOutcome> => ({
    run:
      baseline === null
        ? await runFinalization(routineId, runId, (tx) => recordFailure(runId, message, tx), leaseToken)
        : await finalizeChecked(
            routineId,
            runId,
            inspection.websiteSourceId,
            baseline,
            { status: "failed", message },
            leaseToken,
          ),
    notification: "failed",
  });

  // **Asked before each step worth not taking**: a run that can already see its
  // lease is gone spends nothing and asks nothing. These are reads, so the lease
  // can still lapse right after one answers — what keeps a late answer out is
  // the check inside the final write. Nothing reserved is given back.
  const leaseLost = async (step: string): Promise<ExecutionOutcome> => {
    console.warn(`[worker] initial condition check stopped — lease lost before ${step}`, routineId);
    return { run: await recordFailure(runId, EXECUTION_LEASE_LOST_MESSAGE), notification: null };
  };

  // The stand-in answers everything with one sentence; written down as a
  // judgement it would settle a question nobody asked a model.
  if (provider.mode !== "real") {
    console.error("[worker] initial condition check needs a real provider — stand-in refused", routineId);
    return fail(AI_NOT_CONFIGURED);
  }

  const instruction = routinePrompt.trim();
  if (instruction.length === 0 || instruction.length > workerFieldLimits.prompt) {
    console.error("[worker] initial condition check instructions are unusable", routineId);
    return fail(INSTRUCTIONS_INVALID);
  }

  const request = buildWebsiteInitialRequest(
    instruction,
    targetCondition,
    current.normalizedContent,
  );

  if (websiteRequestSize(request) > MAX_WEBSITE_AI_REQUEST_CHARS) {
    console.error("[worker] initial condition check request exceeds the limit", routineId);
    return fail(REQUEST_TOO_LARGE);
  }

  if (!(await holdsExecutionLease(routineId, leaseToken))) {
    return leaseLost("reserving");
  }

  // Taken immediately before the request, and never given back afterwards.
  let reservation: AiAllowanceReservation | null;
  try {
    reservation = await reserveAiProcessingFor(routineId, userId);
  } catch {
    return fail(CHANGE_PROCESSING_FAILED);
  }

  if (reservation !== null && !reservation.granted) {
    return fail(aiAllowanceRunMessage(reservation.refusal));
  }

  const usagePeriodId = reservation?.usagePeriodId ?? null;

  // Reserving can take a moment; the lease can lapse during it.
  if (!(await holdsExecutionLease(routineId, leaseToken))) {
    return leaseLost("asking");
  }

  let result: AIExecutionResult;
  try {
    result = await provider.execute(request);
  } catch (error) {
    await recordUnusableOrFailedCall({ userId, feature: "website", runId, usagePeriodId }, error);
    console.error(
      "[worker] initial condition check failed —",
      error instanceof TruncatedAIResponseError ? "truncated" : providerErrorKind(error),
      "—",
      error,
    );
    return fail(CHANGE_PROCESSING_FAILED);
  }

  await recordAIExecution({ userId, feature: "website", runId, usagePeriodId }, result);

  let decision;
  try {
    decision = parseWebsiteInitialDecision(result.text);
  } catch (error) {
    console.error(
      "[worker] initial condition decision could not be used —",
      isInvalidWebsiteInitialDecision(error) ? error.detail : "unknown",
      "—",
      routineId,
    );
    return fail(CHANGE_PROCESSING_FAILED);
  }

  const judgedAt = new Date();
  const run = await runFinalization(routineId, runId, async (tx) => {
    const written = await recordConditionJudgement(tx, {
      sourceId: source.id,
      expected: {
        url: source.url,
        state: source.state,
        hash: source.hash,
        targetCondition,
        version: source.version,
      },
      next: {
        state: stateAfterJudgement(decision.state),
        hash: current.contentHash,
        at: judgedAt,
      },
    });

    if (!written) {
      throw new WebsiteStateConflictError(source.id);
    }

    // The baseline becomes the text that was judged, so the next run compares
    // against exactly what this decision was about — **except for a comparison
    // found on a page that has already moved.** Ordinary monitoring takes over
    // from here, and it is what can judge a change; leaving the baseline where it
    // was hands it the change since, instead of absorbing that change unjudged.
    if (baseline === null) {
      await createWebsiteSnapshotBaseline(
        source.id,
        {
          normalizedContent: current.normalizedContent,
          contentHash: current.contentHash,
          at: judgedAt,
        },
        tx,
      );
    } else if (
      inspection.change.state === "unchanged" ||
      decision.state === "comparison_required"
    ) {
      if (!(await markWebsiteSnapshotCheckedIfCurrent(source.id, baseline, judgedAt, tx))) {
        throw new WebsiteStateConflictError(source.id);
      }
    } else if (!(await advanceWebsiteSnapshotIfCurrent(source.id, baseline, current, judgedAt, tx))) {
      throw new WebsiteStateConflictError(source.id);
    }

    return recordSuccess(runId, decision.summary, tx, decision.state);
  }, leaseToken);

  return {
    run,
    notification:
      run.status === "failed"
        ? "failed"
        : run.conditionState === "match"
          ? "website-condition-met"
          : null,
  };
}

/** A finished website run, and whether its change is one to tell anybody about. */
type WebsiteChangeOutcome = { run: RunHistory; notify: boolean };

/** A run whose outcome is told the way website runs always have been. */
async function told(run: Promise<RunHistory>): Promise<WebsiteChangeOutcome> {
  return { run: await run, notify: true };
}

/**
 * Reads the model's decision for a worker that waits for something, and moves
 * the baseline past the change either way.
 *
 * **Past it whichever way it was judged.** The next comparison is against the
 * baseline, so a change judged not to be the one waited for has to become the
 * baseline too — or it would be found again on every run, cost a request each
 * time, and pile up beside the change that does matter.
 *
 * **An answer that cannot be read moves nothing.** The change stays where it
 * was and the next run asks about it again; the call was made and paid for, and
 * is already recorded as such.
 */
async function decideTargetChange(
  routineId: string,
  runId: string,
  inspection: WebsiteInspection,
  baseline: NonNullable<WebsiteInspection["baseline"]>,
  text: string,
  failWithoutAdvancing: (message: string) => Promise<WebsiteChangeOutcome>,
): Promise<WebsiteChangeOutcome> {
  let decision;
  try {
    decision = parseWebsiteTargetDecision(text);
  } catch (error) {
    console.error(
      "[worker] website target decision could not be used —",
      isInvalidWebsiteTargetDecision(error) ? error.detail : "unknown",
      "—",
      routineId,
    );
    return failWithoutAdvancing(CHANGE_PROCESSING_FAILED);
  }

  const run = await advanceWebsiteBaseline(
    routineId,
    runId,
    inspection,
    baseline,
    decision.notify ? decision.summary : WEBSITE_NOT_TARGET_OUTPUT,
  );

  return { run, notify: decision.notify };
}

async function advanceWebsiteBaseline(
  routineId: string,
  runId: string,
  inspection: WebsiteInspection,
  baseline: NonNullable<WebsiteInspection["baseline"]>,
  output: string,
): Promise<RunHistory> {
  const finalizedAt = new Date();

  try {
    return await prisma.$transaction(async (tx) => {
      const advanced = await advanceWebsiteSnapshotIfCurrent(
        inspection.websiteSourceId,
        baseline,
        inspection.current,
        finalizedAt,
        tx,
      );

      if (!advanced) {
        throw new WebsiteStateConflictError(inspection.websiteSourceId);
      }

      return await recordSuccess(runId, output, tx);
    });
  } catch (error) {
    console.error(
      "[worker] website change could not be committed",
      routineId,
      isWebsiteStateConflict(error) ? "state-conflict" : "unknown",
      error,
    );

    return recordFailure(runId, finalizationFailureMessage(error));
  }
}


/** What one look at a page produced, and what it was compared against. */
type WebsiteInspection = {
  websiteSourceId: string;
  /** What was stored before this run, or null if nothing was. */
  baseline: Awaited<ReturnType<typeof getWebsiteSnapshot>>;
  current: ReturnType<typeof normalizeWebsiteContent>;
  change: WebsiteChangeState;
};

/**
 * Reads the page and says how it compares with the baseline held for it.
 *
 * **Read-only, all the way through**, and outside any transaction: this is the
 * part that talks to the network, and it does so with nothing held open behind
 * it. What it produces is everything the write below needs, including the
 * baseline it decided against — which is what lets that write insist the
 * baseline has not moved since.
 */
async function inspectWebsite(
  websiteSourceId: string,
  url: string,
): Promise<WebsiteInspection> {
  // Every address check, redirect check, size limit and timeout lives in here.
  //
  // **The throttle is handed in rather than reached for.** `lib/watcher` knows
  // no database, and keeping it that way is what lets every one of its rules be
  // tested without one; where the spacing between fetches is remembered is this
  // layer's business, not the fetch's.
  const page = await fetchWatchedPage(url, {
    throttle: acquireWebsiteDomainThrottle,
  });
  // Bytes and the header that says what they mean — the fetch decodes neither.
  const decoded = decodeWebsiteContent(page.body, page.contentTypeHeader);
  const current = normalizeWebsiteContent(decoded.content, decoded.mediaType);
  const baseline = await getWebsiteSnapshot(websiteSourceId);

  return {
    websiteSourceId,
    baseline,
    current,
    change: detectWebsiteChange(baseline, current),
  };
}

/**
 * Writes down what the page turned out to be, and what was found, together.
 *
 * **One transaction, two writes, no network.** The baseline and the run have to
 * agree: a baseline that moved without a run saying so leaves a change nobody
 * was told about, and a run recorded as finished against a baseline that did
 * not move says work happened that did not. Both go in, or neither does.
 *
 * **What the write insists on is that nothing moved underneath it.** The
 * comparison was made against a baseline read seconds earlier, and another run
 * may have advanced it since. Every write here is conditional on that baseline
 * still being the current one — a create that the unique constraint decides, or
 * an update that matches on the content and digest that were compared. Losing
 * that race is not a failure of the page; it means this run's conclusion is
 * about a state that has been superseded, so nothing of it is kept.
 *
 * **`lastCheckedAt` moves and nothing else does.** It means "this page was
 * fetched, decoded, normalized and compared, successfully, at this time" — a
 * fact about the looking, not about the page. The content, the digest and
 * `lastChangedAt` describe what the page *is*, and moving those is the step
 * after the change has actually been dealt with.
 *
 * **Only `initial` and `unchanged` come here.** A change goes the long way
 * round — through a model — because moving the baseline past one is only safe
 * once somebody has been told what it was.
 */
async function finalizeWebsiteRun(
  routineId: string,
  runId: string,
  inspection: WebsiteInspection,
): Promise<RunHistory> {
  const { websiteSourceId, baseline, current, change } = inspection;

  if (change.state === "initial") {
    const finalizedAt = new Date();

    return runFinalization(routineId, runId, async (tx) => {
      // A create rather than an upsert: two runs can both find no baseline,
      // and the second must be told rather than allowed to write over the
      // first.
      await createWebsiteSnapshotBaseline(
        websiteSourceId,
        {
          normalizedContent: current.normalizedContent,
          contentHash: current.contentHash,
          at: finalizedAt,
        },
        tx,
      );

      return recordSuccess(runId, BASELINE_NOT_ESTABLISHED, tx);
    });
  }

  return finalizeChecked(routineId, runId, websiteSourceId, baseline, {
    status: "completed",
    output: CONTENT_UNCHANGED,
  });
}

/** What a run is to record once the page has been looked at successfully. */
type CheckedOutcome =
  | { status: "completed"; output: string }
  | { status: "failed"; message: string };

/**
 * Records that the page was looked at, and what came of it, together.
 *
 * **The shared shape of every outcome that is not a change being dealt with.**
 * The page was fetched, decoded, normalized and compared — that is what
 * `lastCheckedAt` records, and it is true whether the comparison found nothing
 * or found something this run could not process.
 *
 * **The content, the digest and `lastChangedAt` are untouched.** They describe
 * what the page *is* and whether that has been dealt with; only
 * `advanceWebsiteSnapshotIfCurrent` moves them.
 *
 * A baseline that has moved underneath this run makes the whole finalization
 * void: its conclusion is about a state that no longer exists.
 */
async function finalizeChecked(
  routineId: string,
  runId: string,
  websiteSourceId: string,
  baseline: WebsiteInspection["baseline"],
  outcome: CheckedOutcome,
  /** Given by the initial condition check only: see `runFinalization`. */
  leaseToken?: string,
): Promise<RunHistory> {
  // One instant for the whole finalization, so the time the page was checked
  // and the time the run ended describe the same moment.
  const finalizedAt = new Date();

  return runFinalization(routineId, runId, async (tx) => {
    // A baseline is always present by the time anything is checked —
    // `detectWebsiteChange` only answers `initial` when there is none. Treating
    // its absence as a conflict is the reading that writes nothing.
    if (baseline === null) {
      throw new WebsiteStateConflictError(websiteSourceId);
    }

    const held = await markWebsiteSnapshotCheckedIfCurrent(
      websiteSourceId,
      baseline,
      finalizedAt,
      tx,
    );

    if (!held) {
      // Throwing is how the snapshot write and the run write are abandoned
      // together — returning would leave the run recorded against a baseline
      // that had already moved.
      throw new WebsiteStateConflictError(websiteSourceId);
    }

    return outcome.status === "completed"
      ? recordSuccess(runId, outcome.output, tx)
      : recordFailure(runId, outcome.message, tx);
  }, leaseToken);
}

/**
 * Runs a finalization in one transaction, and records the attempt if it did not
 * commit.
 *
 * **The second write is not part of the first, and must not be described as
 * though it were.** Whatever the transaction did has been undone; this run
 * still has to appear in the history as an attempt that happened and did not
 * finish. It is best-effort — if it fails in turn, that leaves as a persistence
 * error like any other, and nothing retries.
 */
async function runFinalization(
  routineId: string,
  runId: string,
  finalize: (tx: DbClient) => Promise<RunHistory>,
  /**
   * When given, the lease is confirmed **first, inside the transaction**, with
   * the worker's row locked until it ends (`confirmExecutionLease`) — so a run
   * whose lease lapsed or was taken over writes nothing of its result. Only the
   * initial condition check passes it; every other finalization is unchanged.
   */
  leaseToken?: string,
): Promise<RunHistory> {
  try {
    return await prisma.$transaction(async (tx) => {
      if (leaseToken !== undefined && !(await confirmExecutionLease(tx, routineId, leaseToken))) {
        throw new ExecutionLeaseLostError(routineId);
      }

      return finalize(tx);
    });
  } catch (error) {
    console.error(
      "[worker] website finalization did not commit",
      routineId,
      isExecutionLeaseLost(error)
        ? "lease-lost"
        : isWebsiteStateConflict(error)
          ? "state-conflict"
          : "unknown",
      error,
    );

    return recordFailure(runId, finalizationFailureMessage(error));
  }
}

/** What a run records when its outcome could not be committed. */
function finalizationFailureMessage(error: unknown): string {
  if (isExecutionLeaseLost(error)) {
    return EXECUTION_LEASE_LOST_MESSAGE;
  }

  return isWebsiteStateConflict(error)
    ? STATE_CHANGED_DURING_RUN
    : "Execution failed.";
}

/**
 * Records a call that did not produce a usable answer.
 *
 * **An answer cut off at its output limit is a call that succeeded**: it
 * completed and was billed, so it is recorded as made, with what it used — the
 * same judgement Drafts and Creator analyses make about an unusable answer.
 * Everything else is a provider failure and recorded as one, exactly as before.
 */
async function recordUnusableOrFailedCall(
  context: Parameters<typeof recordAIFailure>[0],
  error: unknown,
): Promise<void> {
  if (error instanceof TruncatedAIResponseError) {
    await recordAIExecution(context, error.call);
    return;
  }

  await recordAIFailure(context, error);
}

/**
 * Takes one unit of AI processing for a call this run is about to send.
 *
 * **The stand-in costs nothing**, so it takes nothing — it sends no request,
 * exactly as its calls are never recorded as calls. Null says so: nothing was
 * reserved, and there is no period to link a call to.
 *
 * **A database that will not answer stops the call.** Not knowing whether
 * there is allowance is not knowing there is some; what the run stores is a
 * fixed sentence, because the driver's own message names tables and is not
 * written for the person reading the run.
 */
async function reserveAiProcessingFor(
  routineId: string,
  userId: string,
): Promise<AiAllowanceReservation | null> {
  if (provider.mode !== "real") {
    return null;
  }

  let reservation: AiAllowanceReservation;
  try {
    reservation = await reserveAiProcessing(userId);
  } catch (error) {
    console.error("[worker] AI processing allowance could not be read", routineId, error);
    throw new Error("Execution failed.");
  }

  if (!reservation.granted) {
    console.warn(
      `[worker] AI processing allowance refused — reason=${reservation.refusal}`,
      routineId,
    );
  }

  return reservation;
}

/** The provider's own wording, which is what a failed run has always stored. */
function providerFailureMessage(cause: unknown): string {
  return cause instanceof Error ? cause.message : "Execution failed.";
}

/** The kind of a watcher failure, for the log. `unknown` for anything else. */
function watcherFailureKind(error: unknown): string {
  return isWatcherError(error) ? error.kind : "unknown";
}

/**
 * What a failed website run records.
 *
 * **Only a watcher failure's own wording is stored.** Those sentences are
 * written to be read by the person whose worker it is and carry none of what
 * must not travel — no resolved address, no response body, no page text. Any
 * other failure is something unexpected, and an unexpected error's message is
 * not written for anybody; it goes to the log and the row gets a fixed
 * sentence instead.
 */
function watcherFailureMessage(error: unknown): string {
  return isWatcherError(error) ? error.message : "Execution failed.";
}

/**
 * Writes down that the run worked.
 *
 * A refusal from the database here says nothing about the run, which is why it
 * leaves rather than turning into one. **Nothing writes a `failed` row after
 * this point** — doing so would replace what happened with what could not be
 * saved, and lose the answer on the way.
 */
async function recordSuccess(
  runId: string,
  output: string,
  client: DbClient = prisma,
  conditionState: ConditionState | null = null,
): Promise<RunHistory> {
  try {
    const finished = await client.runHistory.update({
      where: { id: runId },
      data: {
        status: "completed",
        finishedAt: new Date(),
        output,
        errorMessage: null,
        // Only an initial condition check has a decision to record; every other
        // completed run leaves the column null.
        ...(conditionState === null ? {} : { conditionState }),
      },
    });

    return toRun(finished);
  } catch (error) {
    console.error(
      "[worker] could not record a completed run — the run itself succeeded",
      runId,
      error,
    );

    throw new RunPersistenceError("completed", runId, { cause: error });
  }
}

/**
 * Writes down that the run failed, and why.
 *
 * **The reason goes in its own column and `output` stays empty.** The caller
 * decides what the sentence is, because what may safely be stored differs by
 * where the failure came from — a provider's message travels as it is, and an
 * unexpected error's does not.
 *
 * When even this cannot be written, the failure leaves as a persistence error
 * rather than as a `failed` run: there is no row saying so, and returning one
 * would be describing a record that does not exist. **Both halves are in the
 * log** — the execution failure was written above before this was attempted.
 */
async function recordFailure(
  runId: string,
  errorMessage: string,
  client: DbClient = prisma,
): Promise<RunHistory> {
  try {
    const failed = await client.runHistory.update({
      where: { id: runId },
      data: {
        status: "failed",
        finishedAt: new Date(),
        output: "",
        errorMessage,
      },
    });

    return toRun(failed);
  } catch (error) {
    console.error(
      "[worker] could not record a failed run — the failure above is unrecorded",
      runId,
      error,
    );

    throw new RunPersistenceError("failed", runId, { cause: error });
  }
}
