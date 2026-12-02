"use server";

import { revalidatePath } from "next/cache";
import { providerErrorKind } from "@/lib/ai/provider";
import {
  extractUrlCandidates,
  InvalidWorkerDraftResponseError,
  isInvalidWorkerDraftResponse,
  MAX_WORKER_DRAFT_REQUEST_CHARS,
  type WorkerDraft,
} from "@/lib/ai/worker-draft";
import { createWorkerDraftGenerator } from "@/lib/ai/worker-draft-factory";
import { createDiscoveryProvider } from "@/lib/discovery/factory";
import { startTrialOnFirstWorkerActivation } from "@/lib/entitlements/start-trial";
import { DISCOVERY_DEFAULT_MAX_RESULTS } from "@/lib/discovery/limits";
import { saveDiscoverySource } from "@/lib/discovery/repository";
import { t, type TranslationKey } from "@/lib/i18n";
import { type DbClient, prisma } from "@/lib/prisma";
import { consumeAiDraftQuota } from "@/lib/rate-limit";
import {
  applyEmailSelection,
  type EmailSelectionPlan,
  planEmailSelection,
} from "@/lib/notification-worker";
import { createRoutine } from "@/lib/routines";
import { immediateCheckSlot, startsWithConditionCheck } from "@/lib/condition-check";
import { calculateNextRunAt } from "@/lib/schedule";
import {
  claimWorkerCreation,
  type WorkerQuotaRejection,
} from "@/lib/worker-quota";
import { requireProvisionedUserId, requireUserId } from "@/lib/session";
import {
  type AiAllowanceReservation,
  reserveAiProcessing,
} from "@/lib/usage/ai-allowance";
import { recordAIExecution, recordAIFailure } from "@/lib/usage/record";
import { getUserLanguage, getUserTimezone } from "@/lib/users";
import { datePartsIn } from "@/lib/datetime";
import {
  compileWatchTemplate,
  isWatchTemplateId,
  readWatchTemplateValues,
  type WatchTemplateErrors,
  type WatchTemplateId,
  type WatchTemplateValues,
  watchTemplateFrequencies,
} from "@/lib/worker-template-compiler";
import { isWatcherError } from "@/lib/watcher/errors";
import { parseWatchUrl } from "@/lib/watcher/url";
import { createWebsiteSource } from "@/lib/website-sources";
import {
  hasWorkerFormErrors,
  readWorkerForm,
  emailSwitchRequired,
  summarizeWorkerFormErrors,
  targetConditionFor,
  validateWorkerFormForKind,
  type WorkerFieldErrors,
  type WorkerFormInput,
} from "@/lib/worker-input";
import type { ActionResult, CreateRoutineInput } from "@/types";

/**
 * What the address field says when the URL is not one AutoOps would fetch.
 *
 * **One message for every way of getting it wrong**, rather than the kind-by-kind
 * wording `parseWatchUrl` throws. Those messages were written for a fetch that
 * is being refused, where the reader is looking at a stored worker; here the
 * reader is looking at the box they just typed in, and the useful thing to say
 * is what belongs in it.
 *
 * **It does not say the address is reachable, or safe.** Nothing has been
 * resolved or requested at this point — that happens on every run, in
 * `lib/watcher`, and a page that passes here can still be refused there.
 */
/**
 * A rejected submission carries the values and the per-field messages back.
 *
 * React resets a form once its action settles, so without the values the
 * fields would fall back to their original defaults and everything the user
 * typed — including a long prompt — would be lost to a missing name. The
 * errors let each field say what is wrong with it, next to the input.
 */
export type CreateRoutineState =
  | (ActionResult & {
      values?: WorkerFormInput;
      errors?: WorkerFieldErrors;
      /** A watch template's own answers, sent back with a refusal of one. */
      templateValues?: WatchTemplateValues;
      templateErrors?: WatchTemplateErrors;
    })
  | null;

/**
 * A watch template submission, compiled into the worker it describes.
 *
 * **Only the person's answers are read from the form.** The kind, the
 * instructions and the condition come from the compiler, so a submission
 * carrying its own prompt, condition or kind produces the same worker as one
 * that does not. The schedule, the email switch and the status are the form's,
 * exactly as for any other worker; the cadences a template offers are checked
 * here because the shared rules allow more.
 *
 * Null when the submission is not a template's. A template that is not on the
 * server's list is refused rather than treated as an ordinary worker.
 */
