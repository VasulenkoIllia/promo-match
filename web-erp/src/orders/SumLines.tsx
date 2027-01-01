import type { OrderSum } from "@/core/orders-api";
import { moneyText, percentText } from "@/core/orders-text";
import { useWords } from "@/core/words";

interface SumLinesProps {
  sum: NonNullable<OrderSum["sum"]>;
  vatPercent: string;
}

// Net, VAT and gross, as the client's document ends
export function SumLines({ sum, vatPercent }: SumLinesProps) {
  const words = useWords();
  const { t } = words;
  const lines = [
    { label: t("orders.sum.net"), value: sum.net }, { label: t("orders.sum.vat", { percent: percentText(words, vatPercent) }), value: sum.vat },
    { label: t("orders.sum.gross"), value: sum.gross },
  ];
  return (
    <dl className="max-w-sm space-y-2">
      {lines.map(({ label, value }) => (
        <div key={label} className="flex justify-between gap-4 last:border-t last:pt-2 last:font-medium">
          <dt>{label}</dt>
          <dd className="text-right tabular-nums">{moneyText(words, value)}</dd>
        </div>
      ))}
    </dl>
  );
}
