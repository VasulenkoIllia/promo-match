import { useCallback } from "react";
import { Link, useParams } from "react-router";
import { PageHeader } from "@/components/erp/page-header";
import type { ConfirmationDraft } from "@/core/confirmations-api";
import { confirmationErrorOf } from "@/core/confirmations-text";
import { orderIdOf } from "@/core/orders-form";
import { useWords } from "@/core/words";
import { fetchConfirmationDraft, fetchConfirmations } from "@/app/api";
import { confirmationPath, orderPath } from "@/app/Shell";
import { useLoad } from "@/app/use-load";
import { ConfirmationsCard } from "@/confirmations/ConfirmationsCard";
import { ConfirmationTermsCard } from "@/confirmations/ConfirmationTermsCard";
import { DraftLoader, type DraftShown, OrderGone } from "@/documents/DraftLoader";
import { MissingNote } from "@/documents/MissingNote";
import { OrderedCard } from "@/documents/OrderedCard";

const LINK = "relative touch-target text-sm text-primary underline-offset-4 hover:underline";

function Confirmation({ draft, heading, recheck }: DraftShown<ConfirmationDraft>) {
  const { t } = useWords();
  const { orderId, missing, offerNumber, client, products, isPerson, vatPercent, sum } = draft;
  const given = useLoad(useCallback((signal: AbortSignal) => fetchConfirmations(orderId, signal), [orderId]));
  // Given, or maybe given with only the answer lost
  const refresh = () => {
    recheck();
    void given.refresh();
  };
  return (
    <div className="space-y-6">
      <PageHeader title={t("confirmations.title", { number: orderId })} headingRef={heading}
        description={<Link to={orderPath(orderId)} className={LINK}>{t("documents.toOrder")}</Link>} />
      <MissingNote orderId={orderId} title={t("confirmations.missingTitle")} missing={missing} />
      <OrderedCard title={t("confirmations.what.title")} from={t("confirmations.what.from", { number: offerNumber })} client={client} products={products}
        prices={{ isPerson, vatPercent, sum }} />
      <ConfirmationTermsCard draft={draft} onGiven={refresh} onFailed={refresh} />
      <ConfirmationsCard loaded={given} />
    </div>
  );
}

// The next confirmation of an order (stage 10, step 4, docs/integrations.md, «Підтвердження»): what the offer approved has of
// the client and the products, the delivery, a preview, and the confirmations given before it
export function ConfirmationPage() {
  const { t } = useWords();
  const orderId = orderIdOf(useParams().orderId);
  if (orderId === null) return <OrderGone />;
  return (
    <DraftLoader key={confirmationPath(orderId)} orderId={orderId} load={fetchConfirmationDraft} loading={t("confirmations.loading")} errorOf={confirmationErrorOf}
      refusals={{
        "not-approved": {
          title: t("confirmations.notApproved"), hint: t("confirmations.notApprovedHint"), to: orderPath(orderId), action: t("documents.toOrder"),
        },
      }}>
      {(shown) => <Confirmation {...shown} />}
    </DraftLoader>
  );
}
