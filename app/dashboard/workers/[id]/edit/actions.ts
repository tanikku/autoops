"use server";

import { revalidatePath } from "next/cache";
import { notFound } from "next/navigation";
import { createDiscoveryProvider } from "@/lib/discovery/factory";
import { startTrialOnFirstWorkerActivation } from "@/lib/entitlements/start-trial";
import {
  getDiscoverySource,
  saveDiscoverySource,
} from "@/lib/discovery/repository";
import { type DbClient, prisma } from "@/lib/prisma";
import { getRoutineForEdit, updateRoutine } from "@/lib/routines";
import { calculateNextRunAt } from "@/lib/schedule";
import {
  claimWorkerActivation,
  type WorkerQuotaRejection,
} from "@/lib/worker-quota";
import { t } from "@/lib/i18n";
import {
  applyEmailSelection,
  type EmailSelectionPlan,
  planEmailSelection,
} from "@/lib/notification-worker";
import { requireUserId } from "@/lib/session";
import { getUserLanguage, getUserTimezone } from "@/lib/users";
import { isWatcherError } from "@/lib/watcher/errors";
import { parseWatchUrl } from "@/lib/watcher/url";
import { deleteWebsiteSnapshot } from "@/lib/website-snapshots";
import {
  getWebsiteSource,
  resetConditionCheck,
  updateWebsiteSourceUrl,
} from "@/lib/website-sources";
import {
  editInvalidatesCheck,
  immediateCheckSlot,
  readStoredConditionCheck,
} from "@/lib/condition-check";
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
import type { ActionResult, RoutineInput } from "@/types";

/**
 * Abandons the transaction because the worker stopped existing during it.
 *
 * **Not an error taxonomy**, and deliberately not exported: a transaction is
 * abandoned by throwing, and this exists only so that the catch outside can
 * tell "somebody deleted this worker" from "the database refused the write" and
 * say the right one. Both leave the account exactly as it was.
 */
class RoutineVanished extends Error {}

/**
 * A rejected submission carries the values and the per-field messages back.
 *
 * React resets a form once its action settles, so without the values the
 * fields would fall back to the stored worker and everything the user typed
 * would be lost to a missing name. The errors let each field say what is wrong
 * with it, next to the input.
 */
export type UpdateRoutineState =
  | (ActionResult & { values?: WorkerFormInput; errors?: WorkerFieldErrors })
  | null;

