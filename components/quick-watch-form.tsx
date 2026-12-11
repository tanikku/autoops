"use client";

import { useActionState, useState } from "react";
import { useFormStatus } from "react-dom";
import {
  createRoutineAction,
  type CreateRoutineState,
} from "@/app/dashboard/new/actions";
import { useActionResult } from "@/components/notification/use-action-result";
import { PagePreview } from "@/components/page-preview";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { EmailNotificationField, frequencyKeys } from "@/components/worker-fields";
import { t, type TranslationKey } from "@/lib/i18n";
import type { EmailEntitlement } from "@/lib/plans";
import { minutesToTimeValue, workerFieldLimits } from "@/lib/worker-input";
import { watchTemplateFrequencies } from "@/lib/worker-template-compiler";
import { isIntervalFrequency, type RoutineFrequency } from "@/types";

/**
 * Quick Web Monitoring: a page and the words for when to be told — and the
 * worker is on.
 *
 * **The same action as every other hire.** What this form fills in for the
 * person — the kind, a name from the page's host, a fixed instruction and the
 * six-hourly cadence watch templates already use — goes through
 * `createRoutineAction` like any other submission, so validation, the active
 * limit, the email entitlement and the start of a trial all behave exactly as
 * they do elsewhere. None of it is trusted for being filled in here.
 *
 * **Nothing here asks a model anything.** The first check records the page;
 * changes after that are judged against the condition, as for any website
 * worker with one. The form says so before it is sent.
 */

const selectClassName =
  "h-8 w-full rounded-lg border border-input bg-transparent px-2.5 py-1 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 dark:bg-input/30";

const DEFAULT_RUN_AT = "09:00";
/** The cadence watch templates already default to. */
const DEFAULT_FREQUENCY: RoutineFrequency = watchTemplateFrequencies[0];

/** Examples of wording. Choosing one fills an empty box and never replaces what was typed. */
export const QUICK_WATCH_EXAMPLES: readonly TranslationKey[] = [
  "quick.example.restock",
  "quick.example.price",
  "quick.example.jobs",
  "quick.example.hotel",
];

/**
 * The name a quick watch gets when the person gives none: the page's host.
 *
 * **Never throws.** An address that does not parse names the worker after what
 * was typed instead, and the action's own URL check says what is wrong with it.
 * Kept within the name's limit by shortening the host, not the words around it.
 */
export function quickWatchName(rawUrl: string, language: string): string {
  const typed = rawUrl.trim();
  let host = "";
  try {
    host = new URL(typed).hostname;
  } catch {
    host = "";
  }
  const label = host || typed;
  if (label === "") {
    return "";
  }

  const room = workerFieldLimits.name - t(language, "quick.defaultName", { hostname: "" }).length;
  return t(language, "quick.defaultName", { hostname: label.slice(0, Math.max(1, room)) });
}

function FieldError({ id, message }: { id: string; message?: string }) {
  return message ? (
    <p id={id} className="text-sm text-destructive">
      {message}
    </p>
  ) : null;
}

function SubmitButtons({ language }: { language: string }) {
  const { pending } = useFormStatus();

  return (
    // **Draft first in the document, start first on screen.** Pressing Enter in
    // a field submits with the first button, and that must not be the one that
    // switches a worker on — and may start a trial.
    <div className="flex flex-row-reverse flex-wrap justify-end gap-2">
      <Button type="submit" name="status" value="draft" variant="outline" disabled={pending}>
        {t(language, "template.common.saveDraft")}
      </Button>
      <Button type="submit" name="status" value="active" disabled={pending}>
        {t(language, pending ? "common.saving" : "quick.start")}
      </Button>
    </div>
  );
}

