import { calculateNextRunAt, type ScheduleInput } from "@/lib/schedule";

/**
 * The initial condition check: what state a watched page's condition is in,
 * and which way a run goes because of it.
 *
 * **Only for website workers hired after the check existed.** A row whose
 * `conditionCheckState` is null is a worker as website workers always were —
 * its first run records a baseline and every later run judges a change — and
 * nothing here moves it onto the new behaviour: not editing it, not pausing and
 * resuming it, not its age.
 *
 * **Pure.** Values in, decisions out; the database writes that follow from these
 * answers live with the run (`lib/runs.ts`) and the forms (`app/dashboard/...`).
 */

/** The states a source can be in. Null — not listed — is the old behaviour. */
export const conditionCheckStates = ["pending", "unknown", "resolved"] as const;
export type ConditionCheckState = (typeof conditionCheckStates)[number];

/**
 * What one initial judgement decided.
 *
 * - `match` / `no_match`: the page as it is now settles the condition.
 * - `unknown`: the condition could be settled from the page as it is, but what
 *   is needed is missing, ambiguous or cut off. Asked again under the six-hour
 *   rule.
 * - `comparison_required`: the condition is about a change from an earlier
 *   version of the page ("the price drops", "a new article is added"), so no
 *   single version can settle it. The page is recorded as the baseline and the
 *   worker goes on to ordinary change monitoring, which compares versions.
 */
export const conditionStates = ["match", "no_match", "unknown", "comparison_required"] as const;
export type ConditionState = (typeof conditionStates)[number];

/**
 * A run's stored decision as it is shown: one of the four, or a value this
 * version did not write. Never silently read as "no decision".
 */
export type RunConditionState = ConditionState | "invalid";

/**
 * The shortest time between two judgements of an undecided page.
 *
 * **A floor, not a promise.** A page that could not be decided is judged again
 * only when its text has changed *and* at least this long has passed since the
 * last judgement; when that happens depends on the worker's own schedule.
 * Compared on the application clock, as the execution lease is.
 */
export const CONDITION_RECHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;

/**
 * How long an owed initial check may wait for the cron before it is shown as
 * late.
 *
 * **Two cron intervals.** The cron runs every five minutes, so a check owed just
 * after a tick waits up to one interval for the next; the tick then hands due
 * workers off one at a time and stops starting new ones after
 * `MAX_TICK_EXECUTION_MS` (240 s). The last worker a tick starts is therefore
 * claimed at most 300 s + 240 s = 540 s after the check became owed. Ten
 * minutes covers that and nothing more.
 */
export const INITIAL_CHECK_GRACE_MS = 10 * 60 * 1000;

/** A stored check, read as a whole. */
export type StoredConditionCheck =
  /** Null state: a worker on the old behaviour. */
  | { kind: "legacy" }
  /** A state this version wrote, with what it must carry. */
  | {
      kind: "tracked";
      state: ConditionCheckState;
      hash: string | null;
      at: Date | null;
    }
  /** A non-null value that is not one, or a state that contradicts itself. */
  | { kind: "invalid"; reason: string };

/**
 * Reads the three columns together.
 *
 * **Null and nonsense are different answers.** Null is the old behaviour and
 * stays so. Anything else that is not a state this version writes — an unknown
 * word, or a known state missing what it must carry — is `invalid`: it is not
 * moved onto the old behaviour, and it is not trusted as a judgement either.
 *
 * - `pending` carries neither a hash nor a time: it has not been judged.
 * - `unknown` and `resolved` carry both: the text that was judged, and when.
 */
export function readStoredConditionCheck(input: {
  state: unknown;
  hash: unknown;
  at: unknown;
}): StoredConditionCheck {
  if (input.state === null || input.state === undefined) {
    return { kind: "legacy" };
  }

  if (
    typeof input.state !== "string" ||
    !(conditionCheckStates as readonly string[]).includes(input.state)
  ) {
    return { kind: "invalid", reason: "unknown-state" };
  }

  const state = input.state as ConditionCheckState;
  const hash = typeof input.hash === "string" && input.hash !== "" ? input.hash : null;
  const at = input.at instanceof Date && !Number.isNaN(input.at.getTime()) ? input.at : null;
  const hashPresent = input.hash !== null && input.hash !== undefined;
  const atPresent = input.at !== null && input.at !== undefined;

  if (state === "pending") {
    return hashPresent || atPresent
      ? { kind: "invalid", reason: "pending-with-judgement" }
      : { kind: "tracked", state, hash: null, at: null };
  }

  if (hash === null) {
    return { kind: "invalid", reason: `${state}-without-hash` };
  }

  if (at === null) {
    return { kind: "invalid", reason: `${state}-without-time` };
  }

  return { kind: "tracked", state, hash, at };
}

