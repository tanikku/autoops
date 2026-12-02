import type { RunConditionState } from "@/lib/condition-check";

/**
 * What a server action reports back to the UI.
 *
 * Actions return this instead of redirecting so the client can raise a toast
 * first and navigate afterwards — success no longer travels in the URL.
 */
export type ActionResult =
  | { status: "success"; message: string }
  | { status: "error"; message: string };

/**
 * What a worker does when it runs.
 *
 * `prompt` sends the prompt it holds to the model, which is every worker that
 * existed before watchers did. `website` reads a page first and only involves
 * the model when the page has changed. `discovery` asks a source outside
 * Koqentra what exists, sets aside everything it has already chosen, and
 * involves the model only to pick a few out of what is left.
 *
 * **A closed set narrowed from a plain string column**, the same shape as
 * `status` and `frequency`, so adding a kind is a line here rather than a
 * migration.
 *
 * **Every value in this list has an execution branch behind it, and that is
 * what the list promises.** `isRoutineKind` is what stands between a stored
 * string and code that assumes it can be run, so a kind arrives here in the
 * same change as the branch that runs it — never before. `discovery` waited
 * one phase for exactly that reason: its provider, its selection and its
 * history existed while this list still had two entries, and none of it was
 * reachable until the branch did.
 */
export const routineKinds = ["prompt", "website", "discovery"] as const;

export type RoutineKind = (typeof routineKinds)[number];

export const routineStatuses = ["active", "paused", "draft"] as const;

export type RoutineStatus = (typeof routineStatuses)[number];

export const routineFrequencies = [
  "manual",
  "daily",
  "weekly",
  "monthly",
  "every-3-hours",
  "every-6-hours",
] as const;

export type RoutineFrequency = (typeof routineFrequencies)[number];

export type Routine = {
  id: string;
  userId: string;
  name: string;
  description: string;
  prompt: string;
  /** What the worker does when it runs. See `RoutineKind`. */
  kind: RoutineKind;
  /**
   * What a website worker is waiting for. Null tells every change, as a
   * website worker always has; set, only a change the model judges to be this
   * is told. Always null for other kinds.
   */
  targetCondition: string | null;
  /** The watch template this worker was created from, or null. Read only. */
  templateId?: string | null;
  status: RoutineStatus;
  frequency: RoutineFrequency;
  /**
   * Time of day the worker runs, as minutes into the day in the owner's
   * timezone: 0 is midnight, 540 is 09:00. Null keeps whatever time the
   * pending slot already had.
   */
  runAtMinutes: number | null;
  /**
   * Day of the week a weekly worker runs, 0 (Sunday) to 6 (Saturday), in the
   * owner's timezone. Null keeps the weekday the pending slot already falls on.
   */
  runAtWeekday: number | null;
  /**
   * Day of the month a monthly worker runs, 1 to 31, in the owner's timezone.
   * A day past the end of a month runs on that month's last day. Null keeps
   * the day the pending slot already falls on.
   */
  runAtDay: number | null;
  nextRunAt: Date | null;
  /**
   * Whether finishing a run of this worker emails its owner.
   *
   * **A switch, not a destination.** There is no address anywhere on a worker:
   * who is written to is whoever owns it, read at the moment there is something
   * to say. Off unless somebody turned it on.
   */
  emailNotificationsEnabled: boolean;
  createdAt: Date;
  updatedAt: Date;
};

/**
 * The fields of a worker that may be written after it exists.
 *
 * **`kind` is deliberately absent.** What a worker *is* is decided when it is
 * hired and never afterwards: a prompt worker turned into a website worker
 * would have no page to watch, and a website worker turned into a prompt one
 * would leave its source and baseline behind, pointing at nothing. Leaving the
 * field out of this type is what makes that structural — `updateRoutine` takes
 * a `Partial` of it, so there is no shape it can be handed that carries a kind.
 */