async function compileTemplateSubmission(
  formData: FormData,
  userId: string,
  language: string,
): Promise<
  | { input: WorkerFormInput; templateId: WatchTemplateId }
  | { refusal: CreateRoutineState }
  | null
> {
  if (!formData.has("templateId")) {
    return null;
  }

  const templateId = String(formData.get("templateId") ?? "").trim();
  const common = readWorkerForm(formData);

  if (!isWatchTemplateId(templateId)) {
    return {
      refusal: {
        status: "error",
        message: t(language, "template.validation.unknownTemplate"),
        values: common,
      },
    };
  }

  // "Today or later" is the account's today, read without writing anything.
  const today = datePartsIn(new Date(), await getUserTimezone(userId));
  const compiled = compileWatchTemplate(templateId, readWatchTemplateValues(formData), {
    language,
    today,
  });
  const frequency = common.frequency ?? watchTemplateFrequencies[0];
  const errors: WorkerFieldErrors = (watchTemplateFrequencies as readonly string[]).includes(
    frequency,
  )
    ? {}
    : { frequency: t(language, "template.validation.frequencyNotOffered") };

  if (!compiled.ok || hasWorkerFormErrors(errors)) {
    const templateErrors = compiled.ok ? {} : compiled.errors;
    const messages = [...Object.values(errors), ...Object.values(templateErrors)];

    return {
      refusal: {
        status: "error",
        message:
          messages.length === 1
            ? messages[0]
            : t(language, "worker.validation.summary", { count: messages.length }),
        values: common,
        errors,
        templateErrors,
      },
    };
  }

  const { worker } = compiled;

  return {
    templateId,
    input: {
      ...common,
      kind: worker.kind,
      name: worker.name,
      description: "",
      prompt: worker.prompt,
      websiteUrl: worker.websiteUrl,
      targetCondition: worker.targetCondition,
      discoverySource: "",
      discoveryQuery: "",
      discoveryMaxResults: null,
      discoveryMaxResultsSubmitted: false,
      frequency,
    },
  };
}

/**
 * What a submission gets back when the account has no room for it.
 *
 * **The two limits are answered in different places on the form**, because
 * they are about different things. Nothing about a full account belongs to one
 * field, so the total limit is the form's own message; the active limit is
 * about the Status the submission chose, and sits under that control where the
 * change that would fix it is.
 *
 * The values go back either way: a rejected hire must not clear the form.
 */
function quotaRejection(
  rejection: WorkerQuotaRejection,
  language: string,
  input: WorkerFormInput,
): CreateRoutineState {
  // **The number comes back with the refusal.** The active limit is the
  // account's plan's, not a constant anybody can look up, so the only place
  // that knows it is the decision that was just made.
  if (rejection.reason === "total") {
    return {
      status: "error",
      message: t(language, "worker.validation.totalLimitReached", {
        limit: rejection.limit,
      }),
      values: input,
    };
  }

  const errors: WorkerFieldErrors = {
    status: t(language, "worker.validation.activeLimitReached", {
      limit: rejection.limit,
    }),
  };

  return {
    status: "error",
    message: summarizeWorkerFormErrors(errors, language),
    values: input,
    errors,
  };
}

export async function createRoutineAction(
  prevState: CreateRoutineState,
  formData: FormData,
): Promise<CreateRoutineState> {
  const state = await createWorker(prevState, formData);

  // **A template's own answers go back with any refusal**, wherever it came
  // from, so its form is filled in again exactly as it was sent.
  return state?.status === "error" && formData.has("templateId")
    ? { ...state, templateValues: readWatchTemplateValues(formData) }
    : state;
}

