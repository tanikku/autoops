"use client";

import { useEffect, useRef, useState } from "react";
import { previewWebsitePageAction } from "@/app/dashboard/new/preview-action";
import { Button } from "@/components/ui/button";
import { t } from "@/lib/i18n";
import {
  initialPreviewView,
  isCurrentAnswer,
  previewRequestKey,
  type PreviewAnswer,
  type PreviewRequest,
  type PreviewView,
  viewAfterEdit,
  viewForAnswer,
} from "@/lib/page-preview-state";
import type { PagePreview as PagePreviewData } from "@/lib/watcher/preview";

/**
 * Fetching the address in the surrounding form once, before it is saved.
 *
 * **Reads the form it sits in rather than holding its own copy.** The address
 * and the words to look for are ordinary uncontrolled inputs that the form
 * submits; this reads them by name when the button is pressed, and listens for
 * edits to them so a result about an earlier address is never left on screen.
 *
 * **Optional, and changes nothing about saving.** The button is `type="button"`
 * and nothing here is submitted.
 *
 * Page text is shown as text: it is inserted as React children, never as HTML.
 */
export function PagePreview({
  language,
  urlField,
  termFields = [],
  check = previewWebsitePageAction,
}: {
  language: string;
  /** The name of the address input in the surrounding form. */
  urlField: string;
  /** The names of inputs whose words are looked for in the page's text. */
  termFields?: readonly string[];
  /** Stand-in for tests; the server action otherwise. */
  check?: (input: { url: string; terms: string[] }) => Promise<PreviewAnswer>;
}) {
  const anchor = useRef<HTMLDivElement>(null);
  const latestId = useRef(0);
  const [view, setView] = useState<PreviewView>(initialPreviewView);
  const [pending, setPending] = useState(false);

  const read = (form: HTMLFormElement) => {
    const value = (name: string) => {
      const field = form.elements.namedItem(name);
      return field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement
        ? field.value
        : "";
    };
    const url = value(urlField);
    const terms = termFields.map(value);
    return { url, terms, key: previewRequestKey(url, terms) };
  };

  // Joined so a caller passing a fresh array each render does not resubscribe.
  const termKey = termFields.join("\u0000");

  // An edit to the address or a looked-for word makes any answer — shown or on
  // its way — about something the form no longer says.
  useEffect(() => {
    const form = anchor.current?.closest("form");
    if (!form) {
      return;
    }
    const watched = new Set([urlField, ...(termKey === "" ? [] : termKey.split("\u0000"))]);
    const onEdit = (event: Event) => {
      const target = event.target as { name?: string } | null;
      if (target?.name && watched.has(target.name)) {
        latestId.current += 1;
        setView((current) => viewAfterEdit(current));
      }
    };
    form.addEventListener("input", onEdit);
    form.addEventListener("change", onEdit);
    return () => {
      form.removeEventListener("input", onEdit);
      form.removeEventListener("change", onEdit);
    };
  }, [urlField, termKey]);

  const onCheck = async () => {
    const form = anchor.current?.closest("form");
    if (!form || pending) {
      return;
    }

    const { url, terms, key } = read(form);
    latestId.current += 1;
    const request: PreviewRequest = { id: latestId.current, key };

    setPending(true);
    setView({ kind: "checking" });

    let answer: PreviewAnswer;
    try {
      answer = await check({ url, terms });
    } catch {
      answer = { status: "failed", message: t(language, "preview.error.unknown") };
    } finally {
      setPending(false);
    }

    if (isCurrentAnswer(request, latestId.current, read(form).key)) {
      setView(viewForAnswer(answer));
    }
  };

  return (
    <div
      ref={anchor}
      className="-mt-2 grid gap-3 rounded-lg border border-border p-4"
      data-page-preview=""
    >
      <div className="grid gap-1">
        <p className="text-sm font-medium">{t(language, "preview.title")}</p>
        <p className="text-xs text-muted-foreground">{t(language, "preview.description")}</p>
        <p className="text-xs text-muted-foreground">{t(language, "preview.notJudged")}</p>
      </div>
      <div>
        <Button type="button" variant="outline" size="sm" disabled={pending} onClick={onCheck}>
          {t(language, pending ? "preview.checking" : "preview.button")}
        </Button>
      </div>
      <div aria-live="polite" className="grid gap-2 text-sm">
        <PreviewResult view={view} language={language} />
      </div>
    </div>
  );
}

/** What one state of the panel says. Exported for rendering tests. */
export function PreviewResult({ view, language }: { view: PreviewView; language: string }) {
  switch (view.kind) {
    case "idle":
      return (
        <p className="text-muted-foreground" data-preview-state="idle">
          {t(language, view.stale ? "preview.stale" : "preview.idle")}
        </p>
      );
    case "checking":
      return (
        <p className="text-muted-foreground" data-preview-state="checking">
          {t(language, "preview.checking")}
        </p>
      );
    case "fetched":
      return (
        <div className="grid gap-2" data-preview-state="fetched">
          <p className="font-medium">{t(language, "preview.fetched")}</p>
          <PreviewBody preview={view.preview} language={language} />
        </div>
      );
    case "missing":
      return (
        <div className="grid gap-2" data-preview-state="missing">
          <p className="font-medium text-amber-700 dark:text-amber-400">
            {t(language, view.preview.empty ? "preview.empty" : "preview.termsMissing")}
          </p>
          {view.preview.empty ? null : (
            <p className="text-xs text-muted-foreground">{t(language, "preview.termsMissingHint")}</p>
          )}
          <PreviewBody preview={view.preview} language={language} />
        </div>
      );
    case "failed":
      return (
        <div className="grid gap-1" data-preview-state="failed">
          <p className="font-medium text-destructive">{t(language, "preview.failed")}</p>
          <p className="text-muted-foreground">{view.message}</p>
        </div>
      );
    case "limited":
      return (
        <p className="text-muted-foreground" data-preview-state="limited">
          {view.message}
        </p>
      );
  }
}

function PreviewBody({ preview, language }: { preview: PagePreviewData; language: string }) {
  return (
    <>
      {preview.terms.length > 0 ? (
        <div className="grid gap-1">
          <p className="text-xs font-medium">{t(language, "preview.termsLabel")}</p>
          <ul className="grid gap-1">
            {preview.terms.map((term) => (
              <li key={term.term} className="text-xs">
                <span className="font-medium">{term.term}</span>
                {" — "}
                {term.found ? t(language, "preview.termFound") : t(language, "preview.termMissing")}
                {term.context ? (
                  <span className="mt-0.5 block break-words text-muted-foreground">
                    …{term.context.before}
                    <mark className="bg-transparent font-semibold text-foreground">
                      {term.context.match}
                    </mark>
                    {term.context.after}…
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {preview.empty ? null : (
        <div className="grid gap-1">
          <p className="text-xs font-medium">{t(language, "preview.excerptLabel")}</p>
          <p className="whitespace-pre-wrap break-words rounded-md bg-muted p-3 text-xs">
            {preview.excerpt}
          </p>
          {preview.truncated ? (
            <p className="text-xs text-muted-foreground">{t(language, "preview.truncated")}</p>
          ) : null}
        </div>
      )}
    </>
  );
}