export type RoutineInput = {
  name: string;
  description: string;
  prompt: string;
  status: RoutineStatus;
  frequency: RoutineFrequency;
  runAtMinutes: number | null;
  runAtWeekday: number | null;
  runAtDay: number | null;
  nextRunAt: Date | null;
  /**
   * **Editable, unlike `kind`.** Turning notifications on or off changes
   * nothing else about the worker — no other row, no schedule, no baseline —
   * so it belongs to the fields a save may carry.
   */
  emailNotificationsEnabled: boolean;
  /** See `Routine.targetCondition`. Null for anything but a website worker. */
  targetCondition: string | null;
};

/**
 * The same fields, plus the one that is only ever set once.
 *
 * Creation is the only moment a kind is chosen, so it is the only input type
 * that carries one.
 */
export type CreateRoutineInput = RoutineInput & {
  kind: RoutineKind;
  /**
   * The watch template the worker was compiled from, set only by the server
   * from its allowlist. Absent for every other way of hiring a worker. Not on
   * `RoutineInput`, so no edit can write it.
   */
  templateId?: string | null;
};

export const weekdays = [
  { value: 0, label: "Sunday" },
  { value: 1, label: "Monday" },
  { value: 2, label: "Tuesday" },
  { value: 3, label: "Wednesday" },
  { value: 4, label: "Thursday" },
  { value: 5, label: "Friday" },
  { value: 6, label: "Saturday" },
] as const;

/** 1 to 31, for a month-day select. */
export const monthDays = Array.from({ length: 31 }, (_, index) => index + 1);

/** `1` → `1st`, `22` → `22nd`. Teens are all `th`, which the modulo below allows for. */
export function ordinal(day: number): string {
  const lastTwo = day % 100;
  if (lastTwo >= 11 && lastTwo <= 13) {
    return `${day}th`;
  }

  switch (day % 10) {
    case 1:
      return `${day}st`;
    case 2:
      return `${day}nd`;
    case 3:
      return `${day}rd`;
    default:
      return `${day}th`;
  }
}

export function isRoutineKind(value: string): value is RoutineKind {
  return (routineKinds as readonly string[]).includes(value);
}

export function isRoutineStatus(value: string): value is RoutineStatus {
  return (routineStatuses as readonly string[]).includes(value);
}

export function isRoutineFrequency(value: string): value is RoutineFrequency {
  return (routineFrequencies as readonly string[]).includes(value);
}

/** The cadences that repeat within a day, counted from the worker's time. */
export const intervalFrequencies = ["every-3-hours", "every-6-hours"] as const;

export function isIntervalFrequency(frequency: RoutineFrequency): boolean {
  return (intervalFrequencies as readonly string[]).includes(frequency);
}

export const runStatuses = ["running", "completed", "failed"] as const;

export type RunStatus = (typeof runStatuses)[number];

export type RunHistory = {
  id: string;
  routineId: string;
  userId: string;
  status: RunStatus;
  startedAt: Date;
  finishedAt: Date | null;
  /** What the model produced. Empty on a run that failed or is still going. */
  output: string;
  /**
   * Why a run failed, or null when it did not.
   *
   * Kept apart from `output` so neither has to be read through `status` to
   * know what it is. It is a diagnostic — a provider's wording, or a driver's
   * — which is why it belongs on one execution's page rather than in a list.
   */
  errorMessage: string | null;
  /**
   * What an initial condition check decided, or null for any other run. The
   * reason is `output`; screens read the decision from here, never from the
   * prose. `invalid` is a stored value this version did not write.
   */
  conditionState: RunConditionState | null;
};

/** A run joined with the name of the routine it belongs to. */
export type RunHistoryEntry = RunHistory & { routineName: string };

/**
 * One line of the activity list, and only what that line shows.
 *
 * **Narrower than `RunHistory` on purpose.** The dashboard reads the newest
 * handful of runs on every visit, and a row it never renders is a row it paid
 * to fetch, serialise and send. What the list draws is the worker's name, when
 * the run started, how it ended and the first words of what it produced —
 * `errorMessage` is deliberately absent, because the activity list has never
 * shown it and the execution's own page is where a diagnostic belongs.
 */
