import type { Metadata } from "next";
import Link from "next/link";
import {
  BedDouble,
  Briefcase,
  Globe,
  Landmark,
  PackageCheck,
  Tag,
} from "lucide-react";
import { DashboardNav } from "@/components/dashboard-nav";
import { RunHistoryList } from "@/components/run-history-list";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { planNameKey } from "@/lib/billing/plan-labels";
import { readPricingView } from "@/lib/billing/pricing";
import { readActiveWorkerLimit } from "@/lib/entitlements/active-worker-limit";
import { t } from "@/lib/i18n";
import { getDocumentLanguage } from "@/lib/i18n/server";
import { readEmailSelectionNeeded } from "@/lib/notification-worker";
import { getPlanDefinition } from "@/lib/plans";
import { listRecentRuns } from "@/lib/runs";
import { requireUserId } from "@/lib/session";
import { getUsageSnapshot } from "@/lib/usage/snapshot";
import { getUserLanguage, getUserTimezone } from "@/lib/users";

/**
 * Where signing in lands, and what it is for.
 *
 * **It exists because every other screen is a place to do one thing.** The list
 * runs, Plans sells, Settings configures. This page answers "what is going on and
 * what would I like to watch next", and nothing else — and it leads with web
 * monitoring, the same promise the landing page makes.
 *
 * **Nothing here is a feature screen.** No worker is listed, edited, paused or
 * deleted; no plan is bought; nothing is created. Two buttons, three numbers,
 * six ways into the creation screen and the last few runs — every one of which
 * is a reading or a link, and each of which has a screen of its own to go to.
 *
 * **Read-only, and structurally so.** `requireUserId` authenticates without
 * provisioning, and the helpers below are the same ones their own screens use:
 * `getUsageSnapshot`, `readPricingView` and `readActiveWorkerLimit` all
 * document that they never write, and `listRecentRuns` takes a limit. A home
 * page that opened a usage period to say what had been used would turn looking
 * into using.
 *
 * **The worker allowance is read from the thing that enforces it.** A snapshot
 * reports what its counters were *compared against*, which is not the same
 * question as what an activation would be refused at — and while those two
 * disagreed this page advertised ten workers to an account the quota stopped at
 * two. `readActiveWorkerLimit` is the number `lib/worker-quota.ts` refuses on,
 * so the screen and the refusal cannot drift apart again.
 *
 * **A server component, whole.** There is nothing to hold: no selection, no
 * form, no pending state. Keeping it here is also what keeps both translation
 * dictionaries out of this page's browser bundle.
 */
export async function generateMetadata(): Promise<Metadata> {
  const language = await getDocumentLanguage();

  return {
    title: `${t(language, "dashboard.home.title")} — Koqentra`,
    description: t(language, "dashboard.home.subtitle"),
  };
}

// Everything on it is read per request, so this page must not be prerendered.
export const dynamic = "force-dynamic";

/** Three: enough to show something moved, few enough not to be a list. */
const RECENT_RUNS_ON_HOME = 3;

/**
 * Where every use-case card goes: Quick Web Monitoring and the purpose choices.
 *
 * **One destination, on purpose.** There is no dedicated route for hotel or
 * restock (they are choices inside this screen), and opening one directly would
 * need a new URL parameter, which this screen does not read.
 */
const USE_CASE_HREF = "/dashboard/new";

/** The six things the home page suggests watching, in the order shown. */
const USE_CASES = [
  { id: "hotel", icon: BedDouble },
  { id: "restock", icon: PackageCheck },
  { id: "price", icon: Tag },
  { id: "careers", icon: Briefcase },
  { id: "municipal", icon: Landmark },
  { id: "other", icon: Globe },
] as const;

/**
 * What to call the plan this account is on.
 *
 * **Entitlement decides, not history.** An account whose Lite subscription has
 * ended still has `lite` in its row, and naming it here would tell somebody they
 * are on a plan they no longer have — the same confusion the plans page was
 * fixed for. Only a plan that entitles something right now is named.
 *
 * **A plan this build cannot name falls back rather than guessing.** A stored id
 * a newer version wrote is not a label; saying "no plan" is wrong in a smaller
 * and more obvious way than showing `lite` to somebody.
 */
