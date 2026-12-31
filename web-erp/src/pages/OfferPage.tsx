import { type RefObject, useCallback, useRef } from "react";
import { Link, useParams } from "react-router";
import { PageHeader } from "@/components/erp/page-header";
import { LoadingFallback, PageState } from "@/components/erp/page-state";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import { STATUS_ICONS } from "@/lib/icons";
import { hasUnsavedChanges } from "@/lib/page-reload";
import { ApiError } from "@/core/api";
import type { Missing, OfferDraft } from "@/core/offers-api";
import { offerErrorOf } from "@/core/offers-text";
import { orderIdOf } from "@/core/orders-form";
import { useWords } from "@/core/words";
import { fetchOfferDraft, fetchOffers } from "@/app/api";
import { ErrorNote } from "@/app/ErrorNote";
import { usePageHeading } from "@/app/page-heading";
import { useSignedInUser } from "@/app/session";
import { offerPath, orderPath, PATHS } from "@/app/Shell";
import { useLoad } from "@/app/use-load";
import { OfferItemCard } from "@/offers/OfferItemCard";
import { OffersCard } from "@/offers/OffersCard";
import { OfferTermsCard } from "@/offers/OfferTermsCard";
import { LeaveGuard } from "@/orders/LeaveGuard";
import { useOrderChanges } from "@/orders/use-order-changes";

const LINK = "relative touch-target text-sm text-primary underline-offset-4 hover:underline";

function MissingNote({ orderId, missing }: { orderId: number; missing: Missing[] }) {
  const { t } = useWords();
  const { role } = useSignedInUser();
  if (!missing.length) return null;
  const Icon = STATUS_ICONS.warning;
  const isOrders = missing.includes("no-items") || missing.includes("no-price");
  return (
    <Alert variant="warning">
      <Icon aria-hidden />
      <AlertTitle>{t("offers.missing.title")}</AlertTitle>
      <AlertDescription>
        <ul className="list-disc pl-4">{missing.map((each) => <li key={each}>{t(`offers.missing.${each}`)}</li>)}</ul>
        <div className="mt-2 flex flex-wrap gap-x-4 gap-y-2 font-medium">
          {isOrders ? <Link to={orderPath(orderId)}>{t("offers.missing.toOrder")}</Link> : null}
          {missing.includes("no-seller") && role === "admin" ? <Link to={PATHS.documentSettings}>{t("offers.missing.toSettings")}</Link> : null}
          {missing.includes("no-manager") ? <Link to={PATHS.account}>{t("offers.missing.toAccount")}</Link> : null}
        </div>
      </AlertDescription>
    </Alert>
  );
}

interface OfferProps {
  draft: OfferDraft;
  heading: RefObject<HTMLHeadingElement | null>;
  // The answer of a change, put on screen at once
  onDraft: (draft: OfferDraft) => void;
  // Reads the draft again: it may not be what is on screen
  recheck: () => void;
}

function Offer({ draft, heading, onDraft, recheck }: OfferProps) {
  const { t } = useWords();
  const { orderId, items, missing } = draft;
  const given = useLoad(useCallback((signal: AbortSignal) => fetchOffers(orderId, signal), [orderId]));
  // Of the last answer, which may not be drawn yet when the preview is asked for; null: what is drawn is the last
  const version = useRef<string | null>(null);
  const onAnswer = useCallback((answer: OfferDraft) => {
    version.current = answer.version;
    onDraft(answer);
  }, [onDraft]);
  const readAgain = useCallback(() => {
    version.current = null;
    recheck();
  }, [recheck]);
  const { run, settled } = useOrderChanges<OfferDraft>(onAnswer, readAgain);
  const refresh = () => {
    readAgain();
    void given.refresh();
  };
  return (
    <div className="space-y-6">
      <PageHeader title={t("offers.title", { number: orderId })} headingRef={heading}
        description={<Link to={orderPath(orderId)} className={LINK}>{t("offers.toOrder")}</Link>} />
      <MissingNote orderId={orderId} missing={missing} />
      {items.length ? (
        <section aria-label={t("offers.products")} className="min-w-0 space-y-4">
          <h2 className="text-lg font-semibold">{t("offers.products")}</h2>
          {items.map((item) => <OfferItemCard key={item.itemId} orderId={orderId} item={item} run={run} />)}
        </section>
      ) : null}
      <OfferTermsCard draft={draft} onGiven={refresh}
        // A text refused by its field was not sent at all, so nothing failed: it is only still unsaved
        saved={async () => (await settled() && !hasUnsavedChanges() ? version.current ?? draft.version : null)}
        // It may have been given with only the answer lost
        onFailed={refresh} />
      <OffersCard loaded={given} />
      <LeaveGuard settled={settled} />
    </div>
  );
}

function OfferLoader({ orderId }: { orderId: number }) {
  const { t } = useWords();
  const { state, reload, recheck, replace } = useLoad(useCallback((signal: AbortSignal) => fetchOfferDraft(orderId, signal), [orderId]));
  const readAgain = useCallback(() => void recheck(), [recheck]);
  const heading = usePageHeading(state.kind !== "loading");
  if (state.kind === "loading") return <LoadingFallback className="py-12" label={t("offers.loading")} />;
  if (state.kind === "error") {
    const { error } = state;
    return error instanceof ApiError && error.failure.kind === "status" && error.failure.status === 404 ? <Gone /> : (
      <ErrorNote error={offerErrorOf(error)}>
        <Button variant="outline" size="sm" className="relative touch-target" onClick={reload}>{t("common.retry")}</Button>
      </ErrorNote>
    );
  }
  return <Offer draft={state.value} heading={heading} onDraft={replace} recheck={readAgain} />;
}

function Gone() {
  const { t } = useWords();
  return (
    <PageState kind="not-found" headingLevel={1} title={t("orders.gone")}
      action={<Link to={PATHS.orders} className={buttonVariants()}>{t("orders.toList")}</Link>} />
  );
}

// The next offer of an order (stage 10, step 3, docs/integrations.md, «Пропозиції»): what it says and shows of each product,
// its terms, a preview, and the offers given before it
export function OfferPage() {
  const orderId = orderIdOf(useParams().orderId);
  return orderId === null ? <Gone /> : <OfferLoader key={offerPath(orderId)} orderId={orderId} />;
}
