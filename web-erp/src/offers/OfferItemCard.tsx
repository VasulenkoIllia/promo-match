import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { announce } from "@/lib/announce";
import { OFFER_TEXT_CHARS, OFFER_TEXTS, type OfferDraft, type OfferDraftItem, type OfferText } from "@/core/offers-api";
import { offerErrorOf, typedOfferText } from "@/core/offers-text";
import { useWords } from "@/core/words";
import { changeOfferText } from "@/app/api";
import { ErrorNote } from "@/app/ErrorNote";
import { SavedField } from "@/orders/SavedField";
import { type RunChange, useOrderAction } from "@/orders/use-order-changes";
import { OfferPhotos } from "./OfferPhotos";

// The lines a field starts with; undefined: one line, and no more
const ROWS: Record<OfferText, number | undefined> = { title: undefined, description: 4, features: 4, printNote: 2, link: undefined };
// Those the order or the catalogue has something for
const WITH_DEFAULT: ReadonlySet<OfferText> = new Set<OfferText>(["title", "description", "features"]);

interface ItemProps {
  orderId: number;
  item: OfferDraftItem;
  run: RunChange<OfferDraft>;
  // Of a text (SavedField.tsx)
  onRefused: () => () => void;
}

function TextEdit({ orderId, item, run, onRefused, textKey, onReset }: ItemProps & { textKey: OfferText; onReset: () => void }) {
  const { t } = useWords();
  const { isPending, error, act } = useOrderAction(run, offerErrorOf);
  const { itemId, name, texts, changed } = item;
  const label = t(`offers.fields.${textKey}`);
  // A new field for the text put back: a name erased and refused would stay typed over it
  const [resets, setResets] = useState(0);
  const reset = async () => {
    if (!await act(() => changeOfferText(orderId, itemId, textKey, null))) return;
    setResets((count) => count + 1);
    announce(t("offers.resetDone", { field: label }));
    onReset();
  };
  return (
    <div className="space-y-2">
      <SavedField<string>
        key={resets}
        label={label}
        hint={t(`offers.hints.${textKey}`)}
        value={texts[textKey] ?? ""}
        rows={ROWS[textKey]}
        inputMode={textKey === "link" ? "url" : "text"}
        maxLength={OFFER_TEXT_CHARS[textKey]}
        parse={(text) => typedOfferText(textKey, text)}
        invalidText={t(`offers.invalid.${textKey}`, { max: OFFER_TEXT_CHARS[textKey] })}
        errorOf={offerErrorOf}
        onSave={(text) => run(() => changeOfferText(orderId, itemId, textKey, text))}
        onRefused={onRefused}
      />
      {WITH_DEFAULT.has(textKey) && changed.includes(textKey) ? (
        <Button type="button" size="sm" variant="ghost" className="relative touch-target" disabled={isPending} focusableWhenDisabled
          aria-label={t("offers.resetOf", { field: label, name })} onClick={() => void reset()}>
          {t("offers.reset")}
        </Button>
      ) : null}
      {error ? <ErrorNote error={error} /> : null}
    </div>
  );
}

// What the offer says and shows of a product. Its prices are the order's
export function OfferItemCard(props: ItemProps) {
  const { name } = props.item;
  const top = useRef<HTMLHeadingElement>(null);
  return (
    <Card role="group" aria-label={name}>
      <CardContent className="space-y-4">
        <h3 ref={top} tabIndex={-1} className="font-medium break-words outline-none">{name}</h3>
        <div className="grid gap-6 md:grid-cols-[14rem_minmax(0,1fr)]">
          <OfferPhotos {...props} />
          <div className="min-w-0 space-y-4">
            {OFFER_TEXTS.map((key) => <TextEdit key={key} {...props} textKey={key} onReset={() => top.current?.focus({ preventScroll: true })} />)}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