async function createWorker(
  _prevState: CreateRoutineState,
  formData: FormData,
): Promise<CreateRoutineState> {
  // **Who is asking comes first, and it is only a question.** A visitor with no
  // session is sent to sign in before anything they submitted is read, whether
  // or not it was valid. This writes nothing — provisioning is a separate step,
  // below, and deliberately not part of authenticating.
  const userId = await requireUserId();

  // **Read for the wording of the answer, and for nothing else.** Which fields
  // are required, and what gets written, are the same in every language. The
  // account row may not exist yet — this reads through a fallback rather than
  // creating one, so the order below is untouched: authenticate, validate,
  // provision, write.
  const language = await getUserLanguage(userId);

  const template = await compileTemplateSubmission(formData, userId, language);
  if (template !== null && "refusal" in template) {
    return template.refusal;
  }

  const input = template?.input ?? readWorkerForm(formData);

  // A new worker starts as a draft that nothing schedules, so both fall back
  // to the quietest option rather than to a previous value.
  //
  // **Worked out before validation, because validation reads them.** Whether a
  // blank prompt is allowed depends on what the worker will be saved as, not
  // on what the form happened to send. Both of these are pure — nothing is
  // read or written to decide them.
  const status = input.status ?? "draft";
  const frequency = input.frequency ?? "manual";

  // **The one field with no fallback.** Status and frequency default because a
  // worker that does not say is a quiet one, and both can be changed afterwards
  // anyway. A kind cannot: it decides what gets created alongside the worker and
  // is the one thing editing will not revisit. Defaulting an unreadable value to
  // `prompt` would answer a question nobody asked — and would do it by creating
  // a worker that ignores the address that was submitted with it.
  if (input.kind === null) {
    return {
      status: "error",
      message: t(language, "worker.action.kindRequired"),
      values: input,
    };
  }

  const kind = input.kind;
  const errors = validateWorkerFormForKind(
    input,
    { status, frequency },
    kind,
    language,
  );
  if (hasWorkerFormErrors(errors)) {
    return {
      status: "error",
      message: summarizeWorkerFormErrors(errors, language),
      values: input,
      errors,
    };
  }

  // **Parsed here, before anything is written, and never inside the
  // transaction.** What gets stored is the canonical form `URL` produces rather
  // than the string as typed, so the address a run fetches is the one that was
  // checked. Still only syntax: see `INVALID_WEBSITE_URL`.
  let websiteUrl: string | null = null;
  if (kind === "website") {
    try {
      websiteUrl = parseWatchUrl(input.websiteUrl).toString();
    } catch (error) {
      if (!isWatcherError(error)) {
        throw error;
      }

      const urlErrors: WorkerFieldErrors = {
        websiteUrl: t(language, "worker.validation.websiteUrlInvalid"),
      };

      return {
        status: "error",
        message: summarizeWorkerFormErrors(urlErrors, language),
        values: input,
        errors: urlErrors,
      };
    }
  }

  // **Asked before anything is written, and it asks nobody.** A deployment
  // with no key for the chosen source cannot run this worker, so creating one
  // would produce something that fails every slot for as long as it exists —
  // the same failure a website worker with no address would have, and refused
  // in the same place. `createDiscoveryProvider` reads an environment variable
  // and constructs an object; it makes no request and spends no quota.
  //
  // **Refused rather than saved as a draft.** A worker that cannot be run is
  // not a worker somebody meant to make, and the thing that would fix it is not
  // on this form.
  let discovery: { source: string; query: string; maxResults: number } | null =
    null;
  if (kind === "discovery") {
    if (!createDiscoveryProvider(input.discoverySource).available) {
      return {
        status: "error",
        message: t(language, "worker.validation.discoveryUnavailable"),
        values: input,
      };
    }

    discovery = {
      source: input.discoverySource,
      query: input.discoveryQuery,
      // **The default lands here rather than in the reader.** A submission that
      // named the field and got it wrong was already refused by validation, so
      // null at this point can only mean the field was absent.
      maxResults: input.discoveryMaxResults ?? DISCOVERY_DEFAULT_MAX_RESULTS,
    };
  }

  // The owner comes from the session, never from the submitted form — the same
  // session the check above read. JWT sessions never write the account row, so
  // this is also what makes sure it exists before the first row that references
  // it: a `Routine` carries a foreign key to it. Asked for after validation, so
  // a rejected submission never creates the row it would have needed.
  const provisionedUserId = await requireProvisionedUserId();

  // A time of day only means anything alongside a cadence, and a weekday only
  // alongside a week: a manual worker has no slot to place either in, and a
  // daily one runs on every day there is.
  const runAtMinutes = frequency === "manual" ? null : input.runAtMinutes;
  const runAtWeekday = frequency === "weekly" ? input.runAtWeekday : null;
  const runAtDay = frequency === "monthly" ? input.runAtDay : null;
  const timezone = await getUserTimezone(provisionedUserId);

  // **Whether this hire owes an initial condition check.** Decided from what is
  // being saved, never from a date: a website worker with a condition does; every
  // other worker is hired on the old behaviour. See `lib/condition-check.ts`.
  const targetCondition = targetConditionFor(kind, input.targetCondition);
  const conditionCheck = startsWithConditionCheck({ kind, targetCondition });
  // Switched on now, a worker that owes a check is due on the next cron tick,
  // **at a slot whose claim leads to exactly the ordinary one** — so the check
  // runs first and the schedule is the one it would have had anyway. A draft
  // keeps its ordinary slot and is not run until it is switched on; a manual
  // worker has none. See `immediateCheckSlot`.
  const schedule = { frequency, runAtMinutes, runAtWeekday, runAtDay, timezone };
  const hiredAt = new Date();
  const ordinarySlot = calculateNextRunAt(schedule, hiredAt);
  const initialSlot =
    status === "active" && conditionCheck
      ? immediateCheckSlot({ schedule, ordinary: ordinarySlot, now: hiredAt })
      : null;

  const routine: CreateRoutineInput = {
    name: input.name,
    description: input.description,
    prompt: input.prompt,
    kind,
    status,
    frequency,
    runAtMinutes,
    runAtWeekday,
    runAtDay,
    // Taken from the form as submitted. **It decides whether to send, not
    // where**: the recipient is this account, read from its own row when a run
    // finishes, and nothing in the submission can name anybody.
    emailNotificationsEnabled: input.emailNotificationsEnabled,
    targetCondition,
    // Only a compiled template has an origin, and only from the allowlist.
    ...(template ? { templateId: template.templateId } : {}),
    nextRunAt: initialSlot ?? ordinarySlot,
  };

  // **What the account is allowed, decided in the same transaction as the
  // write.** Counting first and writing afterwards would be a check somebody
  // else can invalidate in between; the quota takes the account's own row
  // before it counts, so a second hire waits and then counts this one. See
  // `lib/worker-quota.ts`.
  let rejection: WorkerQuotaRejection | null = null;
  // **Whether this hire also began the account's fourteen days.** Recorded so
  // the answer can say so once; the detail belongs on the dashboard card,
  // which is where it stays true afterwards.
  let trialStarted = false;

  /**
   * Starts the trial when this hire is the account's first active worker.
   *
   * **Only a worker created active counts.** Drafting one is filling in a form,
   * and a trial that began there would be spent by somebody who had not yet
   * decided to run anything — which is why the trigger is activation rather
   * than creation, even though the two arrive together here.
   *
   * **Called after the claim and before the insert**, in each branch below: the
   * claim holds the account's row, so the count inside is stable, and it is
   * still true that no worker of this account is active. Every branch is one
   * transaction, so a trial cannot outlive a hire that failed.
   */
  const startTrialIfActivating = async (tx: DbClient): Promise<void> => {
    if (status !== "active") {
      return;
    }

    const trial = await startTrialOnFirstWorkerActivation(
      tx,
      provisionedUserId,
    );

    trialStarted = trial.outcome === "started";
  };

  // **The chosen emailing worker, on a plan that allows one.** Decided under the
  // account lock the save already holds, before anything is written; a
  // different worker already chosen stops the save until the owner says to
  // switch. See `lib/notification-worker.ts`.
  let emailSwitchFrom: string | null = null;
  const decideEmail = async (tx: DbClient): Promise<EmailSelectionPlan | null> => {
    const decision = await planEmailSelection(tx, {
      userId: provisionedUserId,
      routineId: null,
      emailEnabled: routine.emailNotificationsEnabled,
      confirmSwitch: input.emailSwitchConfirmed,
    });

    if (!decision.allowed) {
      emailSwitchFrom = decision.currentWorkerName;
      return null;
    }

    return decision.plan;
  };

  try {
    if (discovery !== null) {
      // **Both rows or neither**, for the reason a website worker's pair is one
      // transaction: a routine saying it searches somewhere, with nothing
      // saying where, is a worker that appears in the dashboard and fails every
      // run — and nobody looking at it could tell it from one made correctly.
      const configured = discovery;

      await prisma.$transaction(async (tx) => {
        rejection = await claimWorkerCreation(tx, provisionedUserId, status);
        if (rejection !== null) {
          return;
        }

        const emailPlan = await decideEmail(tx);
        if (emailPlan === null) {
          return;
        }

        await startTrialIfActivating(tx);

        const created = await createRoutine(routine, provisionedUserId, tx);
        await applyEmailSelection(tx, {
          userId: provisionedUserId,
          routineId: created.id,
          plan: emailPlan,
        });
        // **The existing writer, ownership check and all.** It reads the
        // routine as this account before it writes, which inside this
        // transaction is the row created one statement earlier — so the check
        // costs a statement and buys the guarantee that this function only ever
        // attaches a search to a worker of the account asking. A null answer
        // cannot happen here; throwing on it is what rolls the pair back rather
        // than leaving a worker with no search.
        if (
          (await saveDiscoverySource(
            created.id,
            provisionedUserId,
            configured,
            tx,
          )) === null
        ) {
          throw new Error("the worker vanished before its search was attached");
        }
      });
    } else if (websiteUrl === null) {
      // **A transaction for one write, because it is not one write.** The lock,
      // the counts and the insert have to commit or roll back together — a hire
      // that failed after its slot was counted would have spent capacity on a
      // worker that does not exist.
      await prisma.$transaction(async (tx) => {
        rejection = await claimWorkerCreation(tx, provisionedUserId, status);
        if (rejection !== null) {
          return;
        }

        const emailPlan = await decideEmail(tx);
        if (emailPlan === null) {
          return;
        }

        await startTrialIfActivating(tx);

        const created = await createRoutine(routine, provisionedUserId, tx);
        await applyEmailSelection(tx, {
          userId: provisionedUserId,
          routineId: created.id,
          plan: emailPlan,
        });
      });
    } else {
      // **Both rows or neither.** A website worker is the pair — a routine that
      // says it watches something and a source that says what. Written apart,
      // the failure is not "creation failed" but a worker that exists, appears
      // in the dashboard, and fails every run because there is nothing to
      // fetch; nobody looking at it could tell it from one that was made
      // correctly. The transaction is what makes a half-made watcher
      // unrepresentable rather than merely unlikely.
      //
      // There is nothing to retry: a rollback leaves the account exactly as it
      // was, and the person is still on the form.
      await prisma.$transaction(async (tx) => {
        rejection = await claimWorkerCreation(tx, provisionedUserId, status);
        if (rejection !== null) {
          return;
        }

        const emailPlan = await decideEmail(tx);
        if (emailPlan === null) {
          return;
        }

        await startTrialIfActivating(tx);

        const created = await createRoutine(routine, provisionedUserId, tx);
        await applyEmailSelection(tx, {
          userId: provisionedUserId,
          routineId: created.id,
          plan: emailPlan,
        });
        await createWebsiteSource(created.id, websiteUrl, tx, { conditionCheck });
      });
    }
  } catch (error) {
    console.error("[worker] create failed", error);
    return {
      status: "error",
      message: t(language, "worker.action.createFailed"),
      values: input,
    };
  }

  // **Not a failure, and not the database's fault.** The account is at a limit
  // it can do something about, so nothing is logged and the answer says which
  // limit and what frees it. Nothing was written: the transaction above
  // returned before the insert.
  if (rejection !== null) {
    return quotaRejection(rejection, language, input);
  }

  if (emailSwitchFrom !== null) {
    return emailSwitchRequired(emailSwitchFrom, language, input);
  }

  // The list gains a card and Home's active count may change with it.
  revalidatePath("/dashboard/workers");
  revalidatePath("/dashboard");
  // The caller raises the toast and then navigates, so the outcome never has
  // to survive in the URL.
  // **The name is the owner's and is placed, not glued.** It goes into the
  // sentence exactly as it was typed, in whichever language it was written.
  return {
    status: "success",
    message: trialStarted
      ? t(language, "worker.action.createdWithTrial", { name: input.name })
      : t(language, "worker.action.created", { name: input.name }),
  };
}

