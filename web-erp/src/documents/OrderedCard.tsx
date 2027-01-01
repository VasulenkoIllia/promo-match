import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { ConfirmedProduct } from "@/core/confirmations-api";
import type { ListedProduct } from "@/core/delivery-notes-api";
import type { OrderSum } from "@/core/orders-api";
import { moneyText, percentText } from "@/core/orders-text";
import { useWords } from "@/core/words";
import { ProductNote } from "@/confirmations/ProductNote";
import { SumLines } from "@/orders/SumLines";

function ProductLine({ product }: { product: ListedProduct | ConfirmedProduct }) {
  const words = useWords();
  const { t, format } = words;
  const { title, features, printNote, quantity } = product;
  const pieces = format.number(quantity);
  return (
    <li className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-3 first:pt-0">
      <div className="min-w-0 space-y-1">
        <p className="font-medium break-words">{title}</p>
        <ProductNote features={features} printNote={printNote} />
        {"total" in product ? (
          <p>
            {t("documents.what.line", { pieces, price: moneyText(words, product.unitPrice) })}
            {Number(product.discountPercent) > 0
              ? `, ${t("documents.what.discount", { percent: percentText(words, product.discountPercent), sum: moneyText(words, product.discountAmount) })}` : ""}
          </p>
        ) : null}
      </div>
      <p className="tabular-nums">{"total" in product ? moneyText(words, product.total) : t("documents.what.pieces", { pieces })}</p>
    </li>
  );
}

interface OrderedCardProps {
  title: string;
  // Which document the data is of
  from: string;
  // A line each
  client: string[];
  products: (ListedProduct | ConfirmedProduct)[];
  // null: the document names no price
  prices: { isPerson: boolean; vatPercent: string; sum: NonNullable<OrderSum["sum"]> } | null;
}

// Who a document after the offer is for and what it has of the order
export function OrderedCard({ title, from, client, products, prices }: OrderedCardProps) {
  const { t } = useWords();
  return (
    <Card>
      <CardHeader><CardTitle><h2>{title}</h2></CardTitle></CardHeader>
      <CardContent className="space-y-4">
        <p className="text-muted-foreground">{from}</p>
        <div className="space-y-1">
          <h3 className="font-medium">{t("documents.what.client")}</h3>
          <p className="break-words whitespace-pre-line">{client.join("\n")}</p>
        </div>
        <div className="space-y-2">
          <h3 className="font-medium">{t("documents.what.products")}</h3>
          <p className="text-muted-foreground">{prices ? t(prices.isPerson ? "confirmations.approval.withVat" : "confirmations.approval.net") : t("documents.what.noPrices")}</p>
          <ul className="divide-y">{products.map((product, index) => <ProductLine key={index} product={product} />)}</ul>
        </div>
        {prices ? <SumLines sum={prices.sum} vatPercent={prices.vatPercent} /> : null}
      </CardContent>
    </Card>
  );
}
