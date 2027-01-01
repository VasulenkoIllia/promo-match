import { Link, useNavigate, useParams } from "react-router";
import { PageHeader } from "@/components/erp/page-header";
import type { PrepaymentDraft } from "@/core/invoices-api";
import { invoiceErrorOf } from "@/core/invoices-text";
import { orderIdOf } from "@/core/orders-form";
import { useWords } from "@/core/words";
import { fetchPrepaymentDraft } from "@/app/api";
import { confirmationPath, orderPath, prepaymentPath } from "@/app/Shell";
import { DraftLoader, type DraftShown, OrderGone } from "@/documents/DraftLoader";
import { MissingNote } from "@/documents/MissingNote";
import { OrderedCard } from "@/documents/OrderedCard";
import { AddressNote } from "@/invoices/AddressNote";
import { PrepaymentTermsCard } from "@/invoices/PrepaymentTermsCard";

const LINK = "relative touch-target text-sm text-primary underline-offset-4 hover:underline";

function Prepayment({ draft, heading, recheck }: DraftShown<PrepaymentDraft>) {
  const { t } = useWords();
  const navigate = useNavigate();
  const { orderId, missing, confirmationNumber, client, isAddressMissing, products, isPerson, vatPercent, sum } = draft;
  return (
    <div className="space-y-6">
      <PageHeader title={t("invoices.prepayment.title", { number: orderId })} headingRef={heading}
        description={<Link to={orderPath(orderId)} className={LINK}>{t("documents.toOrder")}</Link>} />
      <MissingNote orderId={orderId} title={t("invoices.missingTitle")} missing={missing} />
      {isAddressMissing ? <AddressNote text={t("invoices.addressMissing")} /> : null}
      <OrderedCard title={t("invoices.what.title")} from={t("invoices.prepayment.from", { number: confirmationNumber })} client={client} products={products}
        prices={{ isPerson, vatPercent, sum }} />
      {/* One an order: what was given and its payments are on the order's page */}
      <PrepaymentTermsCard draft={draft} onGiven={() => void navigate(orderPath(orderId))} onFailed={recheck} />
    </div>
  );
}

// The invoice of an order before its delivery (stage 10, step 6, docs/integrations.md, «Рахунки й оплати»): what part of the
// sum the client is asked for and when to pay it, and a preview
export function PrepaymentPage() {
  const { t } = useWords();
  const orderId = orderIdOf(useParams().orderId);
  if (orderId === null) return <OrderGone />;
  return (
    <DraftLoader key={prepaymentPath(orderId)} orderId={orderId} load={fetchPrepaymentDraft} loading={t("invoices.loading")} errorOf={invoiceErrorOf}
      refusals={{
        "not-approved": {
          title: t("confirmations.notApproved"), hint: t("confirmations.notApprovedHint"), to: orderPath(orderId), action: t("documents.toOrder"),
        },
        "not-confirmed": {
          title: t("invoices.prepayment.notConfirmed"), hint: t("invoices.prepayment.notConfirmedHint"), to: confirmationPath(orderId), action: t("confirmations.list.prepare"),
        },
        prepaid: { title: t("invoices.prepayment.prepaid"), hint: t("invoices.prepayment.prepaidHint"), to: orderPath(orderId), action: t("documents.toOrder") },
        invoiced: { title: t("invoices.invoiced"), hint: t("invoices.invoicedHint"), to: orderPath(orderId), action: t("documents.toOrder") },
      }}>
      {(shown) => <Prepayment {...shown} />}
    </DraftLoader>
  );
}