/**
 * What came of asking AutoOps to describe a worker.
 *
 * **Three of these are answers and one is a failure**, and the difference is
 * not decoration. A request AutoOps cannot do yet was understood perfectly
 * well; a website worker whose request named no page is one question from
 * being complete. Neither is an error, and neither should arrive as one — which
 * is also why this never goes through `useActionResult`: that raises a toast
 * for every result and navigates on success, and none of the three answers here
 * wants either.
 */
export type WorkerDraftState =
  | { status: "supported"; draft: WorkerDraft }
  | { status: "unsupported"; reason: string }
  | { status: "needs_input"; field: "websiteUrl"; message: string }
  | { status: "error"; message: string }
  | null;

/**
 * What a failure is shown as.
 *
 * **The provider's own vocabulary stops at `lib/ai`.** A kind like
 * `rate-limited` or `invalid-request` describes a request somebody else made to
 * a third party; the person here pressed a button on a form. Only the
 * difference they can act on survives the crossing — wait and retry, or give up
 * on drafting and fill the form in.
 */
const DRAFT_MESSAGE_KEYS = {
  notConfigured: "worker.draft.notConfigured",
  empty: "worker.draft.empty",
  tooLong: "worker.draft.tooLong",
  timeout: "worker.draft.timeout",
  unavailable: "worker.draft.unavailable",
  unreadable: "worker.draft.unreadable",
  limitReached: "worker.draft.limitReached",
  failed: "worker.draft.failed",
  allowanceExhausted: "ai.allowance.exhausted",
  allowanceUnavailable: "ai.allowance.unavailable",
} as const satisfies Record<string, TranslationKey>;