/** A stored state, or null for anything that is not one (display only). */
export function readConditionCheckState(value: unknown): ConditionCheckState | null {
  return typeof value === "string" &&
    (conditionCheckStates as readonly string[]).includes(value)
    ? (value as ConditionCheckState)
    : null;
}

/** A stored per-run decision: null when none was written, `invalid` for a value that is not one. */
export function readConditionState(value: unknown): RunConditionState | null {
  if (value === null || value === undefined) {
    return null;
  }

  return typeof value === "string" && (conditionStates as readonly string[]).includes(value)
    ? (value as ConditionState)
    : "invalid";
}

/** Whether a newly hired worker starts out owed an initial check. */
export function startsWithConditionCheck(input: {
  kind: string;
  targetCondition: string | null;
}): boolean {
  return input.kind === "website" && input.targetCondition !== null;
}

/** Which way a website run goes. */
export type ConditionCheckPlan =
  /** As website workers always ran: baseline first, then changes. */
  | { kind: "legacy" }
  /** Judge the page as it is now. */
  | { kind: "judge" }
  /** Undecided before, and the text is the text that was judged. */
  | { kind: "skip-same-text" }
  /** Undecided before, the text differs, but the last judgement is too recent. */
  | { kind: "skip-too-soon" }
  /** The stored state cannot be read: stop, ask nothing, write nothing. */
  | { kind: "invalid"; reason: string };

/**
 * Decides the path for one run, from the source's state and the page just read.
 *
 * - An unreadable state: stop. **Checked first**, whatever the condition says —
 *   a value this version did not write is neither the old behaviour nor a
 *   judgement.
 * - Null state, or no condition: the old behaviour.
 * - `pending`: judge.
 * - `resolved`: the old behaviour from here on.
 * - `unknown`: judge again only when **both** the text differs from the text
 *   that was judged **and** `CONDITION_RECHECK_INTERVAL_MS` has passed since.
 *   The same text is never judged twice, however long ago it was.
 *
 * Scheduled and manual runs both come through here, so a manual run cannot
 * force a judgement either.
 */
export function planConditionCheck(input: {
  stored: StoredConditionCheck;
  targetCondition: string | null;
  currentHash: string;
  now: Date;
}): ConditionCheckPlan {
  const { stored, targetCondition, currentHash, now } = input;

  if (stored.kind === "invalid") {
    return { kind: "invalid", reason: stored.reason };
  }

  if (stored.kind === "legacy" || targetCondition === null) {
    return { kind: "legacy" };
  }

  if (stored.state === "pending") {
    return { kind: "judge" };
  }

  if (stored.state === "resolved") {
    return { kind: "legacy" };
  }

  if (stored.hash === currentHash) {
    return { kind: "skip-same-text" };
  }

  return now.getTime() - stored.at!.getTime() >= CONDITION_RECHECK_INTERVAL_MS
    ? { kind: "judge" }
    : { kind: "skip-too-soon" };
}

/**
 * The source's state after a judgement was written.
 *
 * **`resolved` means the initial check is finished and the worker is on ordinary
 * change monitoring** — not that the condition was met. `match`, `no_match` and
 * `comparison_required` all end there; only `unknown` stays to be asked again.
 */
export function stateAfterJudgement(decision: ConditionState): ConditionCheckState {
  return decision === "unknown" ? "unknown" : "resolved";
}

/**
 * Whether an edit makes the existing judgement about something else.
 *
 * **The page or the condition, and nothing else.** A name, a schedule or the
 * instructions say nothing about whether the page meets the condition, so they
 * leave the judgement alone. A worker on the old behaviour is never moved.
 * Template answers (a stay date, a room, a price, a product, a variant) are part
 * of the compiled condition text, so changing any of them changes the condition.
 *
 * `tracked` is whether the stored state is non-null — including a value that
 * cannot be read, which an edit to the page or condition puts back to `pending`
 * rather than leaving unreadable.
 */
export function editInvalidatesCheck(input: {
  tracked: boolean;
  urlChanged: boolean;
  previousCondition: string | null;
  nextCondition: string | null;
}): boolean {
  if (!input.tracked) {
    return false;
  }

  return input.urlChanged || input.previousCondition !== input.nextCondition;
}

/** How far ahead an ordinary slot may be and still count as "the next cron". */
const NEAR_SLOT_MS = INITIAL_CHECK_GRACE_MS;

/** The furthest back an earlier slot is looked for: two months, the longest a monthly slot can lie ahead. */
const SEARCH_HOURS = 63 * 24;

