import { useCallback } from "react";
import { Link, useParams } from "react-router";
import { PageHeader } from "@/components/erp/page-header";
import type { DeliveryNoteDraft } from "@/core/delivery-notes-api";
import { deliveryNoteErrorOf } from "@/core/delivery-notes-text";
import { orderIdOf } from "@/core/orders-form";
import { useWords } from "@/core/words";
import { fetchDeliveryNoteDraft, fetchDeliveryNotes } from "@/app/api";
import { confirmationPath, deliveryNotePath, orderPath } from "@/app/Shell";
import { useLoad } from "@/app/use-load";
import { DeliveryNotesCard } from "@/delivery-notes/DeliveryNotesCard";
import { DeliveryNoteTermsCard } from "@/delivery-notes/DeliveryNoteTermsCard";
import { DraftLoader, type DraftShown, OrderGone } from "@/documents/DraftLoader";
import { MissingNote } from "@/documents/MissingNote";
import { OrderedCard } from "@/documents/OrderedCard";
import { AddressNote } from "@/invoices/AddressNote";

const LINK = "relative touch-target text-sm text-primary underline-offset-4 hover:underline";

function DeliveryNote({ draft, heading, recheck }: DraftShown<DeliveryNoteDraft>) {
  const { t } = useWords();
  const { orderId, missing, confirmationNumber, client, isAddressMissing, products } = draft;
  const given = useLoad(useCallback((signal: AbortSignal) => fetchDeliveryNotes(orderId, signal), [orderId]));
  // Given, or maybe given with only the answer lost
  const refresh = () => {
    recheck();
    void given.refresh();
  };
  return (
    <div className="space-y-6">
      <PageHeader title={t("deliveryNotes.title", { number: orderId })} headingRef={heading}
        description={<Link to={orderPath(orderId)} className={LINK}>{t("documents.toOrder")}</Link>} />
      <MissingNote orderId={orderId} title={t("deliveryNotes.missingTitle")} missing={missing} />
      {isAddressMissing ? <AddressNote text={t("deliveryNotes.addressMissing")} /> : null}
      <OrderedCard title={t("deliveryNotes.what.title")} from={t("deliveryNotes.what.from", { number: confirmationNumber })} client={client} products={products} prices={null} />
      <DeliveryNoteTermsCard draft={draft} onGiven={refresh} onFailed={refresh} />
      <DeliveryNotesCard loaded={given} />
    </div>
  );
}

// The next delivery note of an order (stage 10, step 5, docs/integrations.md, «Накладні»): what is delivered and where, a
// preview, and the delivery notes given before it
export function DeliveryNotePage() {
  const { t } = useWords();
  const orderId = orderIdOf(useParams().orderId);
  if (orderId === null) return <OrderGone />;
  return (
    <DraftLoader key={deliveryNotePath(orderId)} orderId={orderId} load={fetchDeliveryNoteDraft} loading={t("deliveryNotes.loading")} errorOf={deliveryNoteErrorOf}
      refusals={{
        "not-approved": {
          title: t("confirmations.notApproved"), hint: t("confirmations.notApprovedHint"), to: orderPath(orderId), action: t("documents.toOrder"),
        },
        "not-confirmed": {
          title: t("deliveryNotes.notConfirmed"), hint: t("deliveryNotes.notConfirmedHint"), to: confirmationPath(orderId), action: t("confirmations.list.prepare"),
        },
      }}>
      {(shown) => <DeliveryNote {...shown} />}
    </DraftLoader>
  );
}
