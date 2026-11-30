"use client";

import Link from "next/link";
import type { EmailEntitlement } from "@/lib/plans";
import { useActionState, useState } from "react";
import { useFormStatus } from "react-dom";
import {
  createRoutineAction,
  generateWorkerDraftAction,
  type CreateRoutineState,
  type WorkerDraftState,
} from "@/app/dashboard/new/actions";
import { useActionResult } from "@/components/notification/use-action-result";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import {
  injectDraft,
  injectionToken,
  injectTemplate,
  type InjectedValues,
} from "@/components/worker-draft-form";
import {
  frequencyKeys,
  useScrollToFirstError,
  WorkerFields,
} from "@/components/worker-fields";
import type { WorkerDraft } from "@/lib/ai/worker-draft";
import { t, type TranslationKey } from "@/lib/i18n";
import { minutesToTimeValue } from "@/lib/worker-input";
import {
  templatesOfKind,
  type WorkerTemplate,
  workerTemplates,
} from "@/lib/worker-templates";
import { isRoutineStatus, type RoutineKind, type RoutineStatus } from "@/types";

/**
 * The three kinds, as the person choosing one reads them.
 *
 * Wording rather than jargon: `website` is the stored value, "Watch a page" is
 * the thing being decided. The second line says what each one needs from them,
 * because that is the difference that matters while filling the form in.
 *
 * **None of them names a provider.** "Find recommendations" is what somebody
 * wants; YouTube is what this version asks to get it. Putting the service in
 * the option would make adding a second one a rename of the feature — and would
 * describe the product by its current implementation.
 */
const kindOptions: {
  value: RoutineKind;
  label: TranslationKey;
  description: TranslationKey;
}[] = [
  {
    value: "prompt",
    label: "worker.kind.promptOption",
    description: "worker.kind.promptOptionDescription",
  },
  {
    value: "website",
    label: "worker.kind.websiteOption",
    description: "worker.kind.websiteOptionDescription",
  },
  {
    value: "discovery",
    label: "worker.kind.discoveryOption",
    description: "worker.kind.discoveryOptionDescription",
  },
];

/**
 * The two groups the examples are offered in, and the order they appear in.
 *
 * **Watching a page comes first.** It is the thing AutoOps does that nobody
 * wants to do by hand every morning, and it is what the Closed Beta is trying
 * to learn about. The prompt group follows rather than disappearing: which one
 * gets used is itself the question being asked.
 *
 * **A heading and a kind, and nothing else.** Grouping is a list rendered twice
 * under two headings — there is no group registry, no per-group behaviour, and
 * nothing a new template would have to be described in twice.
 */
const templateGroups: { kind: RoutineKind; heading: TranslationKey }[] = [
  { kind: "website", heading: "template.group.website" },
  { kind: "discovery", heading: "template.group.discovery" },
  { kind: "prompt", heading: "template.group.prompt" },
];

/**
 * Ties the kind radios to the form they belong to.
 *
 * They sit above it — the choice comes before the fields it changes — and the
 * `form` attribute is what makes a control outside a form submit with it, so
 * the layout does not have to be decided by the markup nesting.
 */
const FORM_ID = "hire-worker";

function SaveButton({ language }: { language: string }) {
  const { pending } = useFormStatus();

  return (
    <Button type="submit" disabled={pending}>
      {t(language, pending ? "common.saving" : "common.save")}
    </Button>
  );
}

