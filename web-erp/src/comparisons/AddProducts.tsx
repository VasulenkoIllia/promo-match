import { type RefObject, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import type { CatalogItem, MatchedModel } from "@/core/catalog-api";
import { MAX_CATALOG_WORDS } from "@/core/catalog-query";
import { MAX_COMPARISON_ITEMS } from "@/core/comparison-query";
import { comparisonErrorOf, rowErrorOf } from "@/core/comparison-text";
import type { AddHow, ComparisonRow, ComparisonTable } from "@/core/comparisons-api";
import type { ErrorText } from "@/core/text";
import { useWords } from "@/core/words";
import { announce } from "@/lib/announce";
import { addToComparison, changeComparisonItem, changeComparisonOffer } from "@/app/api";
import { ErrorNote } from "@/app/ErrorNote";
import { useFinalFocus } from "@/app/use-final-focus";
import { type Picking, ProductPicker } from "@/catalog/ProductPicker";
import { PairsTick } from "./PairsTick";

// The panel's own scroll: a focusable region, so the keys scroll a long list too
const SCROLL = "min-h-0 flex-1 space-y-5 overflow-y-auto px-4 pt-0.5 pb-4 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset";

// What the panel was opened for
export interface Adding {
  // The row the competitors' products go beside; null: any products, each a row of its own
  rowId: number | null;
  // The competitor whose cell asked
  source: string | null;
}

const nameOf = ({ name, code }: Pick<MatchedModel, "name" | "code">) => name ?? code;

interface PageWork {
  // The page's own: one change at a time, whether from the panel or from the table, even when the panel is closed meanwhile
  isBusy: boolean;
  hold: (action: () => Promise<void>) => Promise<void>;
}

// The failure stands beside the button pressed (Picking, place)
function useWork({ isBusy, hold }: PageWork) {
  const [failure, setFailure] = useState<Picking["failure"]>(null);
  const run = async (place: string, work: () => Promise<void>, errorOf: (error: unknown) => ErrorText) => {
    if (isBusy) return;
    setFailure(null);
    try {
      await hold(work);
    } catch (caught) {
      setFailure({ place, error: errorOf(caught) });
    }
  };
  return { isBusy, failure, run };
}
type Work = ReturnType<typeof useWork>;

interface Question {
  itemId: number;
  suppliers: MatchedModel[];
}

interface NewProductsProps extends PageWork {
  table: ComparisonTable;
  onReread: () => Promise<void>;
}

// Any products, a press each: the form stays open for the next one (owner's decision 2026-12-30)
function NewProducts({ table: { id, rows }, onReread, ...page }: NewProductsProps) {
  const { t, format } = useWords();
  const work = useWork(page);
  const [isPaired, setIsPaired] = useState(true);
  // A competitor's product may be kept as its supplier's: taken all the same
  const [addedIds, setAddedIds] = useState<ReadonlySet<number>>(new Set());
  const [question, setQuestion] = useState<Question | null>(null);

  const add = (item: CatalogItem, place: string, how: AddHow = { isPaired }) => void work.run(place, async () => {
    const added = await addToComparison(id, item.modelId, how);
    if (!added.isAdded) {
      setQuestion({ itemId: item.modelId, suppliers: added.suppliers });
      announce(t("comparisons.addProducts.several"));
      return;
    }
    setQuestion(null);
    setAddedIds((last) => new Set(last).add(item.modelId));
    announce(t(added.isNew ? "comparisons.addProducts.done" : "comparisons.addProducts.already", { name: nameOf(item) }));
    // One there already may have been brought into sight
    await onReread();
  }, comparisonErrorOf);
  const answer = (item: CatalogItem, place: string, how: AddHow) => {
    // The question goes with the focus on it: back to the product it was about
    document.getElementById(place)?.focus();
    add(item, place, how);
  };
  // The competitor's product is several suppliers' models: which one's purchase price, or none
  const noteOf = (item: CatalogItem, place: string) => (question?.itemId === item.modelId ? (
    <div role="group" aria-label={t("comparisons.addProducts.several")} className="space-y-2 rounded-md border p-3 text-sm">
      <p>{t("comparisons.addProducts.several")}</p>
      <div className="flex flex-wrap gap-2">
        {question.suppliers.map((supplier) => (
          <Button key={supplier.modelId} type="button" size="sm" variant="outline" className="relative touch-target" disabled={work.isBusy} focusableWhenDisabled
            onClick={() => answer(item, place, { isPaired: true, supplierModelId: supplier.modelId })}>
            {supplier.source.name} · {supplier.code}
          </Button>
        ))}
        <Button type="button" size="sm" variant="outline" className="relative touch-target" disabled={work.isBusy} focusableWhenDisabled
          onClick={() => answer(item, place, { isPaired: false })}>
          {t("comparisons.addProducts.alone")}
        </Button>
      </div>
    </div>
  ) : null);

  return (
    <>
      <p className="text-sm text-muted-foreground">
        {t("comparisons.addProducts.count", { formatted: format.number(rows.length), max: format.number(MAX_COMPARISON_ITEMS) })}
      </p>
      <ProductPicker
        label={t("comparisons.addProducts.title")}
        scope="all"
        sourceLabel={t("comparisons.addProducts.where")}
        textHint={t("comparisons.addProducts.textHint", { max: MAX_CATALOG_WORDS })}
        source={null}
        picking={{
          label: t("comparisons.submit"), labelOf: (about) => t("comparisons.addProducts.addOf", about), takenText: t("comparisons.addProducts.taken"),
          takenIds: new Set([...rows.flatMap((row) => [row.modelId, row.item.modelId]), ...addedIds]),
          isBusy: work.isBusy, failure: work.failure, onPick: (item, place) => add(item, place), noteOf,
        }}
      >
        <PairsTick isTicked={isPaired} label={t("comparisons.addProducts.paired")} hint={t("comparisons.addProducts.pairedHint")} onTick={setIsPaired} />
      </ProductPicker>
    </>
  );
}

interface RemovedProps {
  model: MatchedModel;
  work: Work;
  onPutBack: (place: string) => void;
}

function Removed({ model, work, onPutBack }: RemovedProps) {
  const { t } = useWords();
  const place = useId();
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-1">
      <p className="min-w-0 break-words">{model.source.name}: <span lang="de">{nameOf(model)}</span></p>
      <Button type="button" variant="outline" size="sm" className="relative touch-target" disabled={work.isBusy} focusableWhenDisabled
        aria-label={t("comparisons.beside.putBackOf", { name: nameOf(model), source: model.source.name, code: model.code })} onClick={() => onPutBack(place)}>
        {t("comparisons.beside.putBack")}
      </Button>
      {work.failure?.place === place ? <div className="w-full"><ErrorNote error={work.failure.error} /></div> : null}
    </li>
  );
}