/**
 * One of the eight, in the language the account reads.
 *
 * **The limit is formatted the way it always was.** Grouping a number is a
 * formatting question rather than a wording one, and Day 2B changes wording
 * only — so `2,000` reads the same on both versions of this screen.
 */
function draftMessage(
  language: string,
  key: keyof typeof DRAFT_MESSAGE_KEYS,
): string {
  return t(language, DRAFT_MESSAGE_KEYS[key], {
    limit: MAX_WORKER_DRAFT_REQUEST_CHARS.toLocaleString("en-US"),
  });
}

/**
 * Describes a worker from a sentence, without creating one.
 *
 * **It creates no worker, and it does write one thing.** No routine and no
 * source: the result is a set of values for a form somebody is looking at, and
 * the only path to those tables is still `createRoutineAction` below, reached
 * by pressing Save. What it does write is the account's own allowance — asking
 * a model costs something, so a request that is going to be made is counted
 * before it is made.
 *
 * **That write is why provisioning appears here at all.** It did not before,
 * and the comment that said so was right at the time: with nothing being
 * written there was no row that had to exist. `RateLimitBucket` carries a
 * foreign key to `User`, so now there is — and the order it is asked for in is
 * the one Sprint 42 settled, unchanged:
 *
 * ```
 * authentication  →  validation  →  provisioning  →  the write itself
 * ```
 *
 * **Everything that can reject the request comes first**, and none of it
 * provisions: an empty request, one past the length limit, and an AutoOps with
 * no AI configured all leave without the account row being brought into being.
 * Somebody who pressed the button and typed nothing has still written nothing.
 *
 * **The addresses are found here rather than by the model.** `lib/ai` is handed
 * the ones already written in the request, and its answer can only point at
 * them by number, so a plausible URL nobody typed has no way into a draft.
 */
