import { type ReactNode, useRef } from "react";
import { Button } from "@/components/ui/button";
import { announce } from "@/lib/announce";
import type { OrderItem, OrderQuantity, QuantityChange } from "@/core/orders-api";
import {
  CENT_DECIMALS, COST_DECIMALS, decimalFieldText, MAX_MARKUP_PERCENT, typedDecimal, typedQuantity,
} from "@/core/orders-form";
import { costText, moneyText, orderErrorOf, percentText, purchaseNote } from "@/core/orders-text";
import { useWords } from "@/core/words";
import { changeOrderQuantity, removeOrderQuantity, takeOrderListPrice } from "@/app/api";
import { ErrorNote } from "@/app/ErrorNote";
import { isFocusGoing } from "./focus";
import { SavedField } from "./SavedField";
import { type RunChange, useOrderAction } from "./use-order-changes";

// What the server computed, beside the fields it is computed from
function Computed({ label, value, children }: { label: string; value: string | null; children?: ReactNode }) {
  return (
    <div className="min-w-0 space-y-2 text-sm">
      <p className="font-medium">{label}</p>
      <div className="space-y-1">
        <p className="font-medium break-words tabular-nums">{value}</p>
        {children}
      </div>
    </div>
  );
}

const Small = ({ children }: { children: ReactNode }) => <p className="break-words text-muted-foreground">{children}</p>;

interface QuantityFieldsProps {
  orderId: number;
  item: OrderItem;
  quantity: OrderQuantity;
  isPerson: boolean;
  run: RunChange;
  // The quantity goes, and the focus was in it
  onRemoved: () => void;
}

// One quantity of a product: what it costs us, what the user puts on it and what the client pays
export function QuantityFields({ orderId, item, quantity, isPerson, run, onRemoved }: QuantityFieldsProps) {
  const words = useWords();
  const { t, format } = words;
  const { isPending, error, act, clear } = useOrderAction(run);
  const row = useRef<HTMLDivElement>(null);
  const formatted = format.number(quantity.quantity);
  const fieldText = (value: string | null, minDecimals: number) => decimalFieldText(value, minDecimals, format.locale);
  const save = async (change: QuantityChange) => {
    await run(() => changeOrderQuantity(orderId, item.id, quantity.id, change));
    // What a button could not do before may be possible now
    clear();
  };

  // A decimal field; an emptied one is none, or nothing where a number has to stand
  const decimalField = (key: "purchasePrice" | "printCost" | "otherCost" | "markupPercent" | "netPrice", hint?: string) => {
    const isCost = key === "purchasePrice" || key === "printCost";
    const isRequired = key === "printCost" || key === "otherCost";
    return (
      <SavedField<string | null>
        label={t(`orders.quantities.${key}`)}
        value={fieldText(quantity[key], key === "markupPercent" ? 0 : CENT_DECIMALS)}
        parse={(text) => {
          const typed = typedDecimal(text, isCost ? COST_DECIMALS : CENT_DECIMALS, key === "markupPercent" ? MAX_MARKUP_PERCENT : undefined);
          return typed === null && isRequired ? "0" : typed;
        }}
        invalidText={key === "markupPercent" ? t("orders.quantities.markupInvalid", { max: MAX_MARKUP_PERCENT })
          : t(isCost ? "orders.quantities.costInvalid" : "orders.quantities.centsInvalid")}
        errorOf={orderErrorOf}
        onSave={(value) => save({ [key]: value })}
        hint={hint}
      />
    );
  };
  // Of the markup and the price, the one the other gives
  const pairHint = (own: "markup" | "net") => {
    if (quantity.pricedBy === null) return own === "markup" ? t("orders.quantities.noPrice") : undefined;
    return quantity.pricedBy !== own && quantity[own === "markup" ? "markupPercent" : "netPrice"] !== null ? t("orders.quantities.computed") : undefined;
  };
  const takeList = async () => {
    if (await act(() => takeOrderListPrice(orderId, item.id, quantity.id), "noListPrice")) announce(t("orders.quantities.listTaken"));
  };
  const remove = async () => {
    if (!await act(() => removeOrderQuantity(orderId, item.id, quantity.id), "onlyQuantity")) return;
    announce(t("orders.quantities.removed", { formatted }));
    if (isFocusGoing(row.current)) onRemoved();
  };

  return (
    <div ref={row} role="group" aria-label={t("orders.quantities.groupOf", { name: item.name, formatted })} className="space-y-3 border-t py-4 last:pb-0">
      <div className="grid grid-cols-2 items-start gap-x-3 gap-y-4 @2xl:grid-cols-4 @6xl:grid-cols-8">
        <SavedField<number>
          label={t("orders.quantities.quantity")}
          value={String(quantity.quantity)}
          parse={typedQuantity}
          invalidText={t("orders.quantities.quantityInvalid")}
          errorOf={(caught) => orderErrorOf(caught, "quantityTwice")}
          onSave={(value) => save({ quantity: value })}
        />
        {decimalField("purchasePrice", purchaseNote(words, quantity))}
        {decimalField("printCost")}
        {decimalField("otherCost")}
        <Computed label={t("orders.quantities.unitCost")} value={quantity.unitCost === null ? null : costText(words, quantity.unitCost)}>
          <Small>{quantity.runCost === null ? t("orders.quantities.noCost") : t("orders.quantities.runCost", { sum: moneyText(words, quantity.runCost) })}</Small>
        </Computed>
        {decimalField("markupPercent", pairHint("markup"))}
        {decimalField("netPrice", pairHint("net"))}
        <Computed label={t(isPerson ? "orders.quantities.totalWithVat" : "orders.quantities.total")} value={quantity.total === null ? null : moneyText(words, quantity.total)}>
          {quantity.total === null ? <Small>{t("orders.quantities.noTotal")}</Small> : null}
          {isPerson && quantity.unitPrice !== null ? <Small>{t("orders.quantities.unitWithVat", { price: moneyText(words, quantity.unitPrice) })}</Small> : null}
          {Number(quantity.discountAmount) > 0 && quantity.discountAmount !== null
            ? <Small>{t("orders.quantities.discountIs", { percent: percentText(words, item.discountPercent), sum: moneyText(words, quantity.discountAmount) })}</Small> : null}
        </Computed>
      </div>
      {item.modelId !== null || item.quantities.length > 1 ? (
        <div className="flex flex-wrap gap-2">
          {item.modelId === null ? null : (
            <Button type="button" size="sm" variant="outline" className="relative touch-target" disabled={isPending} focusableWhenDisabled
              aria-label={t("orders.quantities.takeListOf", { formatted })} onClick={() => void takeList()}>
              {t("orders.quantities.takeList")}
            </Button>
          )}
          {item.quantities.length > 1 ? (
            <Button type="button" size="sm" variant="outline" className="relative touch-target" disabled={isPending} focusableWhenDisabled
              aria-label={t("orders.quantities.removeOf", { formatted })} onClick={() => void remove()}>
              {t("orders.quantities.remove")}
            </Button>
          ) : null}
        </div>
      ) : null}
      {error ? <ErrorNote error={error} /> : null}
    </div>
  );
}
