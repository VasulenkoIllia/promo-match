import { type RefObject, useRef, useState } from "react";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { announce } from "@/lib/announce";
import type { NewOrderItem, OrderCard } from "@/core/orders-api";
import { MAX_ORDER_ITEMS } from "@/core/orders-form";
import { useWords } from "@/core/words";
import { addOrderItem } from "@/app/api";
import { useFinalFocus } from "@/app/use-final-focus";
import { ProductPicker } from "@/catalog/ProductPicker";
import { SCROLL } from "./ClientPicker";
import { PickCompared } from "./PickCompared";
import { PickOwn } from "./PickOwn";
import { type RunChange, useOrderAction } from "./use-order-changes";
import { type Choice, VariantForm } from "./VariantForm";

const NONE_TAKEN: ReadonlySet<number> = new Set();

// Where a product comes from (owner's decision 2026-12-31): a supplier's catalogue, our own range or a saved comparison
function Sources({ onPick }: { onPick: (choice: Choice) => void }) {
  const { t } = useWords();
  return (
    <Tabs defaultValue="catalog" className="gap-5">
      <TabsList aria-label={t("orders.add.from")}>
        <TabsTrigger value="catalog">{t("orders.add.sources.catalog")}</TabsTrigger>
        <TabsTrigger value="own">{t("orders.add.sources.own")}</TabsTrigger>
        <TabsTrigger value="comparison">{t("orders.add.sources.comparison")}</TabsTrigger>
      </TabsList>
      {/* Kept while hidden: what was found stays for the next product */}
      <TabsContent value="catalog" keepMounted className="space-y-5">
        <ProductPicker
          label={t("orders.add.sources.catalog")}
          scope="suppliers"
          sourceLabel={t("orders.add.where")}
          textHint={t("orders.add.textHint")}
          source={null}
          picking={{
            label: t("orders.add.choose"), labelOf: (about) => t("orders.add.chooseOf", about), takenText: t("orders.add.chosenAlready"),
            takenIds: NONE_TAKEN, isBusy: false, failure: null,
            onPick: ({ modelId, name, code, source }) =>
              onPick({ ownProductId: null, modelId, name: name ?? code, about: `${source.name} · ${code}`, quantities: [] }),
          }}
        />
      </TabsContent>
      <TabsContent value="own"><PickOwn onPick={onPick} /></TabsContent>
      <TabsContent value="comparison"><PickCompared onPick={onPick} /></TabsContent>
    </Tabs>
  );
}

function Panel({ order, run, onBusy }: { order: OrderCard; run: RunChange; onBusy: (isBusy: boolean) => void }) {
  const { t } = useWords();
  const { isPending, error, act, clear } = useOrderAction(run);
  const [choice, setChoice] = useState<Choice | null>(null);
  const [addedName, setAddedName] = useState<string | null>(null);
  const top = useRef<HTMLDivElement>(null);
  const find = () => {
    setChoice(null);
    clear();
    // The form goes with the focus on it
    top.current?.focus();
  };
  const add = async (item: NewOrderItem, name: string) => {
    onBusy(true);
    const isAdded = await act(() => addOrderItem(order.id, item), "itemsFull");
    onBusy(false);
    if (!isAdded) return;
    setAddedName(name);
    announce(t("orders.add.done", { name }));
    find();
  };
  return (
    <div ref={top} tabIndex={-1} className="space-y-5 outline-none">
      {addedName !== null && choice === null ? <p className="text-sm text-muted-foreground">{t("orders.add.done", { name: addedName })}</p> : null}
      <div hidden={choice !== null}><Sources onPick={setChoice} /></div>
      {choice ? <VariantForm choice={choice} isPending={isPending} error={error} onBack={find} onAdd={(item) => void add(item, choice.name)} /> : null}
    </div>
  );
}

interface AddProductProps {
  order: OrderCard;
  isOpen: boolean;
  run: RunChange;
  onClose: () => void;
  // Where the focus goes on close: an empty order's button is gone with its first product
  fallbackFocus: RefObject<HTMLElement | null>;
}

// The panel that puts products into an order: found first, then its variant and quantities. It stays open for the next one
export function AddProduct({ order, isOpen, run, onClose, fallbackFocus }: AddProductProps) {
  const { t, format } = useWords();
  const finalFocus = useFinalFocus(isOpen, fallbackFocus);
  // Not closed while a product is being added: its failure would have nowhere to stand
  const isBusy = useRef(false);
  const title = t("orders.add.title");
  return (
    <Sheet open={isOpen} onOpenChange={(isNowOpen) => { if (!isNowOpen && !isBusy.current) onClose(); }}>
      <SheetContent className="data-[side=right]:w-full data-[side=right]:sm:max-w-xl" finalFocus={finalFocus}>
        <SheetHeader className="pr-12">
          <SheetTitle>{title}</SheetTitle>
          <SheetDescription>
            {t("orders.add.about", { formatted: format.number(order.items.length), max: format.number(MAX_ORDER_ITEMS) })}
          </SheetDescription>
        </SheetHeader>
        <div role="region" aria-label={title} tabIndex={0} className={SCROLL}>
          <Panel order={order} run={run} onBusy={(next) => { isBusy.current = next; }} />
        </div>
      </SheetContent>
    </Sheet>
  );
}