export async function updateRoutineAction(
  id: string,
  _prevState: UpdateRoutineState,
  formData: FormData,
): Promise<UpdateRoutineState> {
  const userId = await requireUserId();

  // Read for the wording of the answer, and for nothing else — the same as the
  // hire action does. What gets written does not depend on it.
  const language = await getUserLanguage(userId);

  // Reading through the tenant-scoped query means another owner's worker is
  // indistinguishable from one that does not exist.
  //
  // **And the kind comes from here, not from the form.** What a worker is was
  // decided when it was hired; a submission saying otherwise is either a stale
  // form or an attempt to convert one, and this reads past both. `getRoutine`
  // would answer with a display default for a kind it cannot read — see
  // `getRoutineForEdit` for why a mutation must not accept that.
  const existing = await getRoutineForEdit(id, userId);
  if (!existing) {
    notFound();
  }

  const website = existing.kind === "website";

  // **A website worker with no source cannot be saved as anything.** Rendering
  // it as a prompt worker would be the conversion this whole boundary refuses,
  // performed by accident, and saving that form would make it permanent. The
  // state should not exist; the answer to finding it is to change nothing.
  const source = website ? await getWebsiteSource(id, userId) : null;
  if (website && !source) {
    return {
      status: "error",
      message: t(language, "worker.action.noWatchedPage"),
    };
  }

  // **The same shape, for the same reason.** A discovery worker whose search is
  // missing cannot be saved as anything either: rendering it as a prompt worker
  // would be the kind conversion this boundary refuses, performed by accident,
  // and saving that form would make it permanent.
  //
  // **Nothing is recreated.** A search this action invented would be a search
  // nobody chose, attached to a worker that then runs it on a schedule. The
  // state should not exist; the answer to finding it is to change nothing.
  const discovery = existing.kind === "discovery";
  const discoverySource = discovery ? await getDiscoverySource(id, userId) : null;
  if (discovery && !discoverySource) {
    return {
      status: "error",
      message: t(language, "worker.action.noSearchConfigured"),
    };
  }

  const input = readWorkerForm(formData);

  // An existing worker falls back to what it already had: an unreadable value
  // must not quietly reset a running worker to a draft.
  //
  // **Worked out before validation, because validation reads them.** A
  // submission that leaves the status out lands on whatever the worker already
  // is, so a rule about active workers has to be asked about that value rather
  // than about the absent one. Both of these are pure.
  const status = input.status ?? existing.status;
  const frequency = input.frequency ?? existing.frequency;

  const errors = validateWorkerFormForKind(
    input,
    { status, frequency },
    existing.kind,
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

  // **Parsed before anything is written, and never inside the transaction.**
  // Only syntax is decided here, the same as when the worker was hired:
  // nothing is resolved or requested, and whether the address may be fetched is
  // asked again on every run.
  let canonicalUrl: string | null = null;
  if (website) {
    try {
      canonicalUrl = parseWatchUrl(input.websiteUrl).toString();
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

  // **Asked again on every save, because a key can go away.** A worker created
  // when the source was reachable can be edited on a deployment where it is
  // not, and saving it then would be saving a worker that cannot run. It asks
  // nobody: `createDiscoveryProvider` reads a variable and constructs an object.
  if (discovery && !createDiscoveryProvider(input.discoverySource).available) {
    return {
      status: "error",
      message: t(language, "worker.validation.discoveryUnavailable"),
      values: input,
    };
  }

  // What the search becomes, or null when this worker has none to change.
  //
  // **Written on every save rather than only when it differs**, unlike the
  // address above. A watched page's baseline is thrown away when the address
  // moves, so that comparison decides whether something is destroyed; a search
  // has nothing hanging off it — the history is keyed by the worker, not by the
  // words — so rewriting the same three values costs one statement and nothing
  // else.
  const discoveryUpdate =
    discovery && discoverySource !== null
      ? {
          source: input.discoverySource,
          query: input.discoveryQuery,
          maxResults: input.discoveryMaxResults ?? discoverySource.maxResults,
        }
      : null;

  // **Canonical against canonical, never the strings as typed.** What is stored
  // is what `parseWatchUrl` produced, so comparing raw input to it would call
  // `https://example.com/news#section` a different page from the one already
  // being watched — and throwing away a baseline over a fragment that is never
  // even sent is a change nobody made.
  //
  // Null means the page being watched is the same one, which is also what a
  // prompt worker looks like from here: in both cases there is nothing about a
  // watched page to write.
  const urlChange =
    source !== null && canonicalUrl !== null && canonicalUrl !== source.url
      ? { sourceId: source.id, url: canonicalUrl }
      : null;

  // A time of day only means anything alongside a cadence, and a weekday only
  // alongside a week: a manual worker has no slot to place either in, and a
  // daily one runs on every day there is.
  const runAtMinutes = frequency === "manual" ? null : input.runAtMinutes;
  const runAtWeekday = frequency === "weekly" ? input.runAtWeekday : null;
  const runAtDay = frequency === "monthly" ? input.runAtDay : null;
  const timezone = await getUserTimezone(userId);

  // Any part of the schedule changing invalidates the pending slot: a worker
  // switched to `manual` must stop being due, one switched away from it needs a
  // first slot, and a worker moved from Monday to Wednesday should not run on
  // Monday once more first. Leaving all of it alone keeps the slot, so editing
  // a name or prompt never shifts the schedule.
  const scheduleChanged =
    frequency !== existing.frequency ||
    runAtMinutes !== existing.runAtMinutes ||
    runAtWeekday !== existing.runAtWeekday ||
    runAtDay !== existing.runAtDay;

  // **Only a changed schedule writes the column.** Writing back the value read
  // at the top of this action would look harmless — it is the same value — but
  // the dispatcher may have claimed that slot in between, and restoring the old
  // one hands the worker a slot it has already been given. It would then run a
  // second time for a slot that no longer exists, which is exactly what
  // `claimRoutineSlot` was added to prevent. Leaving the field out of the
  // update is what makes "editing a name never shifts the schedule" structural
  // rather than merely intended.
  const scheduleUpdate = scheduleChanged
    ? {
        nextRunAt: calculateNextRunAt({
          frequency,
          runAtMinutes,
          runAtWeekday,
          runAtDay,
          timezone,
        }),
      }
    : {};

  // **Email is involved only when the owner moved the switch** — compared with
  // what the form showed when it was opened, never with what is stored now. A
  // form opened before another save changed the switch, and submitted to edit
  // something else, therefore leaves the switch exactly as the other save left
  // it. Only an involved save takes the account lock, decides, and writes the
  // switch. A form that did not say what it showed is read as untouched.
  const emailInvolved =
    input.emailNotificationsEnabledInitial !== null &&
    input.emailNotificationsEnabledInitial !== input.emailNotificationsEnabled;

  const nextCondition = targetConditionFor(existing.kind, input.targetCondition);

  // **An edit that changes the page or the condition makes the last judgement
  // about something else**, so a worker on the initial check owes it again. A
  // worker on the old behaviour (null state) is never moved onto it by an edit.
  // A name, a schedule or the instructions leave the judgement alone. A state
  // that cannot be read is not the old behaviour: an edit to the page or the
  // condition puts it back to `pending` rather than leaving it unreadable.
  const stored = readStoredConditionCheck({
    state: source?.conditionCheckState ?? null,
    hash: source?.conditionCheckedHash ?? null,
    at: source?.conditionCheckedAt ?? null,
  });
  const resetCheck =
    source !== null &&
    editInvalidatesCheck({
      tracked: stored.kind !== "legacy",
      urlChanged: urlChange !== null,
      previousCondition: existing.targetCondition,
      nextCondition,
    });

  // **A check owed after this save is run by the next cron tick** — when the
  // save reset it, or switched on a worker that still owes it — but only for an
  // active worker with a schedule and a condition to judge. A draft or a paused
  // worker waits to be switched on; a manual worker waits for its owner; a
  // removed condition is not judged at all. **The slot is one whose claim leads
  // to exactly the slot this save would otherwise leave**, so the schedule is not
  // moved; see `immediateCheckSlot`. Any other edit never becomes a run.
  const owesCheckAfter =
    nextCondition !== null &&
    (resetCheck || (stored.kind === "tracked" && stored.state === "pending"));
  const activatingNow = existing.status !== "active" && status === "active";
  const initialSlot =
    owesCheckAfter && status === "active" && (resetCheck || activatingNow)
      ? immediateCheckSlot({
          schedule: { frequency, runAtMinutes, runAtWeekday, runAtDay, timezone },
          ordinary: scheduleChanged ? scheduleUpdate.nextRunAt ?? null : existing.nextRunAt,
          now: new Date(),
        })
      : null;

  const update: Partial<RoutineInput> = {
    name: input.name,
    description: input.description,
    prompt: input.prompt,
    status,
    frequency,
    runAtMinutes,
    runAtWeekday,
    runAtDay,
    // The kind is the stored one — it cannot be edited — so a condition only
    // ever stays on a website worker.
    targetCondition: nextCondition,
    // **Written only by a save that moved the switch, in either direction.**
    // An edit that left it as shown writes nothing to it, so a switch another
    // save changed under the account lock while this form was open is not put
    // back. Every write of this column therefore happens under the account
    // lock, beside the choice it has to agree with.
    ...(emailInvolved
      ? { emailNotificationsEnabled: input.emailNotificationsEnabled }
      : {}),
    ...scheduleUpdate,
    ...(initialSlot !== null ? { nextRunAt: initialSlot } : {}),
  };

  /**
   * The worker's own writes, whichever transaction they belong to.
   *
   * **The address and the baseline still move together or not at all.** A
   * baseline belongs to the page it was taken from: left behind on a worker now
   * pointed somewhere else, the next run would compare two unrelated documents
   * and hand the model the whole of one as a change. Writing them separately
   * would make that state reachable whenever the second write failed — and it
   * would look like an ordinary worker.
   *
   * Written once and called from either branch below, so that turning a worker
   * on and moving its address cannot end up in two transactions.
   */
  const applyUpdate = async (tx: DbClient) => {
    const routine = await updateRoutine(id, update, userId, tx);
    if (!routine) {
      throw new RoutineVanished();
    }

    if (urlChange !== null) {
      if (!(await updateWebsiteSourceUrl(id, userId, urlChange.url, tx))) {
        throw new RoutineVanished();
      }

      // Nothing to delete is the ordinary case for a worker that has not run
      // yet, and it is a success: see `deleteWebsiteSnapshot`.
      await deleteWebsiteSnapshot(urlChange.sourceId, tx);
    }

    // With the worker and the address, so a saved edit and a cleared judgement
    // cannot come apart.
    if (resetCheck && source !== null) {
      await resetConditionCheck(source.id, tx);
    }

    if (discoveryUpdate !== null) {
      // **In the same transaction as the worker.** A saved name with an unsaved
      // search would be a worker describing itself as one thing and searching
      // for another, and nothing on any screen would say which was current.
      //
      // **Nothing touches the history.** What this worker has already
      // recommended belongs to the worker rather than to the words it was
      // searching for, so changing the search does not offer everything again.
      if ((await saveDiscoverySource(id, userId, discoveryUpdate, tx)) === null) {
        throw new RoutineVanished();
      }
    }

    return routine;
  };

  // **Only a transition asks the quota.** A worker that is already active is
  // part of the account's active count rather than an addition to it, so
  // editing its name must not be refused because the account is at its limit.
  // Turning one on is the only edit that needs room — see `lib/worker-quota.ts`.
  const activating = existing.status !== "active" && status === "active";

  // **The refusal carries the number.** The active limit is the account's
  // plan's rather than a constant, so the only place that knows it is the
  // decision below.
  let quotaRejection: WorkerQuotaRejection | null = null;
  // Whether turning this Worker on also began the account's fourteen days.
  let trialStarted = false;
  // **The chosen emailing worker, on a plan that allows one.** Decided under the
  // account lock the save already holds, before anything is written; a
  // different worker already chosen stops the save until the owner says to
  // switch. See `lib/notification-worker.ts`.
  let emailSwitchFrom: string | null = null;
  const decideEmail = async (tx: DbClient): Promise<EmailSelectionPlan | null> => {
    const decision = await planEmailSelection(tx, {
      userId: userId,
      routineId: id,
      emailEnabled: input.emailNotificationsEnabled,
      confirmSwitch: input.emailSwitchConfirmed,
    });

    if (!decision.allowed) {
      emailSwitchFrom = decision.currentWorkerName;
      return null;
    }

    return decision.plan;
  };

  // Every other edit stays the single write it was, without the switch.
  const KEEP: EmailSelectionPlan = { kind: "keep" };
  let saved;
  try {
    if (activating || emailInvolved) {
      // **The decisions and the write commit together.** Checking in one
      // transaction and updating in another would be deciding about a moment
      // that has already passed: something else could take the last slot, or
      // the emailing worker, in between. The address change, when there is
      // one, joins this transaction rather than opening a second.
      saved = await prisma.$transaction(async (tx) => {
        if (activating) {
          quotaRejection = await claimWorkerActivation(tx, userId);

          if (quotaRejection !== null) {
            return null;
          }
        }

        const emailPlan = emailInvolved ? await decideEmail(tx) : KEEP;
        if (emailPlan === null) {
          return null;
        }

        if (activating) {
          // **After the claim and before the update.** The claim has taken the
          // account's row, so the count this reads is one nothing else can be
          // changing; a trial written here and an activation that then failed
          // cannot come apart — they are this transaction.
          const trial = await startTrialOnFirstWorkerActivation(tx, userId);

          trialStarted = trial.outcome === "started";
        }

        const routine = await applyUpdate(tx);
        await applyEmailSelection(tx, { userId, routineId: id, plan: emailPlan });

        return routine;
      });
    } else if (urlChange === null && discoveryUpdate === null && !resetCheck) {
      // **Everything else is one write, including editing a website worker.**
      // A name, a cadence, or new instructions say nothing about the page being
      // watched, so nothing about the page is touched — which is what keeps a
      // worker's baseline from being spent on a typo in its description.
      saved = await updateRoutine(id, update, userId);
    } else {
      // The address moved, or a search is being written, so the worker and what
      // hangs off it go together — see `applyUpdate` above for why that has to
      // be one transaction.
      saved = await prisma.$transaction(applyUpdate);
    }
  } catch (error) {
    if (error instanceof RoutineVanished) {
      return {
        status: "error",
        message: t(language, "worker.action.notFound"),
        values: input,
      };
    }

    console.error("[worker] update failed", error);
    return {
      status: "error",
      message: t(language, "worker.action.saveFailed"),
      values: input,
    };
  }

  // **No row matched, which is not the same as no error.** `updateRoutine`
  // returns null when its `WHERE` found nothing — the worker was deleted
  // between the read at the top of this action and the write above, or it was
  // never this owner's. Nothing was saved, so saying it was would be the one
  // outcome worse than either: the form clears, the toast says the change
  // landed, and it did not. `deleteWorkerAction` already checks its own
  // count for the same reason.
  // **Not a failure, and nothing was written.** The account is at its active
  // limit, which is something its owner can change; the message says so under
  // the control that would change it.
  if (quotaRejection !== null) {
    const errors: WorkerFieldErrors = {
      status: t(language, "worker.validation.activeLimitReached", {
        limit: (quotaRejection as WorkerQuotaRejection).limit,
      }),
    };

    return {
      status: "error",
      message: summarizeWorkerFormErrors(errors, language),
      values: input,
      errors,
    };
  }

  if (emailSwitchFrom !== null) {
    return emailSwitchRequired(emailSwitchFrom, language, input);
  }

  if (!saved) {
    return {
      status: "error",
      message: t(language, "worker.action.notFound"),
      values: input,
    };
  }

  // The detail and edit pages both render this worker, so revalidating only
  // the dashboard leaves them serving pre-save values. Navigating back to the
  // edit form would then repopulate it from the stale cache, and saving again
  // would write those old values over the new ones.
  revalidatePath("/dashboard/workers");
  // **Home too, because a save can change what it shows.** Its active count
  // moves when a worker's status does, and its activity rows carry the worker's
  // name — a rename would otherwise leave the old one on screen.
  revalidatePath("/dashboard");
  revalidatePath(`/dashboard/workers/${id}`);
  revalidatePath(`/dashboard/workers/${id}/edit`);

  return {
    status: "success",
    message: trialStarted
      ? t(language, "worker.action.savedWithTrial", { name: input.name })
      : t(language, "worker.action.saved", { name: input.name }),
  };
}
