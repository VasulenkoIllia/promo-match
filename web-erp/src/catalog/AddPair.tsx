import { useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import type { SourceKind } from "@/core/api";
import type { CatalogItem } from "@/core/catalog-api";
import { MAX_CATALOG_WORDS } from "@/core/catalog-query";
import { useWords } from "@/core/words";
import { ProductPicker } from "./ProductPicker";
import type { OtherModel, Pairs } from "./use-pairs";

interface AddPairProps {
  modelName: string;
  // The card's own product
  kind: SourceKind;
  // The form is open from the start: the comparison's link asked for it
  isPairing: boolean;
  paired: ReadonlySet<number>;
  pairs: Pairs;
  // After the pair is there; the form has closed
  onAdded: (other: OtherModel) => void;
}

// «Додати пару» on a product's card (stage 4 of the price comparison, owner's decision 2026-12-30): the same product on
// the other side, found in our catalogue and said to be the same
export function AddPair({ modelName, kind, isPairing, paired, pairs, onAdded }: AddPairProps) {
  const { t } = useWords();
  const [isOpen, setIsOpen] = useState(isPairing);
  const button = useRef<HTMLButtonElement>(null);
  const formId = useId();
  // Whose products are looked for: the other side of the card's
  const scope = kind === "supplier" ? "competitors" : "suppliers";
  // The focus is inside the form, which goes
  const close = () => {
    setIsOpen(false);
    button.current?.focus();
  };
  const put = async (item: CatalogItem, place: string) => {
    if (!await pairs.decide(item, true, place)) return;
    close();
    onAdded(item);
  };
  return (
    <div className="space-y-2">
      <Button ref={button} type="button" size="sm" variant="outline" className="relative touch-target" aria-expanded={isOpen}
        aria-controls={isOpen ? formId : undefined} aria-label={t("catalog.pair.openOf", { name: modelName })}
        disabled={pairs.isPending} focusableWhenDisabled onClick={() => setIsOpen(!isOpen)}>
        {t("catalog.pair.open")}
      </Button>
      {isOpen ? (
        <div id={formId} className="space-y-3 rounded-md border p-3">
          <p className="text-sm text-muted-foreground">{t("catalog.pair.hint")}</p>
          <ProductPicker
            label={t("catalog.pair.openOf", { name: modelName })}
            scope={scope}
            sourceLabel={t(`catalog.pair.source.${scope}`)}
            textHint={t(`catalog.pair.textHint.${scope}`, { max: MAX_CATALOG_WORDS })}
            source={null}
            picking={{
              label: t("catalog.pair.same"), labelOf: (about) => t("catalog.pair.sameOf", about), takenText: t("catalog.pair.already"),
              takenIds: paired, isBusy: pairs.isPending, failure: pairs.failure, onPick: (item, place) => void put(item, place),
            }}
            actions={(
              <Button type="button" size="sm" variant="outline" disabled={pairs.isPending} onClick={close}>{t("catalog.pair.cancel")}</Button>
            )}
          />
        </div>
      ) : null}
    </div>
  );
}