function currentPlanLabel(
  current: Awaited<ReturnType<typeof readPricingView>>["current"],
  language: string,
): string {
  if (current.kind !== "on-plan" || !current.entitled) {
    return t(language, "dashboard.home.noPlan");
  }

  const key = planNameKey(current.plan);

  return key === null
    ? t(language, "dashboard.home.noPlan")
    : t(language, key);
}

/**
 * What an allowance is, for a period whose counters have not been opened.
 *
 * **From the baseline the snapshot resolved**, which for a bought plan in force
 * is that plan and for a carried-over account is the observation yardstick. The
 * stored counter is preferred over this wherever one exists, because that is the
 * limit the period was actually opened with.
 */
function usageLimitFor(
  usage: Awaited<ReturnType<typeof getUsageSnapshot>>,
  kind: "aiProcessing",
): number {
  return getPlanDefinition(usage.planBaseline)[`${kind}Limit`];
}

/** One number and what it is, as the three summary cards show it. */
function SummaryCard({
  label,
  value,
  caption,
  link,
}: {
  readonly label: string;
  readonly value: string;
  readonly caption?: string;
  readonly link?: { readonly href: string; readonly label: string };
}) {
  return (
    <Card>
      <CardContent>
        <p className="text-sm text-muted-foreground">{label}</p>
        <p className="mt-1 text-2xl font-semibold tracking-tight">{value}</p>
        {caption === undefined ? null : (
          <p className="mt-1 text-xs text-muted-foreground">{caption}</p>
        )}
        {link === undefined ? null : (
          <Link
            href={link.href}
            className="mt-2 inline-block text-sm underline underline-offset-4"
          >
            {link.label}
          </Link>
        )}
      </CardContent>
    </Card>
  );
}

