"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { PagePreview } from "@/components/page-preview";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  DISCOVERY_DEFAULT_MAX_RESULTS,
  DISCOVERY_MAX_RESULTS_CEILING,
} from "@/lib/discovery/limits";
import { t, type TranslationKey } from "@/lib/i18n";
import type { EmailEntitlement } from "@/lib/plans";
import { weekdayKeys } from "@/lib/schedule-label";
import {
  workerFieldLimits,
  type WorkerFieldErrors,
  type WorkerFieldName,
} from "@/lib/worker-input";
import {
  isIntervalFrequency,
  monthDays,
  ordinal,
  routineFrequencies,
  routineStatuses,
  weekdays,
  type RoutineFrequency,
  type RoutineKind,
  type RoutineStatus,
} from "@/types";

/**
 * The stored values, as the person choosing one reads them.
 *
 * **The values are the contract and these are not.** `active` stays `active`
 * in the column, in the scheduler's `where`, and in the submitted form; a
 * language decides only what the option says about it.
 *
 * The status words are the dashboard's — a badge and a menu entry that say
 * different things about the same value would be two answers to one question.
 * `manual` borrows `worker.manual` for the same reason.
 */
const statusKeys: Record<RoutineStatus, TranslationKey> = {
  active: "common.status.active",
  paused: "common.status.paused",
  draft: "common.status.draft",
};

/**
 * Exported because the hire form's draft card names a cadence too, and two
 * lists would be two answers to the same question.
 */
export const frequencyKeys: Record<RoutineFrequency, TranslationKey> = {
  manual: "worker.manual",
  daily: "worker.frequency.daily",
  weekly: "worker.frequency.weekly",
  monthly: "worker.frequency.monthly",
  "every-3-hours": "worker.frequency.every3Hours",
  "every-6-hours": "worker.frequency.every6Hours",
};

const statusDescriptionKeys: Record<RoutineStatus, TranslationKey> = {
  draft: "worker.status.draftDescription",
  active: "worker.status.activeDescription",
  paused: "worker.status.pausedDescription",
};

const selectClassName =
  "h-8 w-full rounded-lg border border-input bg-transparent px-2.5 py-1 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 dark:bg-input/30";

/**
 * Nulls are accepted so a rejected submission can be fed straight back in:
 * `readWorkerForm` reports an unrecognised status or frequency as null.
 */
export type WorkerFieldValues = {
  name?: string;
  description?: string;
  prompt?: string;
  websiteUrl?: string;
  /** What a discovery worker searches for, and how many it may recommend. */
  discoveryQuery?: string;
  discoveryMaxResults?: number | null;
  frequency?: RoutineFrequency | null;
  status?: RoutineStatus | null;
  /** `HH:mm`, as an `<input type="time">` carries it. */
  runAt?: string;
  /** 0 (Sunday) to 6 (Saturday), or null for no particular day. */
  runAtWeekday?: number | null;
  /** 1 to 31, or null for no particular day. */
  runAtDay?: number | null;
  /** Whether the owner asked to be emailed. Absent reads as off. */
  emailNotificationsEnabled?: boolean;
  /** What a website worker waits for; empty or absent for none. */
  targetCondition?: string | null;
  /** What the switch showed when the edit form was first opened; see below. */
  emailNotificationsEnabledInitial?: boolean | null;
};

/**
 * The order `WorkerFields` renders these in, which is what makes "the first
 * error" mean the topmost one on screen rather than whichever the validator
 * happened to record first.
 *
 * Kept beside the markup deliberately: reordering the fields without
 * reordering this list would send the user to the wrong one.
 */
/**
 * The one source a discovery worker can be given, submitted rather than chosen.
 *
 * **A constant here rather than a selector on screen.** One provider exists, so
 * there is nothing to decide; the field is still sent because the server reads
 * it and because a second provider should arrive as an option in this list
 * rather than as a new field. **The form does not ask whether it is reachable**
 * — the create action does, and it is the only thing that can answer.
 */
