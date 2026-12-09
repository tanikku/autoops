import type { Metadata } from "next";
import { ShieldCheck } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { auth, signIn } from "@/auth";
import { GitHubIcon } from "@/components/icons";
import { LegalLanguageSwitch, requestedLegalLanguage } from "@/components/legal-language-switch";
import { PlanTable } from "@/components/plan-table";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { readAccessMode, readPublicBetaSignup } from "@/lib/beta-access";
import { t, type Language, type TranslationKey } from "@/lib/i18n";
import { getPlanDefinition } from "@/lib/plans";

/**
 * The landing page: what Koqentra does for somebody who keeps checking the
 * same pages, what it costs, and how to start.
 *
 * **Only what the product does today.** Pages are checked on a schedule; the
 * first check records the page and later changes are judged against the
 * condition. Nothing here promises a notification, real-time checks, every
 * site, an immediate judgement or accuracy — a landing page is where an
 * overclaim does the most damage, because it is read before anything can be
 * checked. Creator is not presented here: the product's focus is watching pages.
 *
 * **Also the page a refused sign-in comes back to.** `auth.ts` names this as the
 * error page, so Auth.js returns here with `?error=AccessDenied` when admission
 * turned somebody away. What it appends is the error's type and nothing else,
 * and the sentence below says no more than that either: naming the account
 * would confirm to whoever is holding it that it exists.
 *
 * Japanese by default; `?lang=en` reads it in English, the same switch the
 * legal pages use.
 */
const SIGNUP_FULL_NOTICE = {
  ja: "Public Betaの受付上限に達しました。受付再開までお待ちください。",
  en: "Public Beta has reached its current signup limit. Please check back when registration reopens.",
};

const SIGNUP_CLOSED_NOTICE = {
  ja: "Public Betaの新規受付は現在停止しています。受付再開までお待ちください。",
  en: "Public Beta signup is currently closed. Please check back when registration reopens.",
};

type LandingSearchParams = Promise<{
  error?: string | string[];
  signup?: string | string[];
  lang?: string | string[];
}>;

async function landingLanguage(searchParams: LandingSearchParams | undefined): Promise<Language> {
  return (await requestedLegalLanguage(searchParams)) ?? "ja";
}

export async function generateMetadata({
  searchParams,
}: {
  searchParams?: LandingSearchParams;
}): Promise<Metadata> {
  const language = await landingLanguage(searchParams);

  return {
    title: t(language, "landing.metaTitle"),
    description: t(language, "landing.metaDescription"),
  };
}

/** The trial's numbers come from the plan catalogue, never from this page. */
const TRIAL = getPlanDefinition("trial");

const USE_CASES = ["hotel", "restock", "price", "jobs", "grants", "other"] as const;
const STEPS = ["url", "condition", "start"] as const;
const NOTES = [
  "landing.notes.public",
  "landing.notes.notRealtime",
  "landing.notes.firstCheck",
  "landing.notes.alreadyMet",
  "landing.notes.email",
  "landing.notes.accuracy",
] as const satisfies readonly TranslationKey[];
const FAQ = ["free", "trialStart", "trialEnd", "pages", "notify", "purchase"] as const;