export default async function DashboardHomePage() {
  const userId = await requireUserId();
  // **One reading of the clock for the whole page**, so the usage period, the
  // runs and the stuck-run judgement cannot disagree about when "now" was.
  const now = new Date();

  const [
    usage,
    pricing,
    activeWorkerLimit,
    recentRuns,
    timezone,
    language,
    emailSelectionNeeded,
  ] = await Promise.all([
      getUsageSnapshot(userId, now),
      readPricingView(userId),
      // **The number an activation is refused at**, not the one a snapshot
      // compared its counters against.
      readActiveWorkerLimit(userId, now),
      // Three, because this is a summary. The Workers screen has the rest.
      listRecentRuns(userId, RECENT_RUNS_ON_HOME),
      getUserTimezone(userId),
      getUserLanguage(userId),
      // **Only the one state no repair resolves**: a one-worker plan, nobody
      // chosen, and more than one worker that could be. With exactly one, the
      // billing run chooses it; with none, there is nothing to choose.
      readEmailSelectionNeeded(userId),
    ]);

  // **The counter for the period this account is actually in.** A period with no
  // counters is an account that has done nothing in it, not an account with no
  // allowance — so the number is zero and the limit is the one the snapshot
  // resolved for the window, which for a bought plan is that plan's own.
  const aiCounter = usage.counters?.find(
    (counter) => counter.kind === "aiProcessing",
  );
  const aiUsed = aiCounter?.used ?? 0;
  const aiLimit = aiCounter?.limit ?? usageLimitFor(usage, "aiProcessing");

  return (
    <div className="flex flex-1 flex-col bg-background">
      <DashboardNav />

      <main className="mx-auto w-full max-w-6xl flex-1 px-6 py-10 sm:px-10">
        <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">
          {t(language, "dashboard.home.welcome")}
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {t(language, "dashboard.home.subtitle")}
        </p>

        {/* **Starting a watch is the primary action, for new and returning
            accounts alike** — the same promise the landing page makes. The
            second button is the list of what is already running. Creator is no
            longer offered here; it is reached from Settings. */}
        <div className="mt-6 flex flex-col gap-3 sm:flex-row">
          <Button
            className="w-full sm:w-auto"
            nativeButton={false}
            render={<Link href="/dashboard/new" />}
          >
            {t(language, "dashboard.home.startWatch")}
          </Button>
          <Button
            variant="outline"
            className="w-full sm:w-auto"
            nativeButton={false}
            render={<Link href="/dashboard/workers" />}
          >
            {t(language, "dashboard.home.viewList")}
          </Button>
        </div>

        {emailSelectionNeeded ? (
          <p
            role="status"
            className="mt-6 rounded-md border px-4 py-3 text-sm text-muted-foreground"
          >
            {t(language, "dashboard.home.emailSelectionNeeded")}{" "}
            <Link href="/dashboard/workers" className="underline underline-offset-4">
              {t(language, "nav.workList")}
            </Link>
          </p>
        ) : null}

        <section className="mt-10">
          <h2 className="text-lg font-medium tracking-tight">
            {t(language, "dashboard.home.overview")}
          </h2>
          <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <SummaryCard
              label={t(language, "dashboard.home.activeWorkers")}
              value={`${usage.activeWorkers} / ${activeWorkerLimit}`}
            />
            {/* **"AI runs", never "AI runs this month".** The counters cover the
                account's current usage period, which begins when the account
                first used something in it — so a number presented as a monthly
                total would be one for every account whose period started late.
                The caption says what the number is measured over instead. */}
            <SummaryCard
              label={t(language, "dashboard.home.aiRuns")}
              value={`${aiUsed} / ${aiLimit}`}
              caption={t(language, "dashboard.home.currentUsagePeriod")}
            />
            <SummaryCard
              label={t(language, "dashboard.home.currentPlan")}
              value={currentPlanLabel(pricing.current, language)}
              link={{ href: "/dashboard/billing", label: t(language, "dashboard.home.viewPlans") }}
            />
          </div>
        </section>

        {/* **Ways in, never actions.** Each card opens the creation screen and
            nothing else: no worker is created, saved or activated by a click
            here, and no condition is carried across — there is no existing
            safe way to pre-fill one from a link, and this phase adds none. The
            creation screen offers the matching purpose (hotel, restock, price,
            jobs, municipal, any page) as its own first choice. */}
        <section className="mt-10">
          <h2 className="text-lg font-medium tracking-tight">
            {t(language, "dashboard.home.useCases.heading")}
          </h2>
          <ul className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {USE_CASES.map(({ id, icon: Icon }) => (
              <li key={id}>
                <Link
                  href={USE_CASE_HREF}
                  data-use-case={id}
                  className="flex h-full items-start gap-3 rounded-xl border border-border p-4 outline-none hover:bg-muted/50 focus-visible:ring-3 focus-visible:ring-ring/50"
                >
                  <Icon className="mt-0.5 size-5 shrink-0 text-muted-foreground" aria-hidden />
                  <span className="min-w-0">
                    <span className="block font-medium">
                      {t(language, `dashboard.home.useCases.${id}.title`)}
                    </span>
                    <span className="mt-0.5 block text-sm text-muted-foreground">
                      {t(language, `dashboard.home.useCases.${id}.description`)}
                    </span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>

        <section className="mt-10">
          <div className="flex items-baseline justify-between gap-4">
            <h2 className="text-lg font-medium tracking-tight">
              {t(language, "dashboard.home.recentActivity")}
            </h2>
            <Link
              href="/dashboard/workers"
              className="shrink-0 text-sm underline underline-offset-4"
            >
              {t(language, "nav.workList")}
            </Link>
          </div>
          {/* **The Workers screen's own list, with three rows in it.** A second
              way of drawing a run would be a second thing to keep true about
              statuses, stuck runs and which sentences in an output are ours. The
              empty line is this page's, because "use Run on a worker" is advice
              for a screen that has the workers on it. */}
          {recentRuns.length === 0 ? (
            <p className="mt-4 text-sm text-muted-foreground">
              {t(language, "dashboard.home.noRuns")}
            </p>
          ) : (
            <RunHistoryList
              runs={recentRuns}
              timezone={timezone}
              language={language}
              now={now}
              compact
            />
          )}
        </section>
      </main>
    </div>
  );
}