const DISCOVERY_SOURCE = "youtube";

/**
 * What the instruction box is called, which is a different question per kind.
 *
 * A prompt worker's is the whole job. A website worker's runs after a change
 * has been found. A discovery worker's decides which of the things that were
 * found are worth recommending — none of the three is asking for the same
 * thing, and one label for all three would make two of the forms read wrong.
 */
const promptLabelKeys: Record<RoutineKind, TranslationKey> = {
  prompt: "worker.prompt",
  website: "worker.field.changePrompt",
  discovery: "worker.field.discoveryInstruction",
};

const fieldOrder: WorkerFieldName[] = [
  "name",
  "description",
  "websiteUrl",
  "discoveryQuery",
  "prompt",
];

/**
 * Brings the first rejected field into view and focuses it.
 *
 * A toast at the top of the screen says something is wrong; on a form long
 * enough to scroll, it does not say *where*. This closes that gap.
 *
 * Reaches for the element by id rather than threading refs through
 * `WorkerFields`: the ids already exist to tie labels and messages to their
 * inputs, so nothing new has to be managed to find them.
 *
 * A successful submit returns no errors and nothing moves.
 */
export function useScrollToFirstError(errors: WorkerFieldErrors | undefined) {
  useEffect(() => {
    if (!errors) {
      return;
    }

    const field = fieldOrder.find((name) => errors[name]);
    if (!field) {
      return;
    }

    const element = document.getElementById(field);
    if (!element) {
      return;
    }

    const reducedMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;

    // Waiting a frame: the form remounts on submit, and starting a scroll
    // before that layout settles leaves it measuring the old one.
    const frame = requestAnimationFrame(() => {
      // Focus first, and without a scroll of its own — a focus landing
      // mid-animation cancels the scroll and drops the field wherever the
      // browser prefers, usually the very edge of the viewport.
      element.focus({ preventScroll: true });

      element.scrollIntoView({
        block: "center",
        behavior: reducedMotion ? "auto" : "smooth",
      });
    });

    return () => cancelAnimationFrame(frame);
  }, [errors]);
}

/**
 * A text field with its label, character count and error message.
 *
 * The value stays uncontrolled — the form submits through a server action that
 * reads FormData, not component state — so only the *length* is tracked here.
 * Typing updates a number, never the input's value, which keeps IME composition
 * untouched: nothing rewrites the field mid-conversion.
 *
 * The limit comes from `workerFieldLimits`, the same constant
 * `validateWorkerForm` checks against. The counter cannot promise a bound the
 * server does not enforce.
 *
 * There is no `maxLength`: truncating during IME composition drops characters
 * the user has not finished typing. Going over is allowed, shown, and rejected
 * on submit.
 */
