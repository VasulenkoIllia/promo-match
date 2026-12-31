import { type SubmitEvent, useId, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { announce } from "@/lib/announce";
import { CatalogPhoto } from "@/core/CatalogPhoto";
import type { OrderItem } from "@/core/orders-api";
import {
  CENT_DECIMALS, decimalFieldText, MAX_DISCOUNT_PERCENT, MAX_ORDER_QUANTITIES, typedDecimal, typedQuantity,
} from "@/core/orders-form";
import { orderErrorOf, productLine } from "@/core/orders-text";
import { useWords } from "@/core/words";
import { addOrderQuantity, changeOrderItem, removeOrderItem } from "@/app/api";
import { ErrorNote } from "@/app/ErrorNote";
import { TextField } from "@/app/TextField";
import { cardUrlOf } from "@/catalog/model-link";
import { isFocusGoing } from "./focus";
import { QuantityFields } from "./QuantityFields";
import { SavedField } from "./SavedField";
import { type RunChange, useOrderAction } from "./use-order-changes";

interface ItemProps {
  orderId: number;
  item: OrderItem;
  run: RunChange;
}

// The costs typed go with the product, so the button asks first
function RemoveProduct({ orderId, item, run, onRemoved }: ItemProps & { onRemoved: () => void }) {
  const { t } = useWords();
  const { name } = item;
  const { isPending, error, act, clear } = useOrderAction(run);
  const [isOpen, setIsOpen] = useState(false);
  const remove = async () => {
    if (!await act(() => removeOrderItem(orderId, item.id))) return;
    announce(t("orders.products.removed", { name }));
    onRemoved();
  };
  return (
    <Dialog open={isOpen} onOpenChange={(isNowOpen) => {
      if (isPending) return;
      clear();
      setIsOpen(isNowOpen);
    }}>
      <DialogTrigger render={<Button type="button" size="sm" variant="outline" className="relative touch-target" aria-label={t("orders.products.removeOf", { name })} />}>
        {t("orders.products.remove")}
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("orders.products.removeTitle")}</DialogTitle>
          <DialogDescription>{t("orders.products.removeText", { name })}</DialogDescription>
        </DialogHeader>
        {error ? <ErrorNote error={error} /> : null}
        <DialogFooter>
          <DialogClose render={<Button variant="outline" disabled={isPending} focusableWhenDisabled />}>{t("orders.products.keep")}</DialogClose>
          <Button variant="destructive" disabled={isPending} focusableWhenDisabled onClick={() => void remove()}>{t("orders.products.remove")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// onFull: the last one the product takes was added, and the form goes
function AddQuantity({ orderId, item, run, onFull }: ItemProps & { onFull: () => void }) {
  const { t, format } = useWords();
  const id = useId();
  const { isPending, error, act } = useOrderAction(run);
  const form = useRef<HTMLFormElement>(null);
  const [text, setText] = useState("");
  const [isInvalid, setIsInvalid] = useState(false);
  const submit = async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const quantity = typedQuantity(text);
    setIsInvalid(quantity === undefined);
    if (quantity === undefined || !await act(() => addOrderQuantity(orderId, item.id, quantity), "quantityTwice")) return;
    // The next one may be typed already
    setText((now) => (now === text ? "" : now));
    announce(t("orders.quantities.added", { formatted: format.number(quantity) }));
    if (item.quantities.length + 1 >= MAX_ORDER_QUANTITIES && isFocusGoing(form.current)) onFull();
  };
  return (
    <form ref={form} className="space-y-3 border-t pt-4" noValidate onSubmit={(event) => void submit(event)}>
      <div className="flex flex-wrap items-end gap-3">
        <TextField id={`${id}-quantity`} className="w-56" inputMode="numeric" label={t("orders.quantities.addLabel")} value={text} autoComplete="off"
          onChange={(value) => {
            setText(value);
            setIsInvalid(false);
          }}
          error={isInvalid ? t("orders.quantities.quantityInvalid") : null} />
        <Button type="submit" variant="outline" disabled={isPending} focusableWhenDisabled>{t("orders.quantities.add")}</Button>
      </div>
      {error ? <ErrorNote error={error} /> : null}
    </form>
  );
}

interface OrderItemCardProps extends ItemProps {
  isPerson: boolean;
  onRemoved: () => void;
}

// A product of the order as it was when it was added, with its quantities. Its name comes in the supplier's language, or
// in ours for a product of our own range
export function OrderItemCard({ isPerson, onRemoved, ...props }: OrderItemCardProps) {
  const { orderId, item, run } = props;
  const words = useWords();
  const { t, format } = words;
  const top = useRef<HTMLHeadingElement>(null);
  const toTop = () => top.current?.focus();
  return (
    <Card role="group" aria-label={item.name}>
      <CardContent className="@container">
        <div className="flex flex-wrap items-start gap-4 pb-4">
          <div className="flex size-20 shrink-0 items-center justify-center overflow-hidden rounded-md bg-muted *:size-full *:object-contain">
            {item.photo ? <CatalogPhoto url={item.photo.url} thumbUrl={item.photo.thumbUrl} alt="" /> : null}
          </div>
          <div className="min-w-48 flex-1 space-y-1">
            <h3 ref={top} tabIndex={-1} className="font-medium break-words outline-none">{item.name}</h3>
            <p className="break-words text-muted-foreground">{productLine(item)}</p>
            <div className="flex flex-wrap items-center gap-3">
              {item.ownProductId === null ? null : <Badge variant="outline">{t("orders.products.own")}</Badge>}
              {item.modelId === null ? null : (
                <a className="relative touch-target text-primary underline-offset-4 hover:underline" href={cardUrlOf(item.modelId)} target="_blank" rel="noreferrer"
                  aria-label={t("orders.products.cardOf", { name: item.name })}>
                  {t("orders.products.card")}
                </a>
              )}
            </div>
          </div>
          <SavedField<string>
            className="w-32"
            label={t("orders.products.discount")}
            value={decimalFieldText(item.discountPercent, 0, format.locale)}
            parse={(text) => {
              const typed = typedDecimal(text, CENT_DECIMALS, MAX_DISCOUNT_PERCENT);
              return typed === null ? "0" : typed;
            }}
            invalidText={t("orders.products.discountInvalid", { max: MAX_DISCOUNT_PERCENT })}
            errorOf={orderErrorOf}
            onSave={(value) => run(() => changeOrderItem(orderId, item.id, value))}
          />
          <RemoveProduct {...props} onRemoved={onRemoved} />
        </div>
        {item.quantities.map((quantity) => (
          <QuantityFields key={quantity.id} {...props} quantity={quantity} isPerson={isPerson} onRemoved={toTop} />
        ))}
        {item.quantities.length < MAX_ORDER_QUANTITIES ? <AddQuantity {...props} onFull={toTop} /> : null}
      </CardContent>
    </Card>
  );
}