/**
 * Where to put a worker's slot so that the next cron tick runs an owed check
 * **without moving the worker's ordinary schedule**.
 *
 * `ordinary` is the slot the worker would have without the check. Returns an
 * instant `P` no later than `now` such that `calculateNextRunAt(schedule, P)` is
 * exactly `ordinary`: the next tick finds `P` due, and its claim
 * (`advanceSchedule`) moves the worker on to `ordinary`, as if nothing had
 * happened. **Each candidate is checked against `calculateNextRunAt` itself**,
 * so a returned slot is correct by construction rather than by a copy of the
 * calendar rules.
 *
 * Null means "write the ordinary slot": a manual worker (no slot), a slot that
 * is already due or due within `NEAR_SLOT_MS` (the next cron runs it anyway),
 * or a schedule with no earlier slot leading to it — then the check runs at the
 * ordinary slot rather than moving anything.
 */
export function immediateCheckSlot(input: {
  schedule: ScheduleInput;
  ordinary: Date | null;
  now: Date;
}): Date | null {
  const { schedule, ordinary, now } = input;

  if (ordinary === null || schedule.frequency === "manual") {
    return null;
  }

  if (ordinary.getTime() <= now.getTime() + NEAR_SLOT_MS) {
    return null;
  }

  const leadsToOrdinary = (candidate: Date) =>
    candidate.getTime() <= now.getTime() &&
    calculateNextRunAt(schedule, candidate)?.getTime() === ordinary.getTime();

  if (leadsToOrdinary(now)) {
    return now;
  }

  for (let hours = 1; hours <= SEARCH_HOURS; hours += 1) {
    const candidate = new Date(ordinary.getTime() - hours * 60 * 60 * 1000);
    if (leadsToOrdinary(candidate)) {
      return candidate;
    }
  }

  return null;
}

/** What the worker page says about an owed or finished initial check. */
export type InitialCheckView =
  | "waiting"
  | "awaiting-activation"
  | "awaiting-manual"
  | "checking"
  | "delayed"
  | "retrying"
  | "undecided"
  | "resolved"
  /** Finished because the condition needs a comparison: the page was recorded. */
  | "comparison-recorded"
  | "invalid";

/**
 * When an owed check started waiting: the latest of the slot, the last edit
 * of the worker (switching it on) and the last edit of its page (an edit that
 * reset the check).
 */
function waitingSince(input: {
  nextRunAt: Date | null;
  routineUpdatedAt: Date;
  sourceUpdatedAt: Date;
}): Date {
  const times = [input.routineUpdatedAt.getTime(), input.sourceUpdatedAt.getTime()];
  if (input.nextRunAt !== null) {
    times.push(input.nextRunAt.getTime());
  }
  return new Date(Math.max(...times));
}

/**
 * Whether an owed check's passed slot is the ordinary wait for the next tick,
 * not a delay. **Only an owed initial check gets this**; every other worker's
 * passed slot is overdue exactly as before.
 */
export function isInitialCheckWaitWithinGrace(input: {
  status: string;
  nextRunAt: Date | null;
  routineUpdatedAt: Date;
  sourceUpdatedAt: Date;
  now: Date;
}): boolean {
  if (input.status !== "active" || input.nextRunAt === null || input.nextRunAt >= input.now) {
    return false;
  }

  return input.now.getTime() - waitingSince(input).getTime() < INITIAL_CHECK_GRACE_MS;
}

/**
 * What the worker page says about the check, from the structured columns and
 * the run summary — never from what a run wrote in its output.
 *
 * Order matters: a run in progress is "checking"; a passed slot beyond the grace
 * is "delayed" (shown beside the ordinary overdue notice); a last run that failed
 * after the check became owed is "retrying" (beside the ordinary failure);
 * otherwise the check is waiting.
 */
export function initialCheckView(input: {
  stored: StoredConditionCheck;
  targetCondition: string | null;
  status: string;
  frequency: string;
  nextRunAt: Date | null;
  routineUpdatedAt: Date;
  sourceUpdatedAt: Date;
  lastResult: string | null;
  lastRunAt: Date | null;
  /**
   * The most recent decision a run recorded for this worker. Only read once the
   * check is finished, to tell "recorded for comparison" from "decided".
   */
  lastDecision?: RunConditionState | null;
  now: Date;
}): InitialCheckView | null {
  const { stored } = input;

  if (stored.kind === "invalid") {
    return "invalid";
  }

  if (stored.kind === "legacy" || input.targetCondition === null) {
    return null;
  }

  if (stored.state === "resolved") {
    return input.lastDecision === "comparison_required" ? "comparison-recorded" : "resolved";
  }

  if (stored.state === "unknown") {
    return "undecided";
  }

  if (input.lastResult === "running") {
    return "checking";
  }

  if (input.status !== "active") {
    return "awaiting-activation";
  }

  if (input.frequency === "manual") {
    return "awaiting-manual";
  }

  if (
    input.nextRunAt !== null &&
    input.nextRunAt < input.now &&
    !isInitialCheckWaitWithinGrace(input)
  ) {
    return "delayed";
  }

  if (
    input.lastResult === "failed" &&
    input.lastRunAt !== null &&
    input.lastRunAt >= input.sourceUpdatedAt
  ) {
    return "retrying";
  }

  return "waiting";
}
