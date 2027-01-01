import { useId, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { announce } from "@/lib/announce";
import { type InvoiceDraft, type InvoiceTerms, MAX_PAYMENT_DAYS } from "@/core/invoices-api";
import { deliveryDays, invoiceErrorOf, isDayWithin, typedPaymentDays } from "@/core/invoices-text";
import { useWords } from "@/core/words";
import { giveInvoice, previewInvoice } from "@/app/api";
import { TextField } from "@/app/TextField";
import { DocumentActions, NotSent } from "@/documents/DocumentActions";

interface InvoiceTermsCardProps {
  draft: InvoiceDraft;
  onGiven: () => void;
  // The approval may not be what is on screen
  onFailed: () => void;
}

// When the goods were delivered and when to pay, a preview of the invoice, and the button that gives it a number for good
export function InvoiceTermsCard({ draft, onGiven, onFailed }: InvoiceTermsCardProps) {
  const { t } = useWords();
  const id = useId();
  const { orderId, version, manager, missing } = draft;
  // null: as the draft has it
  const [typedDay, setTypedDay] = useState<string | null>(null);
  const [typedDays, setTypedDays] = useState<string | null>(null);
  const deliveredOn = typedDay ?? draft.deliveredOn;
  const days = typedDays ?? String(draft.paymentDays);
  const paymentDays = typedPaymentDays(days);
  const deliveryRange = deliveryDays(draft.issuedOn);
  const isDayRight = isDayWithin(deliveredOn, deliveryRange);
  const terms = (): InvoiceTerms => {
    if (!isDayRight) throw new NotSent((words) => words.t("invoices.invalid.deliveredOn"));
    if (paymentDays === null) throw new NotSent((words) => words.t("invoices.invalid.paymentDays", { max: MAX_PAYMENT_DAYS }));
    return { deliveredOn, paymentDays, version };
  };
  const give = async () => {
    const { invoice } = await giveInvoice(orderId, terms());
    announce(t("invoices.terms.given", { number: invoice.number }));
    onGiven();
  };
  return (
    <Card>
      <CardHeader><CardTitle><h2>{t("invoices.terms.title")}</h2></CardTitle></CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-wrap gap-4">
          <TextField id={`${id}-delivered`} className="w-44" type="date" {...deliveryRange} label={t("invoices.terms.deliveredOn")}
            error={isDayRight ? null : t("invoices.invalid.deliveredOn")} value={deliveredOn} onChange={setTypedDay} />
          <TextField id={`${id}-days`} className="w-full max-w-xs" inputMode="numeric" autoComplete="off" label={t("invoices.terms.paymentDays")}
            hint={t("invoices.terms.paymentDaysHint")} error={paymentDays === null ? t("invoices.invalid.paymentDays", { max: MAX_PAYMENT_DAYS }) : null} value={days}
            onChange={setTypedDays} />
        </div>
        {manager === null ? null : <p className="break-words">{t("confirmations.terms.manager", { name: manager })}</p>}
        <DocumentActions isOff={missing.length > 0} preview={async () => previewInvoice(orderId, terms())} give={give} errorOf={invoiceErrorOf} onFailed={onFailed}
          words={{ give: t("invoices.terms.give"), title: t("invoices.terms.giveTitle"), text: t("invoices.terms.giveText") }} />
      </CardContent>
    </Card>
  );
}