export function RoutineForm({
  timezone,
  language,
  emailEntitlement,
  mode = "free",
  initialTemplateId,
}: {
  timezone: string;
  /**
   * The language this form is written in — the account's, as stored.
   *
   * **It reaches the labels and stops there.** What a draft came back as, what
   * a template puts in the fields, and what anybody types are the person's own
   * material: none of it is looked up here, and switching language leaves every
   * one of them exactly as it was.
   */
  language: string;
  /** Which workers the plan lets email, for the email switch to explain. */
  emailEntitlement?: EmailEntitlement;
  /**
   * `free` is the whole form: the draft, the kind, the examples and the fields.
   * A kind is the same fields for that kind and nothing above them — the
   * purpose was already chosen, so there is no kind left to ask about.
   */
  mode?: "free" | RoutineKind;
  /**
   * An existing example to start from, applied exactly as choosing it from the
   * list would: it fills the fields and nothing more — no request is made.
   */
  initialTemplateId?: string;
}) {
  const initialTemplate =
    workerTemplates.find((item) => item.id === initialTemplateId) ?? null;
  const [state, formAction] = useActionState<CreateRoutineState, FormData>(
    createRoutineAction,
    null,
  );
  const [template, setTemplate] = useState<WorkerTemplate | null>(initialTemplate);

  // **Held here rather than left to the form, because two things read it**: the
  // fields, which show an address box for one kind and not the other, and the
  // template list, which has nothing to offer the other kind.
  //
  // **It survives a rejected submission** — the form below remounts on every
  // submit, and state out here is what keeps a returning error from quietly
  // putting the form back to the kind nobody chose.
  //
  // Deliberately not part of the form's `key`: switching kind should change
  // which fields are on screen, not empty the ones already filled in.
  const [kind, setKind] = useState<RoutineKind>(
    mode === "free" ? (initialTemplate?.kind ?? "prompt") : mode,
  );

  // **One box, whatever filled it.** A template and an applied draft both want
  // the same fields, so they share the state that holds them: applying either
  // replaces the other, and "the last one wins" needs no rule of its own.
  // Submitting clears it so the action's result takes over.
  const [injected, setInjected] = useState<InjectedValues | null>(() =>
    initialTemplate
      ? injectTemplate(initialTemplate, language, injectionToken("template", 0))
      : null,
  );

  // What separates one application from the next. Applying the same template
  // twice has to fill the fields twice, and a token built from its id alone
  // would leave the second press changing nothing.
  const [injections, setInjections] = useState(initialTemplate ? 1 : 0);

  // Bumped on every submit so the form remounts with the result. `defaultValue`
  // is read once at initialisation; feeding rejected input back through it on
  // a re-render changes it after the fact, which Base UI rejects.
  const [attempt, setAttempt] = useState(0);

  // **Drafting is a second action on the same page**, with its own pending
  // state and its own result. It is deliberately not passed to
  // `useActionResult`: that raises a toast for every result and navigates on
  // success, and a draft neither travels nor is finished.
  const [draftState, generateDraft, drafting] = useActionState<
    WorkerDraftState,
    FormData
  >(generateWorkerDraftAction, null);

  // Messages belong to the values that produced them: filling the fields from
  // somewhere else replaces those values, so the messages go with them — and so
  // does the jump to the field they pointed at.
  const visibleErrors = injected ? undefined : state?.errors;

  // Saving a worker returns to the list of them, which moved to its own route
  // when `/dashboard` became the home screen.
  useActionResult(state, { redirectTo: "/dashboard/workers" });
  useScrollToFirstError(visibleErrors);

  /**
   * The status the form is showing right now.
   *
   * **Read from the form rather than held up here.** The fields are
   * uncontrolled and the status select owns its own state; lifting it out to
   * survive one button would turn a form that submits what it shows into a
   * form that shows what this component remembers. The ids already exist to tie
   * labels to inputs — `useScrollToFirstError` reaches for them the same way.
   *
   * Undefined when the form is not there to ask, which leaves the field on its
   * own default.
   */
  function currentStatus(): RoutineStatus | undefined {
    const form = document.getElementById(FORM_ID);

    if (!(form instanceof HTMLFormElement)) {
      return undefined;
    }

    const value = String(new FormData(form).get("status") ?? "");
    return isRoutineStatus(value) ? value : undefined;
  }

  function apply(next: InjectedValues) {
    setInjected(next);
    setInjections((count) => count + 1);
  }

  /**
   * Puts a template into the fields.
   *
   * **The kind follows the template**, the same way it follows a draft. A
   * template is now an example of one of two different things, and the fields
   * it fills depend on which — a watcher needs the address box on screen, and
   * a prompt worker must not have one. Setting it here is what makes choosing
   * an example a single press rather than a press and a correction.
   */
  function selectTemplate(item: WorkerTemplate) {
    setTemplate(item);
    setKind(item.kind);
    apply(
      injectTemplate(item, language, injectionToken("template", injections)),
    );
  }

  /**
   * Puts a draft into the fields, when the person says so.
   *
   * **Never on arrival.** Drafting takes seconds, and in those seconds somebody
   * may have typed. Applying what came back the moment it lands would overwrite
   * work that was in progress, so the write happens on a press instead: the
   * generation and the change to the form are two separate acts.
   *
   * The kind follows the draft because the fields depend on it — and the
   * selector stays where it is, so a wrong classification is one click from
   * being corrected.
   */
  function applyDraft(draft: WorkerDraft) {
    setTemplate(null);
    setKind(draft.kind);
    apply(injectDraft(draft, currentStatus(), injectionToken("draft", injections)));
  }

  return (
    <>
      {mode === "free" ? (
        <>
        {/* **The first thing on the page, and the only optional one.** Describing
            the job in a sentence is the shortest route to a worker; the kind
            selector, the templates and the form below are all still here for
            somebody who would rather fill them in. It sits above the kind
            selector because the draft decides the kind — asking first and then
            answering would be the wrong way round. */}
        <section className="mt-8 max-w-2xl">
          <h2 className="text-lg font-medium tracking-tight">
            {t(language, "worker.create.draftHeading")}
          </h2>

          <form action={generateDraft} className="mt-4 flex flex-col gap-3">
            <Textarea
              id="request"
              name="request"
              rows={3}
              placeholder={t(language, "worker.create.draftPlaceholder")}
              aria-describedby="request-result"
            />

            <div>
              <Button type="submit" variant="outline" disabled={drafting}>
                {t(
                  language,
                  drafting
                    ? "worker.create.drafting"
                    : "worker.create.createDraft",
                )}
              </Button>
            </div>
          </form>

          {/* **What came back, where it was asked for.** A toast would carry the
              answer away while the person was still reading it, and two of the
              three answers are things to read rather than things that went
              wrong. */}
          <div id="request-result" aria-live="polite">
            {draftState?.status === "supported" ? (
              <Card size="sm" className="mt-4">
                <CardHeader>
                  <CardTitle>{draftState.draft.name}</CardTitle>
                  {/* **The name above is the model's and is never looked
                      up.** So is the address below: what is translated here is
                      the sentence around them.

                      **The cadence is a stored value and is looked up**, which
                      is the difference. `weekly` is what the draft carries, what
                      the form receives and what the column holds; the card says
                      what that value is called, in the same words the frequency
                      select uses. Showing the value itself put `weekly` on a
                      Japanese screen. */}
                  <CardDescription>
                    {t(language, "worker.create.draftSummary", {
                      what:
                        draftState.draft.kind === "website"
                          ? t(language, "worker.create.draftWatches", {
                              url: draftState.draft.websiteUrl,
                            })
                          : t(language, "worker.create.draftSendsPrompt"),
                      cadence:
                        draftState.draft.frequency === "manual"
                          ? t(language, "worker.create.draftManual")
                          : t(language, frequencyKeys[draftState.draft.frequency]),
                    })}
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => applyDraft(draftState.draft)}
                  >
                    {t(language, "worker.create.applyToForm")}
                  </Button>
                </CardContent>
              </Card>
            ) : null}

            {/* Neither of these is a failure: one is work AutoOps cannot do yet,
                the other is a question. Both read as information rather than as
                something broken. */}
            {draftState?.status === "unsupported" ? (
              <p className="mt-4 text-sm text-muted-foreground">
                {draftState.reason}
              </p>
            ) : null}

            {draftState?.status === "needs_input" ? (
              <p className="mt-4 text-sm text-muted-foreground">
                {draftState.message}
              </p>
            ) : null}

            {draftState?.status === "error" ? (
              <p className="mt-4 text-sm text-destructive">{draftState.message}</p>
            ) : null}
          </div>
        </section>

        <section className="mt-8 max-w-2xl">
          <h2 className="text-lg font-medium tracking-tight">
            {t(language, "worker.create.kindHeading")}
          </h2>

          <div className="mt-4 grid gap-3 sm:grid-cols-3">
            {kindOptions.map((option) => (
              <label key={option.value} className="cursor-pointer">
                <input
                  type="radio"
                  name="kind"
                  form={FORM_ID}
                  value={option.value}
                  checked={kind === option.value}
                  onChange={() => setKind(option.value)}
                  className="peer sr-only"
                />
                <Card
                  size="sm"
                  className="h-full peer-focus-visible:ring-3 peer-focus-visible:ring-ring/50 peer-checked:ring-2 peer-checked:ring-primary"
                >
                  <CardHeader>
                    <CardTitle>{t(language, option.label)}</CardTitle>
                    <CardDescription>
                      {t(language, option.description)}
                    </CardDescription>
                  </CardHeader>
                </Card>
              </label>
            ))}
          </div>
        </section>

        {/* **Both kinds have examples now, so the list is always on screen.** It
            used to be hidden whenever the website kind was chosen, because every
            template was a prompt worker and offering one there would have been
            offering the wrong thing. What replaced that is a `kind` on the
            template itself: the list is grouped by it, and choosing one sets it.

            **Two headed groups, and nothing more than that.** They are the same
            card in the same grid under a heading — no new component, no registry,
            and no shape a future template has to be described in twice. */}
        <section className="mt-8 max-w-2xl">
          <h2 className="text-lg font-medium tracking-tight">
            {t(language, "worker.create.templatesHeading")}
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {t(language, "worker.create.templatesHelp")}
          </p>

          {templateGroups.map((group) => (
            <div key={group.kind} className="mt-6">
              <h3 className="text-sm font-medium text-muted-foreground">
                {t(language, group.heading)}
              </h3>

              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                {templatesOfKind(group.kind).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={template?.id === item.id}
                    onClick={() => selectTemplate(item)}
                    className="rounded-xl text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                  >
                    <Card
                      size="sm"
                      className={
                        template?.id === item.id
                          ? "h-full ring-2 ring-primary"
                          : "h-full"
                      }
                    >
                      <CardHeader>
                        {/* Both are the dictionary's now. What stays untranslated
                            is whatever is typed in after one is applied. */}
                        <CardTitle>{t(language, item.nameKey)}</CardTitle>
                        <CardDescription>
                          {t(language, item.descriptionKey)}
                        </CardDescription>
                      </CardHeader>
                    </Card>
                  </button>
                ))}
              </div>
            </div>
          ))}
        </section>
        </>
      ) : null}

      <form
        id={FORM_ID}
        // Remounting applies the selected template's values to the fields while
        // leaving every one of them editable.
        key={`${injected?.token ?? "blank"}-${attempt}`}
        action={(formData) => {
          setInjected(null);
          setAttempt((count) => count + 1);
          formAction(formData);
        }}
        className="mt-8 flex max-w-2xl flex-col gap-6"
      >
        {mode !== "free" ? <input type="hidden" name="kind" value={mode} /> : null}
        {/* **`websiteUrlNote` is the same slot the edit form uses, saying the
            other half of the story.** Both notes are about the watched address
            and the state kept for it: editing says that moving the address
            throws the recorded state away, and hiring says that the first check
            is what records it — quietly, with no notification, because there is
            nothing yet to compare against. It is shown for a website worker
            only, which the field component already decides.

            **Nothing about execution changes here.** This says out loud what a
            first run already does. */}
        {/* **Where Koqentra stops, said before the worker exists.** A worker
            that finds things could reasonably be expected to act on them; this
            one hands over a list and a reason for each, and every action after
            that is the person's own. It sits with the fields rather than in a
            help page because that is where the expectation is formed. */}
        {kind === "discovery" ? (
          <p className="text-sm text-muted-foreground">
            {t(language, "worker.create.discoveryHumanNote")}
          </p>
        ) : null}

        <WorkerFields
          values={
            injected?.values ??
            (state?.values
              ? {
                  ...state.values,
                  runAt: minutesToTimeValue(state.values.runAtMinutes),
                  runAtWeekday: state.values.runAtWeekday,
                  runAtDay: state.values.runAtDay,
                }
              : {})
          }
          errors={visibleErrors}
          kind={kind}
          timezone={timezone}
          language={language}
          emailEntitlement={emailEntitlement}
          websiteUrlNote={t(language, "worker.create.websiteFirstRunNote")}
          pagePreview
        />

        <div className="flex gap-2">
          <SaveButton language={language} />
          <Button
            variant="outline"
            nativeButton={false}
            render={<Link href="/dashboard/workers" />}
          >
            {t(language, "common.cancel")}
          </Button>
        </div>
      </form>
    </>
  );
}