export function QuickWatchForm({
  timezone,
  language,
  emailEntitlement,
  trialNote,
}: {
  timezone: string;
  language: string;
  emailEntitlement?: EmailEntitlement;
  /** What starting the first worker does to the trial, said before the start button. */
  trialNote?: string | null;
}) {
  const [state, formAction] = useActionState<CreateRoutineState, FormData>(
    createRoutineAction,
    null,
  );
  const [attempt, setAttempt] = useState(0);
  useActionResult(state, { redirectTo: "/dashboard/workers" });

  const sent = state?.values;
  const errors = state?.errors ?? {};
  const [condition, setCondition] = useState(sent?.targetCondition ?? "");
  const [conditionMissing, setConditionMissing] = useState(false);
  const offered = watchTemplateFrequencies as readonly RoutineFrequency[];
  const [frequency, setFrequency] = useState<RoutineFrequency>(
    sent?.frequency && offered.includes(sent.frequency) ? sent.frequency : DEFAULT_FREQUENCY,
  );
  const interval = isIntervalFrequency(frequency);
  // A name the form made up is not sent back as if the person had typed it.
  const sentName =
    sent?.name && sent.name !== quickWatchName(sent.websiteUrl ?? "", language) ? sent.name : "";
  const advancedError = Boolean(errors.name || errors.frequency || errors.runAt);

  return (
    <section className="mt-8 max-w-2xl rounded-xl border border-border p-5 sm:p-6" data-quick-watch>
      <h2 className="text-lg font-medium tracking-tight">{t(language, "quick.heading")}</h2>
      <p className="mt-1 text-sm text-muted-foreground">{t(language, "quick.description")}</p>

      <form
        // Remounting puts what was sent back into the fields after a refusal.
        key={attempt}
        action={(formData) => {
          if (condition.trim() === "") {
            setConditionMissing(true);
            return;
          }
          if (String(formData.get("name") ?? "").trim() === "") {
            formData.set("name", quickWatchName(String(formData.get("websiteUrl") ?? ""), language));
          }
          setConditionMissing(false);
          setAttempt((count) => count + 1);
          formAction(formData);
        }}
        className="group/quick mt-5 flex flex-col gap-5"
      >
        <input type="hidden" name="kind" value="website" />
        <input type="hidden" name="prompt" value={t(language, "quick.instruction")} />

        <div className="grid gap-2">
          <Label htmlFor="quick-websiteUrl">{t(language, "quick.field.url")}</Label>
          <Input
            id="quick-websiteUrl"
            name="websiteUrl"
            type="url"
            required
            maxLength={workerFieldLimits.websiteUrl}
            defaultValue={sent?.websiteUrl ?? ""}
            placeholder="https://"
            aria-invalid={errors.websiteUrl ? true : undefined}
          />
          <FieldError id="quick-websiteUrl-error" message={errors.websiteUrl} />
        </div>

        <div className="grid gap-2">
          <Label htmlFor="quick-targetCondition">{t(language, "quick.field.condition")}</Label>
          <Textarea
            id="quick-targetCondition"
            name="targetCondition"
            rows={2}
            required
            maxLength={workerFieldLimits.targetCondition}
            value={condition}
            onChange={(event) => {
              setCondition(event.target.value);
              if (event.target.value.trim() !== "") setConditionMissing(false);
            }}
            aria-invalid={errors.targetCondition || conditionMissing ? true : undefined}
          />
          <div className="flex flex-wrap gap-2" aria-label={t(language, "quick.examples.label")}>
            {QUICK_WATCH_EXAMPLES.map((key) => (
              <Button
                key={key}
                type="button"
                variant="outline"
                size="sm"
                // Fills an empty box only: what was typed is never replaced.
                disabled={condition.trim() !== ""}
                onClick={() => setCondition(t(language, key))}
              >
                {t(language, key)}
              </Button>
            ))}
          </div>
          <p className="text-xs text-muted-foreground">{t(language, "quick.examples.note")}</p>
          <FieldError
            id="quick-targetCondition-error"
            message={
              errors.targetCondition ??
              (conditionMissing ? t(language, "quick.conditionRequired") : undefined)
            }
          />
        </div>

        <PagePreview language={language} urlField="websiteUrl" />

        <p className="text-sm text-muted-foreground" data-quick-frequency>
          {t(language, "quick.frequencySummary", {
            frequency: t(language, frequencyKeys[frequency]),
          })}
        </p>

        <details className="rounded-lg border border-border p-3" open={advancedError || undefined}>
          <summary className="cursor-pointer text-sm font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
            {t(language, "quick.advanced")}
          </summary>
          <div className="mt-4 flex flex-col gap-4">
            <div className="grid gap-2">
              <Label htmlFor="quick-name">{t(language, "template.field.name")}</Label>
              <Input
                id="quick-name"
                name="name"
                maxLength={workerFieldLimits.name}
                defaultValue={sentName}
              />
              <p className="text-xs text-muted-foreground">{t(language, "quick.nameHelp")}</p>
              <FieldError id="quick-name-error" message={errors.name} />
            </div>

            <div className="grid gap-2">
              <Label htmlFor="quick-frequency">{t(language, "worker.field.frequency")}</Label>
              <select
                id="quick-frequency"
                name="frequency"
                value={frequency}
                onChange={(event) => setFrequency(event.target.value as RoutineFrequency)}
                className={selectClassName}
              >
                {watchTemplateFrequencies.map((option) => (
                  <option key={option} value={option}>
                    {t(language, frequencyKeys[option])}
                  </option>
                ))}
              </select>
              <p className="text-xs text-muted-foreground">
                {t(language, "worker.field.frequencyAllowanceNote")}
              </p>
              <FieldError id="quick-frequency-error" message={errors.frequency} />
            </div>

            <div className="grid gap-2">
              <Label htmlFor="quick-runAt">
                {t(language, interval ? "worker.field.intervalRunAt" : "worker.field.runAt")}
              </Label>
              <Input
                id="quick-runAt"
                name="runAt"
                type="time"
                required={interval}
                defaultValue={minutesToTimeValue(sent?.runAtMinutes ?? null) ?? DEFAULT_RUN_AT}
                className="w-40"
                aria-invalid={errors.runAt ? true : undefined}
              />
              {interval ? (
                <p className="text-xs text-muted-foreground">
                  {t(language, "worker.field.intervalNote")}
                </p>
              ) : null}
              <p className="text-xs text-muted-foreground">
                {t(
                  language,
                  interval ? "worker.field.intervalTimezoneNote" : "worker.field.timezoneNote",
                  { timezone },
                )}
              </p>
              <FieldError id="quick-runAt-error" message={errors.runAt} />
            </div>
          </div>
        </details>

        <div className="grid gap-2">
          <EmailNotificationField
            language={language}
            values={{ emailNotificationsEnabled: sent?.emailNotificationsEnabled ?? false }}
            errors={errors}
            emailEntitlement={emailEntitlement}
            website
            label={t(language, "template.common.emailLabel")}
          />
          <p className="text-xs text-muted-foreground">{t(language, "quick.emailNote")}</p>
        </div>

        <div className="grid gap-1 rounded-lg bg-muted/40 p-3 text-sm text-muted-foreground" data-quick-first-run>
          <p>{t(language, "quick.firstRun")}</p>
          <p>{t(language, "quick.firstRunNote")}</p>
          <p>{t(language, "quick.firstRunManual")}</p>
        </div>

        <FieldError id="quick-status-error" message={errors.status} />
        {trialNote ? <p className="text-sm text-muted-foreground">{trialNote}</p> : null}
        {/* **The checkbox is the state; CSS reads it.** A copy in React could
            disagree with what the form is about to submit. */}
        <div className="text-sm" data-quick-email-summary>
          <p className="group-has-[#emailNotificationsEnabled:checked]/quick:hidden">
            <span className="font-medium">{t(language, "quick.email.off")}</span>{" "}
            <span className="text-muted-foreground">{t(language, "quick.email.offNote")}</span>
          </p>
          <p className="hidden group-has-[#emailNotificationsEnabled:checked]/quick:block">
            <span className="font-medium">{t(language, "quick.email.on")}</span>{" "}
            <span className="text-muted-foreground">{t(language, "quick.email.onNote")}</span>
          </p>
        </div>

        <SubmitButtons language={language} />
      </form>
    </section>
  );
}