export type RecentRun = {
  id: string;
  status: RunStatus;
  startedAt: Date;
  /** Shown inline, truncated by the layout rather than by the query. */
  output: string;
  routineName: string;
  /**
   * What the worker is, or null when this version cannot read the stored value.
   *
   * **Carried for the output's sake rather than the row's.** Two of the
   * sentences `output` can hold are AutoOps' own and are shown in the account's
   * language; the rest is what a model wrote and is left alone. Telling them
   * apart needs to know that a website worker produced it.
   */
  routineKind: RoutineKind | null;
};

/**
 * One line of a worker's own run history.
 *
 * **Narrower than `RecentRun`, and for a different reason.** The activity list
 * is account-wide, so each of its lines has to say which worker it belongs to
 * and what came of it; this list is already on that worker's page, and its job
 * is to get somebody to the execution rather than to summarise it. What a run
 * produced and why one failed live on the run's own page — putting either here
 * would be a second, worse copy of it.
 */
export type WorkerRun = {
  id: string;
  status: RunStatus;
  startedAt: Date;
};

/**
 * What a worker's whole history adds up to, without the history.
 *
 * **Counted by the database over every run, not by the application over the
 * ones it happened to load.** The numbers mean the same thing they always did
 * — every run this worker has ever had — which is exactly why they cannot come
 * from a bounded list. A page that showed twenty rows and counted twenty runs
 * would be reporting the size of its own query.
 *
 * `lastResult` and `lastRunAt` are null together, and only for a worker that
 * has never run.
 */
export type RunSummary = {
  totalRuns: number;
  totalFailures: number;
  lastResult: RunStatus | null;
  lastRunAt: Date | null;
};

/** A worker with no runs at all. */
export const NO_RUNS: RunSummary = {
  totalRuns: 0,
  totalFailures: 0,
  lastResult: null,
  lastRunAt: null,
};

/**
 * A single run joined with the routine fields the detail view shows.
 *
 * **`routineKind` is null when the stored kind is not one this version knows**,
 * and null is not `prompt`. What a run is shown as decides which of two
 * different things its prompt column means, so a guess here would be a page
 * describing a request that was never made.
 *
 * It is read from the worker as it stands now rather than from the run, which
 * stores no kind of its own. That holds because a kind is fixed when a worker
 * is created and nothing can change it afterwards — see `RoutineInput`.
 */
export type RunHistoryDetail = RunHistoryEntry & {
  routinePrompt: string;
  routineKind: RoutineKind | null;
  /**
   * The page the worker watches, for the kinds that watch one.
   *
   * **Read from the worker as it stands now**, like the kind above and for the
   * same reason: a run stores no address of its own. An address that has since
   * been edited therefore shows the page the worker watches today, which is
   * the page somebody following this link wants — the run is why they are
   * looking, not what they are going to open.
   *
   * Null for a worker with no watched page, and for one whose stored address
   * no longer passes the watcher's parser.
   */
  monitoredUrl: string | null;
};

export function isRunStatus(value: string): value is RunStatus {
  return (runStatuses as readonly string[]).includes(value);
}

/**
 * The page a `website` worker watches.
 *
 * Configuration only — what was last seen there is a `WebsiteSnapshot`, and the
 * two are apart so that reading the settings never carries a page with it.
 *
 * **No owner of its own.** Who this belongs to is who owns `routineId`, and
 * there is exactly one place that says so.
 */
