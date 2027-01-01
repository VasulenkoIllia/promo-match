import { Alert, AlertDescription } from "@/components/ui/alert";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { STATUS_ICONS } from "@/lib/icons";
import type { InvoiceDraft } from "@/core/invoices-api";
import { isNothing } from "@/core/invoices-text";
import { moneyText } from "@/core/orders-text";
import { useWords } from "@/core/words";

interface DeductionCardProps {
  draft: Pick<InvoiceDraft, "sum" | "left">;
  prepayment: NonNullable<InvoiceDraft["prepayment"]>;
}

// What a final invoice takes off the sum and what is left to pay, and whether the client has paid what is taken off, or more
export function DeductionCard({ draft: { sum, left }, prepayment: { number, percent, sum: asked, left: unpaid, overpaid } }: DeductionCardProps) {
  const words = useWords();
  const { t } = words;
  const Icon = STATUS_ICONS.warning;
  const warning = [
    isNothing(unpaid) ? null : t("invoices.deduction.unpaid", { number, left: moneyText(words, unpaid) }),
    isNothing(overpaid) ? null : t("invoices.deduction.overpaid", { number, sum: moneyText(words, overpaid) }),
  ].find((text) => text !== null);
  const lines = [
    { label: t("invoices.deduction.sum"), value: moneyText(words, sum.gross) },
    { label: t("invoices.deduction.asked", { number, percent }), value: moneyText(words, `-${asked.gross}`) },
    { label: t("invoices.deduction.left"), value: moneyText(words, left.gross) },
  ];
  return (
    <Card>
      <CardHeader><CardTitle><h2>{t("invoices.deduction.title")}</h2></CardTitle></CardHeader>
      <CardContent className="space-y-4">
        {warning === undefined ? null : <Alert variant="warning" role="note"><Icon aria-hidden /><AlertDescription>{warning}</AlertDescription></Alert>}
        <dl className="max-w-sm space-y-2">
          {lines.map(({ label, value }) => (
            <div key={label} className="flex justify-between gap-4 last:border-t last:pt-2 last:font-medium">
              <dt>{label}</dt>
              <dd className="text-right tabular-nums">{value}</dd>
            </div>
          ))}
        </dl>
      </CardContent>
    </Card>
  );
}
