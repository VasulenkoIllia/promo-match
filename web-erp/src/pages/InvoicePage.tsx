import { Link, useNavigate, useParams } from "react-router";
import { PageHeader } from "@/components/erp/page-header";
import type { InvoiceDraft } from "@/core/invoices-api";
import { invoiceErrorOf } from "@/core/invoices-text";
import { orderIdOf } from "@/core/orders-form";
import { useWords } from "@/core/words";
import { fetchInvoiceDraft } from "@/app/api";
import { deliveryNotePath, invoicePath, orderPath } from "@/app/Shell";
import { DraftLoader, type DraftShown, OrderGone } from "@/documents/DraftLoader";
import { MissingNote } from "@/documents/MissingNote";
import { OrderedCard } from "@/documents/OrderedCard";
import { AddressNote } from "@/invoices/AddressNote";
import { DeductionCard } from "@/invoices/DeductionCard";
import { InvoiceTermsCard } from "@/invoices/InvoiceTermsCard";

const LINK = "relative touch-target text-sm text-primary underline-offset-4 hover:underline";

function Invoice({ draft, heading, recheck }: DraftShown<InvoiceDraft>) {
  const { t } = useWords();
  const navigate = useNavigate();
  const { orderId, missing, deliveryNoteNumber, client, isAddressMissing, products, isPerson, vatPercent, sum, prepayment } = draft;
  return (
    <div className="space-y-6">
      <PageHeader title={t(prepayment ? "invoices.finalTitle" : "invoices.title", { number: orderId })} headingRef={heading}
        description={<Link to={orderPath(orderId)} className={LINK}>{t("documents.toOrder")}</Link>} />
      <MissingNote orderId={orderId} title={t("invoices.missingTitle")} missing={missing} />
      {isAddressMissing ? <AddressNote text={t("invoices.addressMissing")} /> : null}
      <OrderedCard title={t("invoices.what.title")} from={t("invoices.what.from", { number: deliveryNoteNumber })} client={client} products={products}
        prices={{ isPerson, vatPercent, sum }} />
      {prepayment ? <DeductionCard draft={draft} prepayment={prepayment} /> : null}
      {/* One an order: what was given and its payments are on the order's page */}
      <InvoiceTermsCard draft={draft} onGiven={() => void navigate(orderPath(orderId))} onFailed={recheck} />
    </div>
  );
}

// The invoice of an order after its delivery (stage 10, steps 5 and 6, docs/integrations.md, «Рахунки й оплати»): what the
// client pays for, what was asked for before and is taken off, when it was delivered and when to pay, and a preview
export function InvoicePage() {
  const { t } = useWords();
  const orderId = orderIdOf(useParams().orderId);
  if (orderId === null) return <OrderGone />;
  return (
    <DraftLoader key={invoicePath(orderId)} orderId={orderId} load={fetchInvoiceDraft} loading={t("invoices.loading")} errorOf={invoiceErrorOf}
      refusals={{
        "not-approved": {
          title: t("confirmations.notApproved"), hint: t("confirmations.notApprovedHint"), to: orderPath(orderId), action: t("documents.toOrder"),
        },
        "not-delivered": {
          title: t("invoices.notDelivered"), hint: t("invoices.notDeliveredHint"), to: deliveryNotePath(orderId), action: t("deliveryNotes.list.prepare"),
        },
        "prepayment-differs": {
          title: t("invoices.prepaymentDiffers"), hint: t("invoices.prepaymentDiffersHint"), to: orderPath(orderId), action: t("documents.toOrder"),
        },
        "prepayment-exceeds": {
          title: t("invoices.prepaymentExceeds"), hint: t("invoices.prepaymentExceedsHint"), to: orderPath(orderId), action: t("documents.toOrder"),
        },
        invoiced: { title: t("invoices.invoiced"), hint: t("invoices.invoicedHint"), to: orderPath(orderId), action: t("documents.toOrder") },
      }}>
      {(shown) => <Invoice {...shown} />}
    </DraftLoader>
  );
}