export async function generateWorkerDraftAction(
  _prevState: WorkerDraftState,
  formData: FormData,
): Promise<WorkerDraftState> {
  const userId = await requireUserId();

  // **A read, and only for the wording of a failure.** Nothing about which
  // language the account is set to reaches the generator, the request, or the
  // draft that comes back.
  const language = await getUserLanguage(userId);

  const request = String(formData.get("request") ?? "").trim();

  if (request === "") {
    return { status: "error", message: draftMessage(language, "empty") };
  }

  if (request.length > MAX_WORKER_DRAFT_REQUEST_CHARS) {
    return { status: "error", message: draftMessage(language, "tooLong") };
  }

  // **No stand-in.** A fabricated run produces a sentence somebody reads and
  // dismisses; a fabricated draft produces settings somebody saves.
  const generator = createWorkerDraftGenerator();

  if (!generator) {
    return {
      status: "error",
      message: draftMessage(language, "notConfigured"),
    };
  }

  // **The row has to exist before the allowance can point at it.** This is the
  // same boundary `createRoutineAction` and Settings go through, asked for at
  // the same place in the same order: after everything that could reject the
  // request, before the first write. A failure to write it leaves as a
  // `UserProvisioningError` and is not caught here — nothing has been counted
  // and no model has been asked, which is exactly the state a caller that saw
  // the throw would want.
  const provisionedUserId = await requireProvisionedUserId();

  // **Counted before the request is made, and never given back after.** What
  // the allowance protects against is the asking, so the count has to move on
  // the way in; a failure afterwards has already cost whatever the call cost.
  let allowed: boolean;
  try {
    allowed = await consumeAiDraftQuota(provisionedUserId);
  } catch (error) {
    // **Fail closed.** Not knowing how much of the allowance is left is not the
    // same as knowing there is some, and the safe reading of a database that
    // will not answer is that the request does not go ahead. The driver's own
    // complaint stays in the log: it names tables and connection strings, and
    // the person at the form can do nothing with it.
    //
    // **Not `unavailable`.** That sentence says the AI service could not be
    // reached, and nothing here has tried to reach it — the failure is
    // AutoOps' own. What goes back names no cause at all, which is the only
    // accurate thing left to say once the database is ruled out as something
    // to tell a reader about.
    console.error("[draft] the rate limit could not be read", error);
    return { status: "error", message: draftMessage(language, "failed") };
  }

  if (!allowed) {
    // An ordinary answer, not a failure: the account asked for more drafts in
    // an hour than the allowance holds. Nothing is logged as an error, because
    // nothing went wrong.
    return { status: "error", message: draftMessage(language, "limitReached") };
  }

  // **After the hourly allowance, immediately before the request is sent.** The
  // other way round, a request refused by the hour would already have spent AI
  // processing it never used. Failing to read it fails closed, exactly as the
  // hourly allowance does above.
  let reservation: AiAllowanceReservation;
  try {
    reservation = await reserveAiProcessing(provisionedUserId);
  } catch (error) {
    console.error("[draft] the AI processing allowance could not be read", error);
    return { status: "error", message: draftMessage(language, "failed") };
  }

  if (!reservation.granted) {
    return {
      status: "error",
      message: draftMessage(
        language,
        reservation.refusal === "exhausted"
          ? "allowanceExhausted"
          : "allowanceUnavailable",
      ),
    };
  }

  const { usagePeriodId } = reservation;

  try {
    const generation = await generator.generate({
      request,
      urlCandidates: extractUrlCandidates(request),
    });

    // **After the call, before the answer is used, and it cannot change it.**
    // A draft is not a run, so there is no history row to point at — see
    // `runId: null`. Nothing here is inside a transaction: drafting writes
    // nothing of its own, and a bookkeeping row must not become the first
    // thing that can fail a form somebody is waiting at.
    await recordAIExecution(
      { userId: provisionedUserId, feature: "draft", runId: null, usagePeriodId },
      generation.call,
    );

    const result = generation.result;

    return result.status === "supported"
      ? { status: "supported", draft: result.draft }
      : result;
  } catch (error) {
    // **Recorded before the failure is answered, and only when a request was
    // made.** Every refusal in front of the provider — an empty request, one
    // too long, no key, the allowance spent — never reaches here at all.
    //
    // **An unusable answer is a call that succeeded.** The model was reached
    // and it replied; only the using of the reply failed, and the reply was
    // billed. So it is recorded as the call it was rather than as a failure.
    const context = {
      userId: provisionedUserId,
      feature: "draft",
      runId: null,
      usagePeriodId,
    } as const;
    const answered =
      error instanceof InvalidWorkerDraftResponseError ? error.call : null;

    if (answered === null) {
      await recordAIFailure(context, error);
    } else {
      await recordAIExecution(context, answered);
    }

    // An answer that arrived and could not be used, rather than one that never
    // arrived. Nothing is retried: the person is standing at the form and can
    // ask again in the words that suit them.
    if (isInvalidWorkerDraftResponse(error)) {
      console.error("[draft] the model's answer could not be read");
      return { status: "error", message: draftMessage(language, "unreadable") };
    }

    // The kind is logged and not shown. Nothing about it changes what the
    // person does next except whether waiting is worth it.
    const kind = providerErrorKind(error);
    console.error(`[draft] generation failed — kind=${kind}`);

    return {
      status: "error",
      message: draftMessage(
        language,
        kind === "timeout" ? "timeout" : "unavailable",
      ),
    };
  }
}
