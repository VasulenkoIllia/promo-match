import { useId, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { announce } from "@/lib/announce";
import { MAX_PREPAYMENT_PERCENT, type PrepaymentDraft, type PrepaymentTerms } from "@/core/invoices-api";
import { invoiceErrorOf, typedPercent } from "@/core/invoices-text";
import { moneyText } from "@/core/orders-text";
import { useWords } from "@/core/words";
import { givePrepayment, previewPrepayment } from "@/app/api";
import { TextField } from "@/app/TextField";
import { DocumentActions, NotSent } from "@/documents/DocumentActions";
import { useInvoiceDays } from "@/invoices/use-invoice-days";
import { SumLines } from "@/orders/SumLines";

interface PrepaymentTermsCardProps {
  draft: PrepaymentDraft;
  onGiven: () => void;
  // The approval may not be what is on screen
  onFailed: () => void;
}

// What part of the sum the client is asked for and when to pay it, a preview of the invoice, and the button that gives it a
// number for good
export function PrepaymentTermsCard({ draft, onGiven, onFailed }: PrepaymentTermsCardProps) {
  const words = useWords();
  const { t } = words;
  const id = useId();
  const { orderId, version, issuedOn, vatPercent, parts, manager, missing } = draft;
  const [typed, setTyped] = useState(String(draft.percent));
  const percent = typedPercent(typed);
  const isWhole = percent === MAX_PREPAYMENT_PERCENT;
  // The whole sum before the delivery is to be paid at once, as in the client's samples
  const { day, days, read } = useInvoiceDays({ issuedOn, deliveredOn: "", isDayOptional: true, paymentDays: isWhole ? 0 : draft.paymentDays });
  const part = percent === null ? undefined : parts[percent - 1];
  const terms = (): PrepaymentTerms => {
    if (percent === null) throw new NotSent((words) => words.t("invoices.invalid.percent", { max: MAX_PREPAYMENT_PERCENT }));
    const { deliveredOn, paymentDays } = read();
    return { percent, deliveredOn: deliveredOn || null, paymentDays, version };
  };
  const give = async () => {
    const { invoice } = await givePrepayment(orderId, terms());
    announce(t("invoices.terms.given", { number: invoice.number }));
    onGiven();
  };
  // A percent mistyped cannot be put right once it is given
  const question = [
    part ? t("invoices.prepayment.giveSum", { percent, sum: moneyText(words, part.gross) }) : "", t("invoices.prepayment.giveText"),
  ].filter(Boolean).join(" ");
  return (
    <Card>
      <CardHeader><CardTitle><h2>{t("invoices.terms.title")}</h2></CardTitle></CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-wrap gap-4">
          <TextField id={`${id}-percent`} className="w-full max-w-xs" inputMode="numeric" autoComplete="off" label={t("invoices.prepayment.percent")}
            hint={t("invoices.prepayment.percentHint")} error={percent === null ? t("invoices.invalid.percent", { max: MAX_PREPAYMENT_PERCENT }) : null} value={typed}
            onChange={setTyped} />
          <TextField className="w-full max-w-xs" inputMode="numeric" autoComplete="off" label={t("invoices.terms.paymentDays")}
            hint={t("invoices.terms.paymentDaysHint")} {...days} />
          <TextField className="w-full max-w-xs" type="date" label={t("invoices.prepayment.deliveredOn")}
            hint={t("invoices.prepayment.deliveredOnHint")} {...day} />
        </div>
        {/* There from the start, so that a screen reader says the sum of another percent */}
        <div aria-live="polite" aria-atomic="true" className="space-y-2">
          <h3 className="font-medium">{t("invoices.prepayment.sum")}</h3>
          {part ? <SumLines sum={part} vatPercent={vatPercent} /> : <p className="text-muted-foreground">{t("invoices.prepayment.noSum")}</p>}
        </div>
        {manager === null ? null : <p className="break-words">{t("confirmations.terms.manager", { name: manager })}</p>}
        <DocumentActions isOff={missing.length > 0} preview={async () => previewPrepayment(orderId, terms())} give={give} errorOf={invoiceErrorOf} onFailed={onFailed}
          words={{ give: t("invoices.terms.give"), title: t("invoices.terms.giveTitle"), text: question }} />
      </CardContent>
    </Card>
  );
}
