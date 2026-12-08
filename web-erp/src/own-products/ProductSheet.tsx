import { type RefObject, useCallback, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { LoadingFallback } from "@/components/erp/page-state";
import { PhotoGallery } from "@/components/erp/photo-gallery";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { announce } from "@/lib/announce";
import { useFormat } from "@/lib/format";
import { STATUS_ICONS } from "@/lib/icons";
import type { SharedGroupOption } from "@/core/api";
import type { OwnProductCard } from "@/core/assortment-api";
import { type ErrorText, errorTextFor, ownProductErrorOf, ownProductErrorText } from "@/core/text";
import { fetchOwnProductCard } from "@/app/api";
import { ErrorNote } from "@/app/ErrorNote";
import { useOwnProducts } from "@/app/own-products";
import { useLoad } from "@/app/use-load";
import { galleryPhoto } from "@/catalog/CatalogItemCard";
import { ArchivedBadge, categoryText, useCategoryIndex } from "./AssortmentResults";
import { LinkedRow, SuggestionRow } from "./LinkedModels";
import { ProductForm } from "./ProductForm";

// The panel's own scroll, a container for the rows' layout: a focusable region, so the keys scroll a long card too
const SCROLL = "@container min-h-0 flex-1 space-y-6 overflow-y-auto px-4 pt-0.5 pb-4 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset";

// Out of the assortment and back: a change of its own, so an edit typed in the form is not sent with it
function ArchiveAction({ card, onSaved }: { card: OwnProductCard; onSaved: (card: OwnProductCard) => void }) {
  const { t } = useTranslation();
  const own = useOwnProducts();
  const [isPending, setIsPending] = useState(false);
  const [error, setError] = useState<ErrorText | null>(null);
  const Info = STATUS_ICONS.info;
  const toggle = async () => {
    setIsPending(true);
    setError(null);
    try {
      onSaved(await own.change(card.id, { isArchived: !card.isArchived }));
      announce(t(card.isArchived ? "own.unarchivedDone" : "own.archivedDone"));
    } catch (caught) {
      setError(ownProductErrorOf(caught));
    } finally {
      setIsPending(false);
    }
  };
  return (
    <div className="space-y-2">
      {card.isArchived ? (
        <Alert>
          <Info aria-hidden />
          <AlertDescription>{t("own.archivedNote")}</AlertDescription>
        </Alert>
      ) : null}
      <Button variant="outline" className="relative touch-target" disabled={isPending} focusableWhenDisabled onClick={() => void toggle()}>
        {t(card.isArchived ? "own.unarchive" : "own.archive")}
      </Button>
      {error ? <ErrorNote error={error} /> : null}
    </div>
  );
}

interface CardProps {
  card: OwnProductCard;
  groups: SharedGroupOption[] | null;
  onSaved: (card: OwnProductCard) => void;
  onChanged: () => Promise<void>;
}

function LinkSections({ card, onChanged }: Omit<CardProps, "groups" | "onSaved">) {
  const { t } = useTranslation();
  const sections = [
    { id: "suppliers", items: card.links.filter((item) => item.source.kind === "supplier") },
    { id: "competitors", items: card.links.filter((item) => item.source.kind === "competitor") },
  ] as const;
  if (!card.links.length) return <p className="text-sm text-muted-foreground">{t("own.noLinks")}</p>;
  return (
    <>
      <p className="text-sm text-muted-foreground">{t("own.pricesHint")}</p>
      {sections.filter(({ items }) => items.length).map(({ id, items }) => (
        <section key={id} className="space-y-1">
          <h3 className="font-medium">{t(`own.${id}`)}</h3>
          <ul className="divide-y">
            {items.map((item) => <LinkedRow key={item.modelId} productId={card.id} item={item} onChanged={onChanged} />)}
          </ul>
        </section>
      ))}
    </>
  );
}

function ProductCardBody({ card, groups, onSaved, onChanged }: CardProps) {
  const { t } = useTranslation();
  const format = useFormat();
  const cover = card.links.find((item) => item.modelId === card.coverModelId)?.photo;
  const index = useCategoryIndex(groups);
  const category = categoryText(card.category, index);
  return (
    <>
      <SheetHeader className="pr-12">
        <SheetTitle>{card.name}</SheetTitle>
        <SheetDescription>{[card.code, category].filter(Boolean).join(" · ")}</SheetDescription>
      </SheetHeader>
      <div role="region" aria-label={card.name} tabIndex={0} className={SCROLL}>
        <PhotoGallery photos={cover ? [galleryPhoto(cover)] : []} name={card.name} surface="white" aspect="4/3" className="max-w-sm" />
        {card.isArchived ? <ArchivedBadge /> : null}
        <ProductForm card={card} groups={groups} onSaved={onSaved} />
        <ArchiveAction card={card} onSaved={onSaved} />
        {card.isComplete ? null : <p className="text-sm text-muted-foreground">{t("own.incomplete")}</p>}
        <LinkSections card={card} onChanged={onChanged} />
        {card.suggestions.length ? (
          <section className="space-y-1">
            <h3 className="font-medium">{t("own.suggestions")}</h3>
            <p className="text-sm text-muted-foreground">{t("own.suggestionsHint")}</p>
            <ul className="divide-y">
              {card.suggestions.map((item) => <SuggestionRow key={item.modelId} productId={card.id} item={item} onChanged={onChanged} />)}
            </ul>
          </section>
        ) : null}
        <p className="text-sm text-muted-foreground">
          {t("own.dates", { created: format.date(card.createdAt, "date"), updated: format.date(card.updatedAt, "date") })}
        </p>
      </div>
    </>
  );
}

function ProductBody({ productId, groups, onListChanged }: { productId: number; groups: SharedGroupOption[] | null; onListChanged: () => void }) {
  const { t } = useTranslation();
  const load = useCallback((signal: AbortSignal) => fetchOwnProductCard(productId, signal), [productId]);
  const { state, reload, refresh, replace } = useLoad(load);
  const onSaved = useCallback((card: OwnProductCard) => {
    replace(card);
    onListChanged();
  }, [replace, onListChanged]);
  const onChanged = useCallback(async () => {
    await refresh();
    onListChanged();
  }, [refresh, onListChanged]);
  if (state.kind === "ok") return <ProductCardBody card={state.value} groups={groups} onSaved={onSaved} onChanged={onChanged} />;
  return (
    <>
      <SheetHeader className="pr-12">
        <SheetTitle>{t("own.open")}</SheetTitle>
        <SheetDescription>{state.kind === "loading" ? t("own.loading") : ""}</SheetDescription>
      </SheetHeader>
      <div className="px-4 pb-4">
        {state.kind === "loading" ? <LoadingFallback className="py-12" /> : (
          <ErrorNote error={errorTextFor(state.error, ownProductErrorText)}>
            <Button variant="outline" size="sm" className="relative touch-target" onClick={reload}>{t("common.retry")}</Button>
          </ErrorNote>
        )}
      </div>
    </>
  );
}

interface ProductSheetProps {
  productId: number | null;
  groups: SharedGroupOption[] | null;
  onClose: () => void;
  // A change in the card that the list shows (name, cover, counts, archive)
  onListChanged: () => void;
  // Where the focus goes on close when the link that opened the card has left the list
  fallbackFocus: RefObject<HTMLElement | null>;
}

// The card of the product the address names, as the catalogue's model card: a link opens it, Back and the close button
// close it
export function ProductSheet({ productId, groups, onClose, onListChanged, fallbackFocus }: ProductSheetProps) {
  // The card stays drawn while the panel slides away
  const [shownId, setShownId] = useState(productId);
  if (productId !== null && productId !== shownId) setShownId(productId);
  const isOpen = productId !== null;
  // The element that opened the card, taken before the panel moves the focus in (it does so in a microtask)
  const opener = useRef<Element | null>(null);
  useLayoutEffect(() => {
    if (isOpen) opener.current = document.activeElement;
  }, [isOpen]);
  // A change can drop the product from the list (a filter, the archive): the focus then goes to the list, not the page's top
  const finalFocus = () => (opener.current?.isConnected === false ? fallbackFocus.current ?? true : true);
  return (
    <Sheet open={isOpen} onOpenChange={(isNowOpen) => { if (!isNowOpen) onClose(); }}>
      <SheetContent className="data-[side=right]:w-full data-[side=right]:sm:max-w-2xl" finalFocus={finalFocus}>
        {shownId === null ? null : <ProductBody key={shownId} productId={shownId} groups={groups} onListChanged={onListChanged} />}
      </SheetContent>
    </Sheet>
  );
}
