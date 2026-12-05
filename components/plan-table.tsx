import { allowanceLines, planAudienceKeys, RECOMMENDED_PLAN } from "@/components/plan-cards";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { checkoutAttemptPlans } from "@/lib/billing/checkout-attempt";
import { planNameKeyFor } from "@/lib/billing/plan-labels";
import { MONTHLY_YEN } from "@/lib/billing/pricing";
import { t } from "@/lib/i18n";
import { getPlanDefinition } from "@/lib/plans";

/**
 * The plans as a visitor who has not signed in sees them: the trial, then the
 * three paid plans.
 *
 * **Every number comes from the plan catalogue and the price list**, through
 * the same lines the billing page writes (`allowanceLines`). Nothing here can
 * be bought: there is no checkout control, and the purchase note says who can.
 */
export function PlanTable({ language }: { language: string }) {
  const trial = getPlanDefinition("trial");

  return (
    <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
      <Card data-plan="trial">
        <CardContent>
          <h3 className="text-base font-semibold tracking-tight">
            {t(language, "landing.pricing.trial.title")}
          </h3>
          <p className="mt-2 text-xl font-semibold tracking-tight">
            {t(language, "landing.pricing.trial.price")}
          </p>
          <p className="mt-1 text-sm text-muted-foreground">
            {t(language, "landing.pricing.trial.start")}
          </p>
          <ul className="mt-4 space-y-1.5 text-sm text-muted-foreground">
            <li>
              {t(language, "landing.pricing.trial.activeWorkers", {
                limit: trial.activeWorkerLimit,
              })}
            </li>
            <li>
              {t(language, "landing.pricing.trial.aiProcessing", {
                limit: trial.aiProcessingLimit,
              })}
            </li>
            <li>
              {t(language, "landing.pricing.trial.manualRun", { limit: trial.manualRunLimit })}
            </li>
            <li>{t(language, "landing.pricing.trial.email")}</li>
            <li>{t(language, "landing.pricing.trial.history")}</li>
          </ul>
        </CardContent>
      </Card>

      {checkoutAttemptPlans.map((id) => {
        const definition = getPlanDefinition(id);
        return (
          <Card
            key={id}
            data-plan={id}
            className={id === RECOMMENDED_PLAN ? "border-foreground/20" : undefined}
          >
            <CardContent>
              <div className="flex items-start justify-between gap-2">
                <h3 className="text-base font-semibold tracking-tight">
                  {t(language, planNameKeyFor(id))}
                </h3>
                {id === RECOMMENDED_PLAN ? (
                  <Badge variant="outline">{t(language, "landing.pricing.recommended")}</Badge>
                ) : null}
              </div>
              <p className="mt-2 text-xl font-semibold tracking-tight">
                {t(language, "pricing.price.monthly", {
                  amount: MONTHLY_YEN[id].toLocaleString("en-US"),
                })}
              </p>
              <p className="mt-1 text-sm text-muted-foreground">
                {t(language, planAudienceKeys[id])}
              </p>
              <ul className="mt-4 space-y-1.5 text-sm text-muted-foreground">
                {allowanceLines({ definition }, language, { discovery: false }).map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}