function CountedField({
  field,
  label,
  defaultValue,
  placeholder,
  error,
  required,
  multiline,
  rows = 5,
  help,
  hidden,
}: {
  field: WorkerFieldName;
  label: string;
  defaultValue?: string;
  placeholder: string;
  error?: string;
  required?: boolean;
  multiline?: boolean;
  /**
   * How much of a multiline field is visible without scrolling.
   *
   * **A box that has to be scrolled to be understood is a box nobody reads to
   * the end.** A template fills this field with several lines and leaves the
   * last one for the person; at five rows that line sat below the fold, and in
   * the Closed Beta somebody saved a worker without ever seeing it. Ignored
   * when the field is a single-line input.
   */
  rows?: number;
  /**
   * A sentence under the label saying what to put in the box.
   *
   * **Not the placeholder.** A placeholder disappears the moment somebody
   * types, and this has to stay readable while they are writing — which is
   * exactly when they are wondering whether they are doing it right. It is tied
   * to the control through `aria-describedby`, so it is read out with the field
   * rather than skipped past as loose text.
   */
  help?: string;
  /**
   * Kept in the page but out of sight, rather than removed.
   *
   * **An unmounted field forgets what was typed in it.** The address box
   * belongs to one kind of worker, and someone who types an address, looks at
   * the other kind, and comes back should find it still there — unmounting
   * would hand them an empty box and no explanation. `display: none` also takes
   * it out of the accessibility tree, so nothing reads out a field that is not
   * on screen.
   *
   * It is still submitted, which is safe because `readWorkerForm` drops an
   * address on any submission that is not creating a website worker.
   */
  hidden?: boolean;
}) {
  const limit = workerFieldLimits[field];
  const [length, setLength] = useState(defaultValue?.length ?? 0);
  const over = length > limit;

  const countId = `${field}-count`;
  const errorId = `${field}-error`;
  const helpId = `${field}-help`;

  const controlProps = {
    id: field,
    name: field,
    defaultValue,
    placeholder,
    required,
    onChange: (
      event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>,
    ) => setLength(event.target.value.length),
    // Every description is announced, so the reason, the guidance and the
    // count are read together rather than one replacing the others. **The
    // order is the order they are useful in**: what went wrong, then what to
    // do, then how much room is left.
    "aria-describedby": [error ? errorId : null, help ? helpId : null, countId]
      .filter((id) => id !== null)
      .join(" "),
    "aria-invalid": error ? (true as const) : undefined,
  };

  return (
    <div className={hidden ? "hidden" : "grid gap-2"}>
      <div className="flex items-baseline justify-between gap-4">
        <Label htmlFor={field}>{label}</Label>
        <span
          id={countId}
          className={`text-xs tabular-nums ${
            over ? "text-destructive" : "text-muted-foreground"
          }`}
        >
          {length} / {limit}
        </span>
      </div>

      {help ? (
        <p id={helpId} className="text-xs text-muted-foreground">
          {help}
        </p>
      ) : null}

      {multiline ? (
        <Textarea {...controlProps} rows={rows} />
      ) : (
        <Input {...controlProps} />
      )}

      {error ? (
        <p id={errorId} className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/**
 * Every editable field of a worker, shared by the hire and edit forms.
 *
 * Both forms render this rather than their own copy, so a field cannot exist
 * on one and be missing from the other — which is exactly how Description and
 * Schedule ended up creatable but not editable.
 *
 * Values are uncontrolled defaults: the forms submit through a server action,
 * which reads the FormData rather than component state. Messages are supplied
 * by the caller — this component displays validation, it does not perform it.
 */
export function WorkerFields({
  values,
  errors = {},
  kind = "prompt",
  timezone,
  websiteUrlNote,
  language,
  emailEntitlement,
  trackEmailIntent = false,
  pagePreview = false,
}: {
  values: WorkerFieldValues;
  errors?: WorkerFieldErrors;
  /**
   * What the worker being described does, which changes two fields.
   *
   * **Defaulted, so the edit form is unaffected.** A kind cannot be changed
   * after a worker exists, and the edit form neither renders a selector nor
   * submits the field; leaving the default here is what keeps that form
   * rendering exactly as it did.
   */
  kind?: RoutineKind;
  /**
   * Something the caller needs said about changing the address.
   *
   * **Passed in rather than written here, because it is only true in one
   * place.** Editing an address abandons a comparison that already exists;
   * hiring a worker has nothing to abandon, so the same sentence on the create
   * form would describe a consequence that cannot happen. Shown only for a
   * website worker, which is the only kind with an address at all.
   */
  websiteUrlNote?: string;
  /**
   * The zone this worker's schedule will be read in — the account's, as stored.
   *
   * **Required, and shown rather than implied.** "In your timezone" was already
   * here and was not enough: the account starts on UTC and nothing on this form
   * said so, so a time entered as 09:00 by someone reading their own wall clock
   * was stored as 09:00 somewhere else entirely. A worker scheduled that way is
   * wrong by the offset, silently, until somebody works out why it ran at the
   * wrong hour — which is what happened.
   *
   * The identifier is passed in rather than read here: this is a client
   * component, and the zone lives on the account row.
   */
  timezone: string;
  /**
   * The language the labels are written in — the account's, as stored.
   *
   * **Handed down rather than read here**, the same as the zone: this is a
   * client component, and the language lives on the account row. What is typed
   * into these fields is never touched by it. A Japanese form and an English
   * one submit the same values.
   */
  language: string;
  /**
   * Which workers the account's plan lets email, as the server read it.
   *
   * Only `one-worker` changes anything here: the form says so beside the
   * switch, and offers to move email to this worker when the save was refused
   * because another one has it. Omitted means nothing to say.
   */
  emailEntitlement?: EmailEntitlement;
  /**
   * Whether to tell the save what the email switch showed when the form was
   * opened, so an edit can tell a switch the owner moved from one that was
   * changed elsewhere since. The edit form sets it; a new worker has nothing
   * to compare with.
   *
   * **Kept from the first render.** A form shown again after a refused save
   * carries the value it was first opened with, not what was submitted.
   */
  trackEmailIntent?: boolean;
  /**
   * Whether to offer checking the address before saving. The hire form sets
   * it; the edit form leaves it off, so editing renders exactly as before.
   */
  pagePreview?: boolean;
}) {
  // The only controlled field, and only because another one depends on it: a
  // time of day is meaningless for a manual worker, so the select has to be
  // readable while the form is being filled in.
  const [frequency, setFrequency] = useState<RoutineFrequency>(
    values.frequency ?? "manual",
  );
  const interval = isIntervalFrequency(frequency);

  // Controlled for the same reason as frequency: the description below the
  // select has to track whatever is currently chosen, not just what the form
  // was initialised with.
  const [status, setStatus] = useState<RoutineStatus>(
    values.status ?? "draft",
  );

  const website = kind === "website";
  const discovery = kind === "discovery";

  return (
    <>
      <CountedField
        field="name"
        label={t(language, "worker.field.name")}
        required
        defaultValue={values.name}
        placeholder={t(language, "worker.field.namePlaceholder")}
        error={errors.name}
      />

      <CountedField
        field="description"
        label={t(language, "worker.field.description")}
        defaultValue={values.description}
        placeholder={t(language, "worker.field.descriptionPlaceholder")}
        error={errors.description}
      />

      {/* Between the description and the prompt because that is the order the
          worker is read in: what it is called, what it is for, where it looks,
          and then what to do about what it finds. */}
      {/* The example address is not translated: a URL is not language, and
          showing a different one per language would suggest it mattered. */}
      <CountedField
        field="websiteUrl"
        label={t(language, "worker.field.websiteUrl")}
        hidden={!website}
        defaultValue={values.websiteUrl}
        placeholder="https://example.com/news"
        error={errors.websiteUrl}
      />

      {website && websiteUrlNote ? (
        <p className="-mt-4 text-xs text-muted-foreground">{websiteUrlNote}</p>
      ) : null}

      {website && pagePreview ? (
        <PagePreview language={language} urlField="websiteUrl" />
      ) : null}

      {/* **Where a discovery worker looks is not asked.** One provider exists,
          the form has nothing to choose between, and a selector with one option
          is a question with one answer. It is submitted as a hidden value so
          the server receives the same field it will receive when there is a
          second — and the server, not the form, is what decides whether that
          source can be reached. */}
      {discovery ? (
        <input type="hidden" name="discoverySource" value={DISCOVERY_SOURCE} />
      ) : null}

      <CountedField
        field="discoveryQuery"
        label={t(language, "worker.field.discoveryQuery")}
        hidden={!discovery}
        defaultValue={values.discoveryQuery}
        placeholder={t(language, "worker.field.discoveryQueryPlaceholder")}
        help={t(language, "worker.field.discoveryDedupNote")}
        error={errors.discoveryQuery}
      />

      {/* **A number, and the two sentences that keep it honest.** One says the
          list may come back shorter than the number asked for; the other says
          the same creator is only ever represented once. Both describe what the
          run already does — neither is a setting, and neither goes into the
          instruction box, where somebody could delete a rule that would still
          be applied. */}
      {discovery ? (
        <div className="grid gap-2">
          <Label htmlFor="discoveryMaxResults">
            {t(language, "worker.field.discoveryMaxResults")}
          </Label>
          <p
            id="discoveryMaxResults-help"
            className="text-xs text-muted-foreground"
          >
            {t(language, "worker.field.discoveryMaxResultsHelp")}{" "}
            {t(language, "worker.field.discoveryDiversityNote")}
          </p>
          <Input
            id="discoveryMaxResults"
            name="discoveryMaxResults"
            type="number"
            min={1}
            max={DISCOVERY_MAX_RESULTS_CEILING}
            step={1}
            className="max-w-24"
            defaultValue={
              values.discoveryMaxResults ?? DISCOVERY_DEFAULT_MAX_RESULTS
            }
            aria-describedby={
              errors.discoveryMaxResults
                ? "discoveryMaxResults-error discoveryMaxResults-help"
                : "discoveryMaxResults-help"
            }
            aria-invalid={errors.discoveryMaxResults ? true : undefined}
          />
          {errors.discoveryMaxResults ? (
            <p id="discoveryMaxResults-error" className="text-sm text-destructive">
              {errors.discoveryMaxResults}
            </p>
          ) : null}
        </div>
      ) : null}

      {/* **The prompt means something different for each kind**, so it is asked
          for differently. A prompt worker's prompt is the whole job. A website
          worker's runs only after a change has been found, with the old and new
          text already in front of the model — asking for "instructions sent on
          every run" there would invite a description of the page rather than of
          what to do about it.

          **Only one of them is a box somebody has to finish.** A prompt
          worker's holds the whole job, and a template puts several lines in it
          with the person's own part last — so it gets the taller box and the
          note saying where that part goes. A website worker's is already
          complete, and telling its owner to add their own details at the end
          would be advice about a field that has none to add. */}
      <CountedField
        field="prompt"
        label={t(language, promptLabelKeys[kind])}
        multiline
        rows={kind === "prompt" ? 10 : 5}
        help={
          kind === "prompt"
            ? t(language, "worker.field.promptHelp")
            : discovery
              ? t(language, "worker.field.discoveryInstructionHelp")
              : undefined
        }
        defaultValue={values.prompt}
        placeholder={t(
          language,
          website
            ? "worker.field.changePromptPlaceholder"
            : "worker.field.promptPlaceholder",
        )}
        error={errors.prompt}
      />

      {/* **Optional, and only for a website worker.** Empty keeps the worker
          telling every change, exactly as before; filled, only a change the
          model judges to match it is emailed. */}
      {website ? (
        <CountedField
          field="targetCondition"
          label={t(language, "worker.field.targetCondition")}
          multiline
          rows={2}
          help={t(language, "worker.field.targetConditionNote")}
          defaultValue={values.targetCondition ?? ""}
          placeholder={t(language, "worker.field.targetConditionPlaceholder")}
          error={errors.targetCondition}
        />
      ) : null}

      {/* Only where a worker is being hired: a condition written now makes the
          first check judge the page as it is, and that costs AI processing.
          An existing worker keeps the behaviour it was hired with. */}
      {website && pagePreview ? (
        <p className="-mt-4 text-xs text-muted-foreground">
          {t(language, "condition.create.note")}
        </p>
      ) : null}

      <div className="grid gap-2">
        <Label htmlFor="frequency">
          {t(language, "worker.field.frequency")}
        </Label>
        <select
          id="frequency"
          name="frequency"
          value={frequency}
          onChange={(event) =>
            setFrequency(event.target.value as RoutineFrequency)
          }
          className={selectClassName}
        >
          {routineFrequencies.map((option) => (
            <option key={option} value={option}>
              {t(language, frequencyKeys[option])}
            </option>
          ))}
        </select>
        {/* **A website worker's checks are free; its changes are not.** Said
            for that kind only: a prompt worker spends on every run, so the
            same sentence there would be false. */}
        {website ? (
          <p className="text-xs text-muted-foreground">
            {t(language, "worker.field.frequencyAllowanceNote")}
          </p>
        ) : null}
        {errors.frequency ? (
          <p id="frequency-error" className="text-sm text-destructive">
            {errors.frequency}
          </p>
        ) : null}
      </div>

      {/* Only a weekly worker has a week to place a day in. Rendering these
          conditionally also keeps them out of the submission: a manual worker
          sends no time, which is what the action stores. */}
      {frequency === "weekly" ? (
        <div className="grid gap-2">
          <Label htmlFor="runAtWeekday">
            {t(language, "worker.field.weekday")}
          </Label>
          <select
            id="runAtWeekday"
            name="runAtWeekday"
            defaultValue={values.runAtWeekday ?? ""}
            className={selectClassName}
          >
            <option value="">
              {t(language, "worker.field.sameWeekday")}
            </option>
            {weekdays.map((day) => (
              <option key={day.value} value={day.value}>
                {t(language, weekdayKeys[day.value])}
              </option>
            ))}
          </select>
        </div>
      ) : null}

      {frequency === "monthly" ? (
        <div className="grid gap-2">
          <Label htmlFor="runAtDay">
            {t(language, "worker.field.monthDay")}
          </Label>
          <select
            id="runAtDay"
            name="runAtDay"
            defaultValue={values.runAtDay ?? ""}
            className={selectClassName}
          >
            <option value="">
              {t(language, "worker.field.sameMonthDay")}
            </option>
            {/* Both forms of the date go out and each language takes the one
                it needs: "the 3rd" is an English rule. */}
            {monthDays.map((day) => (
              <option key={day} value={day}>
                {t(language, "worker.field.monthDayOption", {
                  ordinal: ordinal(day),
                  day,
                })}
              </option>
            ))}
          </select>
          <p className="text-xs text-muted-foreground">
            {t(language, "worker.field.monthDayNote")}
          </p>
        </div>
      ) : null}

      {frequency !== "manual" ? (
        <div className="grid gap-2">
          {/* For an interval the time is where counting starts, not the one
              time of day it runs, and it has no empty-means-now fallback. */}
          <Label htmlFor="runAt">
            {t(language, interval ? "worker.field.intervalRunAt" : "worker.field.runAt")}
          </Label>
          <Input
            id="runAt"
            name="runAt"
            type="time"
            defaultValue={values.runAt}
            className="w-40"
            aria-invalid={errors.runAt ? true : undefined}
            aria-describedby={errors.runAt ? "runAt-error" : undefined}
          />
          {interval ? (
            <p className="text-xs text-muted-foreground">
              {t(language, "worker.field.intervalNote")}
            </p>
          ) : null}
          {errors.runAt ? (
            <p id="runAt-error" className="text-sm text-destructive">
              {errors.runAt}
            </p>
          ) : null}
          {/* **The zone was already named here; what was missing is where to
              change it.** The sentence states the account's current zone as a
              fact — it does not say the zone is unset, because a new account is
              on UTC by the column's default and the database cannot tell that
              apart from somebody choosing UTC deliberately.

              Only a worker on a cadence gets this. A manual worker has no time
              of day for a zone to interpret, and the whole block is already
              inside that condition. */}
          <p className="text-xs text-muted-foreground">
            {t(
              language,
              interval ? "worker.field.intervalTimezoneNote" : "worker.field.timezoneNote",
              { timezone },
            )}{" "}
            <Link
              href="/dashboard/settings"
              className="underline underline-offset-4 hover:text-foreground"
            >
              {t(language, "worker.field.timezoneSettingsLink")}
            </Link>
          </p>
        </div>
      ) : null}

      {/* **After the schedule and before the status**, which is the order the
          worker is read in: what it does, when it does it, whether to be told
          about it, and then whether it is on at all.

          **The description depends on the kind, because the event does.** A
          website worker emails when the page moves — not on every check — and a
          prompt worker emails when its run finishes; one sentence for both
          would be vague about the half that matters. The failure line is shared
          and does not mention the one failure that is not notified, which is a
          decision about AutoOps' own politeness rather than anything set
          here. */}
      <EmailNotificationField
        language={language}
        values={values}
        errors={errors}
        emailEntitlement={emailEntitlement}
        trackEmailIntent={trackEmailIntent}
        website={website}
      />

      <div className="grid gap-2">
        <Label htmlFor="status">{t(language, "common.statusLabel")}</Label>
        <select
          id="status"
          name="status"
          value={status}
          onChange={(event) => setStatus(event.target.value as RoutineStatus)}
          className={selectClassName}
        >
          {routineStatuses.map((option) => (
            <option key={option} value={option}>
              {t(language, statusKeys[option])}
            </option>
          ))}
        </select>
        <p className="text-xs text-muted-foreground">
          {t(language, statusDescriptionKeys[status])}
        </p>
        {/* The account's active-worker limit is the one rule this control can
            break, and the message belongs next to the choice that broke it. */}
        {errors.status ? (
          <p id="status-error" className="text-sm text-destructive">
            {errors.status}
          </p>
        ) : null}
      </div>
    </>
  );
}

/**
 * Whether to be emailed, with what that means for this kind and this plan.
 *
 * **Shared by every form that hires or edits a worker**, so the switch, its
 * description, the one-worker note and the confirmation a refusal asks for are
 * the same wherever they appear. A form may name the switch in its own words;
 * what it submits does not change.
 */
export function EmailNotificationField({
  language,
  values,
  errors = {},
  emailEntitlement,
  trackEmailIntent = false,
  website,
  label,
}: {
  language: string;
  values: WorkerFieldValues;
  errors?: WorkerFieldErrors;
  emailEntitlement?: EmailEntitlement;
  trackEmailIntent?: boolean;
  website: boolean;
  label?: string;
}) {
  return (
      <div className="grid gap-2">
        <div className="flex items-center gap-2">
          {trackEmailIntent ? (
            <input
              type="hidden"
              name="emailNotificationsEnabledInitial"
              value={String(
                values.emailNotificationsEnabledInitial ??
                  values.emailNotificationsEnabled ??
                  false,
              )}
            />
          ) : null}
          <input
            id="emailNotificationsEnabled"
            name="emailNotificationsEnabled"
            type="checkbox"
            defaultChecked={values.emailNotificationsEnabled ?? false}
            className="size-4 rounded border-input accent-primary"
          />
          <Label htmlFor="emailNotificationsEnabled">
            {label ?? t(language, "worker.field.emailNotifications")}
          </Label>
        </div>
        <p className="text-xs text-muted-foreground">
          {t(
            language,
            website
              ? "worker.field.emailNotificationsWebsite"
              : "worker.field.emailNotificationsPrompt",
          )}{" "}
          {t(language, "worker.field.emailNotificationsFailure")}
        </p>
        {emailEntitlement === "one-worker" ? (
          <p className="text-xs text-muted-foreground">
            {t(language, "worker.field.emailOneWorker")}
          </p>
        ) : null}
        {/* **Only after a refusal that named the worker that has email now.**
            Ticking this is the owner's explicit yes to moving it; nothing is
            switched without it. */}
        {errors.emailNotificationsEnabled ? (
          <>
            <p id="emailNotificationsEnabled-error" className="text-sm text-destructive">
              {errors.emailNotificationsEnabled}
            </p>
            <div className="flex items-center gap-2">
              <input
                id="emailSwitchConfirmed"
                name="emailSwitchConfirmed"
                type="checkbox"
                className="size-4 rounded border-input accent-primary"
              />
              <Label htmlFor="emailSwitchConfirmed">
                {t(language, "worker.field.emailSwitchConfirm")}
              </Label>
            </div>
          </>
        ) : null}
      </div>
  );
}
