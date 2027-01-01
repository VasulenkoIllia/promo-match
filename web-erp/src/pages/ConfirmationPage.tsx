import { type RefObject, useCallback } from "react";
import { Link, useParams } from "react-router";
import { PageHeader } from "@/components/erp/page-header";
import { LoadingFallback, PageState } from "@/components/erp/page-state";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ApiError } from "@/core/api";
import type { ConfirmationDraft } from "@/core/confirmations-api";
import { confirmationErrorOf } from "@/core/confirmations-text";
import { orderIdOf } from "@/core/orders-form";
import { moneyText, percentText } from "@/core/orders-text";
import { useWords } from "@/core/words";
import { fetchConfirmationDraft, fetchConfirmations } from "@/app/api";
import { ErrorNote } from "@/app/ErrorNote";
import { usePageHeading } from "@/app/page-heading";
import { confirmationPath, orderPath, PATHS } from "@/app/Shell";
import { useLoad } from "@/app/use-load";
import { ConfirmationsCard } from "@/confirmations/ConfirmationsCard";
import { ConfirmationTermsCard } from "@/confirmations/ConfirmationTermsCard";
import { ProductNote } from "@/confirmations/ProductNote";
import { MissingNote } from "@/documents/MissingNote";
import { SumLines } from "@/orders/SumLines";

const LINK = "relative touch-target text-sm text-primary underline-offset-4 hover:underline";

function ConfirmedCard({ draft: { offerNumber, client, products, sum, vatPercent, isPerson } }: { draft: ConfirmationDraft }) {
  const words = useWords();
  const { t, format } = words;
  return (
    <Card>
      <CardHeader><CardTitle><h2>{t("confirmations.what.title")}</h2></CardTitle></CardHeader>
      <CardContent className="space-y-4">
        <p className="text-muted-foreground">{t("confirmations.what.from", { number: offerNumber })}</p>
        <div className="space-y-1">
          <h3 className="font-medium">{t("confirmations.what.client")}</h3>
          <p className="break-words whitespace-pre-line">{client.join("\n")}</p>
        </div>
        <div className="space-y-2">
          <h3 className="font-medium">{t("confirmations.what.products")}</h3>
          <p className="text-muted-foreground">{t(isPerson ? "confirmations.approval.withVat" : "confirmations.approval.net")}</p>
          <ul className="divide-y">
            {products.map(({ title, features, printNote, quantity, unitPrice, total, discountPercent, discountAmount }, index) => (
              <li key={index} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-3 first:pt-0">
                <div className="min-w-0 space-y-1">
                  <p className="font-medium break-words">{title}</p>
                  <ProductNote features={features} printNote={printNote} />
                  <p>
                    {t("confirmations.what.line", { pieces: format.number(quantity), price: moneyText(words, unitPrice) })}
                    {Number(discountPercent) > 0 ? `, ${t("confirmations.what.discount", { percent: percentText(words, discountPercent), sum: moneyText(words, discountAmount) })}` : ""}
                  </p>
                </div>
                <p className="tabular-nums">{moneyText(words, total)}</p>
              </li>
            ))}
          </ul>
        </div>
        <SumLines sum={sum} vatPercent={vatPercent} />
      </CardContent>
    </Card>
  );
}

interface ConfirmationProps {
  draft: ConfirmationDraft;
  heading: RefObject<HTMLHeadingElement | null>;
  // Reads the draft again: it may not be what is on screen
  recheck: () => void;
}

function Confirmation({ draft, heading, recheck }: ConfirmationProps) {
  const { t } = useWords();
  const { orderId, missing } = draft;
  const given = useLoad(useCallback((signal: AbortSignal) => fetchConfirmations(orderId, signal), [orderId]));
  // Given, or maybe given with only the answer lost
  const refresh = () => {
    recheck();
    void given.refresh();
  };
  return (
    <div className="space-y-6">
      <PageHeader title={t("confirmations.title", { number: orderId })} headingRef={heading}
        description={<Link to={orderPath(orderId)} className={LINK}>{t("confirmations.toOrder")}</Link>} />
      <MissingNote orderId={orderId} title={t("confirmations.missingTitle")} missing={missing} />
      <ConfirmedCard draft={draft} />
      <ConfirmationTermsCard draft={draft} onGiven={refresh} onFailed={refresh} />
      <ConfirmationsCard loaded={given} />
    </div>
  );
}

function ConfirmationLoader({ orderId }: { orderId: number }) {
  const { t } = useWords();
  const { state, reload, recheck } = useLoad(useCallback((signal: AbortSignal) => fetchConfirmationDraft(orderId, signal), [orderId]));
  const readAgain = useCallback(() => void recheck(), [recheck]);
  const heading = usePageHeading(state.kind !== "loading");
  if (state.kind === "loading") return <LoadingFallback className="py-12" label={t("confirmations.loading")} />;
  if (state.kind === "error") {
    const { error } = state;
    const status = error instanceof ApiError && error.failure.kind === "status" ? error.failure.status : null;
    if (status === 404) return <Gone />;
    // The one conflict a draft has: nothing is approved
    if (status === 409) {
      return (
        <PageState kind="empty" headingLevel={1} title={t("confirmations.notApproved")} description={t("confirmations.notApprovedHint")}
          action={<Link to={orderPath(orderId)} className={buttonVariants()}>{t("confirmations.toOrder")}</Link>} />
      );
    }
    return (
      <ErrorNote error={confirmationErrorOf(error)}>
        <Button variant="outline" size="sm" className="relative touch-target" onClick={reload}>{t("common.retry")}</Button>
      </ErrorNote>
    );
  }
  return <Confirmation draft={state.value} heading={heading} recheck={readAgain} />;
}

function Gone() {
  const { t } = useWords();
  return (
    <PageState kind="not-found" headingLevel={1} title={t("orders.gone")}
      action={<Link to={PATHS.orders} className={buttonVariants()}>{t("orders.toList")}</Link>} />
  );
}

// The next confirmation of an order (stage 10, step 4, docs/integrations.md, «Підтвердження»): what the offer approved has of
// the client and the products, the delivery, a preview, and the confirmations given before it
export function ConfirmationPage() {
  const orderId = orderIdOf(useParams().orderId);
  return orderId === null ? <Gone /> : <ConfirmationLoader key={confirmationPath(orderId)} orderId={orderId} />;
}
