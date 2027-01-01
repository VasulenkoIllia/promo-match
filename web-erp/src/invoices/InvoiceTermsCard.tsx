import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { announce } from "@/lib/announce";
import type { InvoiceDraft, InvoiceTerms } from "@/core/invoices-api";
import { invoiceErrorOf, isNothing } from "@/core/invoices-text";
import { useWords } from "@/core/words";
import { giveInvoice, previewInvoice } from "@/app/api";
import { TextField } from "@/app/TextField";
import { DocumentActions } from "@/documents/DocumentActions";
import { useInvoiceDays } from "@/invoices/use-invoice-days";

interface InvoiceTermsCardProps {
  draft: InvoiceDraft;
  onGiven: () => void;
  // The approval may not be what is on screen
  onFailed: () => void;
}

// When the goods were delivered and when to pay, a preview of the invoice, and the button that gives it a number for good
export function InvoiceTermsCard({ draft, onGiven, onFailed }: InvoiceTermsCardProps) {
  const { t } = useWords();
  const { orderId, version, issuedOn, deliveredOn, paymentDays, manager, missing, left } = draft;
  const { day, days, askForDay, read } = useInvoiceDays({ issuedOn, deliveredOn, paymentDays });
  const terms = (): InvoiceTerms => ({ ...read(), version });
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
          <TextField className="w-44" type="date" label={t("invoices.terms.deliveredOn")} {...day} />
          <TextField className="w-full max-w-xs" inputMode="numeric" autoComplete="off" label={t("invoices.terms.paymentDays")}
            hint={t(isNothing(left.gross) ? "invoices.terms.nothingHint" : "invoices.terms.paymentDaysHint")} {...days} />
        </div>
        {manager === null ? null : <p className="break-words">{t("confirmations.terms.manager", { name: manager })}</p>}
        <DocumentActions isOff={missing.length > 0} check={terms} onStopped={askForDay} preview={async () => previewInvoice(orderId, terms())} give={give}
          errorOf={invoiceErrorOf} onFailed={onFailed}
          words={{ give: t("invoices.terms.give"), title: t("invoices.terms.giveTitle"), text: t("invoices.terms.giveText") }} />
      </CardContent>
    </Card>
  );
}