export default async function Home({
  searchParams,
}: {
  searchParams: LandingSearchParams;
}) {
  // **Somebody signed in is not the audience for this page.** No account row is
  // read and none is created: `auth()` decodes what the request already
  // carries, and a visitor without it falls straight through to the page.
  const session = await auth();

  if (session?.user?.id) {
    redirect("/dashboard");
  }

  const { error, signup } = await searchParams;
  const language = await landingLanguage(searchParams);
  // **A new participant who could not be taken in**, and only that.
  const signupNotice =
    signup === "full"
      ? SIGNUP_FULL_NOTICE
      : signup === "closed" || error === "AccessDenied"
        ? SIGNUP_CLOSED_NOTICE
        : null;
  const accessMode = readAccessMode(process.env.AUTH_ACCESS_MODE);
  const publicBetaSignup = readPublicBetaSignup({
    PUBLIC_BETA_SIGNUP_ENABLED: process.env.PUBLIC_BETA_SIGNUP_ENABLED,
    PUBLIC_BETA_SIGNUP_LIMIT: process.env.PUBLIC_BETA_SIGNUP_LIMIT,
  });
  const publicBeta = accessMode === "public-beta";
  const betaLabel = publicBeta ? "Public Beta" : "Closed Beta";
  const signupOpen = publicBeta && publicBetaSignup.enabled && publicBetaSignup.limit > 0;
  // What the button may honestly offer: signing up only while signups are open.
  const ctaLabel = t(language, signupOpen ? "landing.cta.signup" : "landing.cta.signIn");
  const availability = signupOpen
    ? t(language, "landing.availability.open", { limit: publicBetaSignup.limit })
    : t(language, publicBeta ? "landing.availability.stopped" : "landing.availability.invite");
  const legalQuery = language === "ja" ? "" : `?lang=${language}`;

  return (
    <div lang={language} className="flex flex-1 flex-col bg-background">
      <header className="mx-auto flex w-full max-w-6xl flex-wrap items-center justify-between gap-3 px-6 py-6 sm:px-10">
        <span className="text-lg font-semibold tracking-tight">Koqentra</span>
        <div className="flex items-center gap-4 text-sm">
          <a href="#pricing" className="underline-offset-4 hover:underline">
            {t(language, "landing.nav.pricing")}
          </a>
          <div className="[&>nav]:mt-0">
            <LegalLanguageSwitch path="/" language={language} />
          </div>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col px-6 py-12 sm:px-10 sm:py-20">
        <section className="flex flex-col items-center text-center">
          <p className="text-sm font-medium text-muted-foreground">{betaLabel}</p>
          {/* Japanese has no spaces to wrap at; without a hint a phone splits
              the line mid-phrase. Wrap only after the comma. */}
          <h1 className="mt-3 text-balance break-keep text-4xl font-semibold tracking-tight sm:text-5xl">
            {language === "ja" ? (
              <>
                もう、
                <wbr />
                何度も確認しなくていい。
              </>
            ) : (
              t(language, "landing.hero.title")
            )}
          </h1>
          <p className="mt-6 max-w-2xl text-balance text-lg text-muted-foreground">
            {t(language, "landing.hero.description")}
          </p>

          {signupNotice ? (
            <div
              role="status"
              className="mt-8 max-w-md text-balance rounded-lg border border-border bg-muted/50 px-4 py-3 text-sm text-muted-foreground"
            >
              <p lang="ja">{signupNotice.ja}</p>
              <p lang="en" className="mt-1">
                {signupNotice.en}
              </p>
            </div>
          ) : null}

          <div className="mt-10 flex w-full flex-col items-center gap-3 sm:w-auto sm:flex-row">
            <form
              action={async () => {
                "use server";
                // Straight to Quick Web Monitoring: the first thing a new
                // member does is start a watch.
                await signIn("google", { redirectTo: "/dashboard/new" });
              }}
              className="w-full sm:w-auto"
            >
              <Button type="submit" size="lg" className="w-full sm:w-auto">
                {ctaLabel}
              </Button>
            </form>
            <Button
              variant="outline"
              size="lg"
              className="w-full sm:w-auto"
              nativeButton={false}
              render={<a href="#pricing" />}
            >
              {t(language, "landing.cta.pricing")}
            </Button>
          </div>
          <p className="mt-4 max-w-xl text-balance text-sm text-muted-foreground" data-availability>
            {availability}
          </p>
          <p className="mt-1 max-w-xl text-balance text-sm text-muted-foreground">
            {t(language, "landing.cta.trial")}
          </p>

          {/* **Read before the Google screen, not after it.** What Koqentra
              receives is stated where the decision to sign in is made; the
              policy it summarises is one click away. Informational, so it
              borrows the purchase note's quiet panel rather than a warning. */}
          <section
            aria-labelledby="signin-info-heading"
            className="mt-6 w-full max-w-xl rounded-lg border border-border bg-muted/40 px-4 py-3 text-left text-sm"
            data-signin-info
          >
            <h2 id="signin-info-heading" className="flex items-center gap-2 font-medium">
              <ShieldCheck aria-hidden className="size-4 shrink-0 text-muted-foreground" />
              {t(language, "landing.signinInfo.heading")}
            </h2>
            <p className="mt-1 text-muted-foreground">{t(language, "landing.signinInfo.body")}</p>
            <Link
              href={`/privacy${legalQuery}`}
              className="mt-2 inline-block underline underline-offset-4"
            >
              {t(language, "landing.signinInfo.privacy")}
            </Link>
          </section>
        </section>

        <section aria-labelledby="use-cases-heading" className="mt-20">
          <h2 id="use-cases-heading" className="text-xl font-semibold tracking-tight">
            {t(language, "landing.useCases.heading")}
          </h2>
          <ul className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {USE_CASES.map((id) => (
              <li key={id} className="rounded-xl border border-border px-4 py-3" data-use-case={id}>
                <p className="font-medium">{t(language, `landing.useCase.${id}.title` as const)}</p>
                <p className="mt-1 text-sm text-muted-foreground">
                  {language === "ja" ? "「" : "“"}
                  {t(language, `landing.useCase.${id}.example` as const)}
                  {language === "ja" ? "」" : "”"}
                </p>
              </li>
            ))}
          </ul>
          <p className="mt-3 text-xs text-muted-foreground">{t(language, "landing.useCases.note")}</p>
        </section>

        <section aria-labelledby="steps-heading" className="mt-16">
          <h2 id="steps-heading" className="text-xl font-semibold tracking-tight">
            {t(language, "landing.steps.heading")}
          </h2>
          <ol className="mt-4 grid gap-3 sm:grid-cols-3">
            {STEPS.map((id, index) => (
              <li key={id} data-step={id}>
                <Card className="h-full">
                  <CardContent>
                    <p className="text-sm font-medium text-muted-foreground">{index + 1}</p>
                    <p className="mt-1 font-medium">{t(language, `landing.step.${id}.title` as const)}</p>
                    <p className="mt-1 text-sm text-muted-foreground">
                      {t(language, `landing.step.${id}.detail` as const)}
                    </p>
                  </CardContent>
                </Card>
              </li>
            ))}
          </ol>
        </section>

        <section id="pricing" aria-labelledby="pricing-heading" className="mt-16 scroll-mt-8">
          <h2 id="pricing-heading" className="text-xl font-semibold tracking-tight">
            {t(language, "landing.pricing.heading")}
          </h2>
          <p className="mt-3 rounded-lg border border-border bg-muted/40 px-4 py-3 text-sm" data-purchase-note>
            {t(language, "landing.pricing.purchase")}
          </p>
          <PlanTable language={language} />
          <ul className="mt-4 list-disc space-y-1 pl-5 text-xs text-muted-foreground">
            <li>{t(language, "landing.pricing.aiNote")}</li>
            <li>{t(language, "landing.pricing.emailNote")}</li>
          </ul>
        </section>

        <section aria-labelledby="notes-heading" className="mt-16">
          <h2 id="notes-heading" className="text-xl font-semibold tracking-tight">
            {t(language, "landing.notes.heading")}
          </h2>
          <ul className="mt-4 list-disc space-y-2 pl-5 text-sm text-muted-foreground">
            {NOTES.map((key) => (
              <li key={key}>{t(language, key)}</li>
            ))}
          </ul>
        </section>

        <section aria-labelledby="faq-heading" className="mt-16">
          <h2 id="faq-heading" className="text-xl font-semibold tracking-tight">
            {t(language, "landing.faq.heading")}
          </h2>
          <dl className="mt-4 divide-y divide-border rounded-xl border border-border">
            {FAQ.map((id) => (
              <div key={id} className="px-4 py-3" data-faq={id}>
                <dt className="font-medium">{t(language, `landing.faq.${id}.q` as const)}</dt>
                <dd className="mt-1 text-sm text-muted-foreground">
                  {t(language, `landing.faq.${id}.a` as const)}
                </dd>
              </div>
            ))}
          </dl>
        </section>

        <section aria-labelledby="beta-heading" className="mt-16">
          <h2 id="beta-heading" className="text-xl font-semibold tracking-tight">
            {t(language, "landing.beta.heading", { beta: betaLabel })}
          </h2>
          {publicBeta ? (
            <ul className="mt-4 list-disc space-y-2 pl-5 text-sm text-muted-foreground">
              {signupOpen ? (
                <li>{t(language, "landing.beta.limit", { limit: publicBetaSignup.limit })}</li>
              ) : (
                <li>{t(language, "landing.beta.stopped")}</li>
              )}
              <li>{t(language, "landing.beta.google")}</li>
              <li>{t(language, "landing.beta.trial", { days: TRIAL.trialDurationDays ?? 0 })}</li>
              <li>{t(language, "landing.faq.trialEnd.a")}</li>
            </ul>
          ) : (
            <p className="mt-4 text-sm text-muted-foreground">{t(language, "landing.beta.invite")}</p>
          )}
        </section>
      </main>

      <footer className="mx-auto flex w-full max-w-6xl flex-wrap items-center justify-center gap-x-2 gap-y-1 px-6 py-8 text-center text-sm text-muted-foreground sm:px-10">
        <span>
          © {new Date().getFullYear()} Koqentra · {betaLabel}
        </span>
        <span aria-hidden>·</span>
        <Link href={`/privacy${legalQuery}`} className="underline-offset-4 hover:underline">
          {t(language, "landing.footer.privacy")}
        </Link>
        <span aria-hidden>·</span>
        <Link href={`/terms${legalQuery}`} className="underline-offset-4 hover:underline">
          {t(language, "landing.footer.terms")}
        </Link>
        <span aria-hidden>·</span>
        <Link href={`/legal${legalQuery}`} className="underline-offset-4 hover:underline">
          {t(language, "landing.footer.legal")}
        </Link>
        <span aria-hidden>·</span>
        <a
          href="https://github.com/tanikku/autoops"
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 underline-offset-4 hover:underline"
        >
          <GitHubIcon className="size-3.5" />
          GitHub
        </a>
      </footer>
    </div>
  );
}