export type WebsiteSource = {
  id: string;
  routineId: string;
  url: string;
  /**
   * Where the initial condition check stands, as stored: null for a worker on
   * the old behaviour. **Not narrowed here** — read it with
   * `readStoredConditionCheck`, which tells a value that is not a state from
   * null instead of folding the two together.
   */
  conditionCheckState: string | null;
  /** The text the last judgement read, by hash. */
  conditionCheckedHash: string | null;
  /** When the last judgement was written. */
  conditionCheckedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

/**
 * The baseline a change is measured against.
 *
 * **Its absence is a state.** There is no snapshot until a page has been read
 * successfully once, and that is what "nothing to compare against yet" looks
 * like — not an empty string, and not a row full of nulls.
 *
 * `normalizedContent` is text extracted from the page, never raw HTML, and
 * nothing sends it to a browser: it is read while a run is happening and
 * nowhere else.
 */
export type WebsiteSnapshot = {
  id: string;
  websiteSourceId: string;
  normalizedContent: string;
  contentHash: string;
  lastCheckedAt: Date;
  /**
   * When the page last differed from what was already here, or null if it never
   * has.
   *
   * **Establishing a baseline is not observing a change.** A first read has
   * nothing to differ from, so this stays null until the page actually changes
   * — which keeps "nothing has happened since we started watching" distinct
   * from "something happened at the moment we started".
   */
  lastChangedAt: Date | null;
  createdAt: Date;
};

/**
 * The Creator side of the domain, which is not the worker side.
 *
 * **Nothing here widens `RoutineKind`.** A worker is something Koqentra runs on
 * a schedule; this is material somebody handed over and the decisions made
 * about it, and the two only share an owner. Adding `"creator"` to
 * `routineKinds` would put a value into `isRoutineKind` that the executor has
 * no branch for — and that guard is what promises every kind it accepts can be
 * run.
 *
 * The shape is the one `RoutineKind`, `RoutineStatus` and `RunStatus` already
 * use: an `as const` list, a type read off it, and a guard that narrows a
 * string on the way in. The database columns are plain `String`, so these are
 * the only thing standing between a stored value and the code that reads it.
 */

/** How material arrived: pasted, or fetched from an address. */
export const creatorSourceKinds = ["text", "url"] as const;

export type CreatorSourceKind = (typeof creatorSourceKinds)[number];

export function isCreatorSourceKind(value: string): value is CreatorSourceKind {
  return (creatorSourceKinds as readonly string[]).includes(value);
}

/**
 * Where a piece could be published.
 *
 * **`longform` is a shape, not a site.** note, Substack and somebody's own blog
 * all want the same long piece written the same way, and naming one of them
 * here would make the value wrong for the other two — and wrong again in every
 * country where the popular one is a different site.
 */
export const creatorTargetChannels = ["x", "reddit", "longform"] as const;

export type CreatorTargetChannel = (typeof creatorTargetChannels)[number];

export function isCreatorTargetChannel(
  value: string,
): value is CreatorTargetChannel {
  return (creatorTargetChannels as readonly string[]).includes(value);
}

/**
 * What was decided about one piece of material for one channel.
 *
 * **Two values, and no third for a request that went wrong.** A call that never
 * reached a model produced no judgement, and recording one would put a verdict
 * nobody reached into the history that memory is derived from. How execution
 * went is not what this column is for — the same separation `RunStatus` keeps
 * from `ProviderErrorKind`.
 */
export const editorialVerdicts = ["recommend", "skip"] as const;

export type EditorialVerdict = (typeof editorialVerdicts)[number];

export function isEditorialVerdict(value: string): value is EditorialVerdict {
  return (editorialVerdicts as readonly string[]).includes(value);
}

/**
 * What the person did about a decision.
 *
 * `approve` agrees with the decision — and a `skip` is a decision, so approving
 * one is ordinary rather than a special case. `reject` disagrees with the
 * decision itself. `edit` keeps the recommendation but not the wording, and is
 * the only one of the three that carries text; which decisions may receive it
 * is an application rule rather than something this list can express.
 */
export const creatorFeedbackActions = ["approve", "edit", "reject"] as const;

export type CreatorFeedbackAction = (typeof creatorFeedbackActions)[number];

export function isCreatorFeedbackAction(
  value: string,
): value is CreatorFeedbackAction {
  return (creatorFeedbackActions as readonly string[]).includes(value);
}