interface BesideProps extends PageWork {
  id: number;
  row: ComparisonRow;
  source: string | null;
  onTable: (table: ComparisonTable) => void;
  // The panel's own scroll, for the focus of a button gone with its line
  panel: RefObject<HTMLElement | null>;
}

// The competitors' products beside one of the comparison, there alone: any of them put, one taken off put back, and
// those the pairs give turned on and off (owner's decision 2026-12-30)
function Beside({ id, row, source, onTable, panel, ...page }: BesideProps) {
  const { t } = useWords();
  const work = useWork(page);
  const show = (model: Pick<MatchedModel, "modelId" | "name" | "code">, place: string) => void work.run(place, async () => {
    onTable(await changeComparisonOffer(id, row.modelId, model.modelId, true));
    announce(t("comparisons.beside.done", { name: nameOf(model) }));
  }, (error) => rowErrorOf(error, "offerFull"));
  const putBack = (model: MatchedModel, place: string) => {
    panel.current?.focus();
    show(model, place);
  };
  return (
    <>
      <PairsTick
        isTicked={row.isPaired}
        isDisabled={work.isBusy}
        label={t("comparisons.beside.paired")}
        hint={t("comparisons.beside.pairedHint")}
        onTick={(isPaired, place) => void work.run(place, async () => onTable(await changeComparisonItem(id, row.modelId, isPaired)),
          (error) => rowErrorOf(error, "rowTwice"))}
        noteOf={(place) => (work.failure?.place === place ? <ErrorNote error={work.failure.error} /> : null)}
      />
      {row.removed.length ? (
        <section className="space-y-2 text-sm">
          <h3 className="font-medium">{t("comparisons.beside.removed")}</h3>
          <ul className="space-y-2">
            {row.removed.map((model) => <Removed key={model.modelId} model={model} work={work} onPutBack={(place) => putBack(model, place)} />)}
          </ul>
        </section>
      ) : null}
      <ProductPicker
        label={t("comparisons.beside.openOf", { name: nameOf(row.item) })}
        scope="competitors"
        sourceLabel={t("catalog.pair.source.competitors")}
        textHint={t("catalog.pair.textHint.competitors", { max: MAX_CATALOG_WORDS })}
        source={source}
        picking={{
          label: t("comparisons.submit"), labelOf: (about) => t("comparisons.beside.addOf", about), takenText: t("comparisons.beside.taken"),
          takenIds: new Set(row.offers.map((offer) => offer.modelId)), isBusy: work.isBusy, failure: work.failure, onPick: show,
        }}
      />
    </>
  );
}

interface AddProductsProps extends NewProductsProps {
  // null: closed
  adding: Adding | null;
  onClose: () => void;
  onTable: (table: ComparisonTable) => void;
  // Where the focus goes on close when the button that opened the panel has left the table with what was changed
  fallbackFocus: RefObject<HTMLElement | null>;
}

// The panel that puts products into a comparison, beside it, so the table changes in sight
export function AddProducts({ table, adding, onClose, onTable, onReread, fallbackFocus, ...page }: AddProductsProps) {
  const { t } = useWords();
  // The form stays drawn while the panel slides away
  const [shown, setShown] = useState(adding);
  if (adding !== null && adding !== shown) setShown(adding);
  const isOpen = adding !== null;
  const finalFocus = useFinalFocus(isOpen, fallbackFocus);
  const panel = useRef<HTMLDivElement>(null);
  const row = shown?.rowId == null ? null : table.rows.find((each) => each.modelId === shown.rowId);
  const title = row ? t("comparisons.beside.title", { name: nameOf(row.item) }) : t("comparisons.addProducts.title");
  // Not while a change goes on: its failure would have nowhere to stand
  const close = (isNowOpen: boolean) => {
    if (!isNowOpen && !page.isBusy) onClose();
  };
  return (
    <Sheet open={isOpen} onOpenChange={close}>
      <SheetContent className="data-[side=right]:w-full data-[side=right]:sm:max-w-xl" finalFocus={finalFocus}>
        <SheetHeader className="pr-12">
          <SheetTitle>{title}</SheetTitle>
          <SheetDescription>{t(row ? "comparisons.beside.about" : "comparisons.addProducts.about")}</SheetDescription>
        </SheetHeader>
        <div ref={panel} role="region" aria-label={title} tabIndex={0} className={SCROLL}>
          {row ? <Beside id={table.id} row={row} source={shown?.source ?? null} onTable={onTable} panel={panel} {...page} /> : null}
          {shown?.rowId === null ? <NewProducts table={table} onReread={onReread} {...page} /> : null}
        </div>
      </SheetContent>
    </Sheet>
  );
}
