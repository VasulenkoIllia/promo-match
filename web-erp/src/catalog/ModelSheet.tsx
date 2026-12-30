import { type ReactNode, type RefObject, useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { LoadingFallback } from "@/components/erp/page-state";
import { PhotoGallery } from "@/components/erp/photo-gallery";
import { ProductVariants } from "@/components/erp/product-grid";
import { StatusBadge } from "@/components/erp/status-badge";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import type { CatalogModel } from "@/core/catalog-api";
import { catalogModelErrorText, printNames } from "@/core/catalog-text";
import { capitalized } from "@/core/suppliers-text";
import { errorTextFor } from "@/core/text";
import { useWords, type Words } from "@/core/words";
import { fetchCatalogModel } from "@/app/api";
import { ErrorNote } from "@/app/ErrorNote";
import { useLoad } from "@/app/use-load";
import { AddToComparison } from "@/comparisons/AddToComparison";
import { variantColumns } from "@/search/variant-columns";
import { CatalogModelLinks } from "./CatalogModelLinks";
import { CompetitorBadge, galleryPhoto } from "./CatalogItemCard";
import { CollectedPrices } from "./CollectedPrices";
import type { Pairing } from "./model-link";
import { ModelMatches } from "./ModelMatches";

// The panel's own scroll: a focusable region, so the keys scroll a long card too
const SCROLL = "min-h-0 flex-1 space-y-5 overflow-y-auto px-4 pt-0.5 pb-4 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset";

function weightText({ t, format }: Words, grams: string | null): string | null {
  if (grams === null) return null;
  const value = Number(grams);
  return t("catalog.model.weightValue", { grams: Number.isFinite(value) ? format.number(value) : grams });
}

function Facts({ model }: { model: CatalogModel }) {
  const words = useWords();
  const { t, format } = words;
  // The texts in the language the source gives them (src/catalog/shown-texts.ts)
  const inLang = (value: string | null, lang = model.textLanguage) => (value ? <span lang={lang}>{value}</span> : null);
  const rows: [string, ReactNode][] = [
    [t("catalog.model.category"), inLang(model.category.join(" > "), model.categoryLanguage)],
    [t("catalog.model.material"), inLang(model.material)],
    [t("catalog.model.brand"), inLang(model.brand)],
    [t("catalog.model.dimensions"), inLang(model.dimensions)],
    [t("catalog.model.weight"), weightText(words, model.weightGrams)],
    [t("catalog.model.country"), model.countryOfOrigin],
    [t("catalog.model.print"), model.printTechniques.length ? capitalized(printNames(words, model.printTechniques)) : null],
    [t("catalog.model.collectedAt"), model.collectedAt ? format.date(model.collectedAt, "date") : null],
    [t("catalog.model.firstSeen"), format.date(model.firstSeenAt, "date")],
    [t("catalog.model.deactivated"), model.deactivatedAt ? format.date(model.deactivatedAt, "date") : null],
  ];
  return (
    <dl className="grid gap-2 text-sm">
      {rows.filter(([, value]) => value !== null && value !== "").map(([name, value]) => (
        <div key={name}>
          <dt className="text-muted-foreground">{name}</dt>
          <dd className="break-words">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

interface CardProps {
  // The address of the page with another model's card open, for the matched models' links
  hrefOf?: (modelId: number) => string;
  // The product, or its supplier's model, was added to this comparison
  onAdded?: (comparisonId: number) => void;
  // The card was opened to put a pair by hand
  pairing?: Pairing | null;
  // A pair of the product was put or taken off
  onPaired?: () => void;
}

function ModelCard({ model, hrefOf, onAdded, pairing, onPaired }: CardProps & { model: CatalogModel }) {
  const words = useWords();
  const { t } = words;
  const columns = useMemo(() => variantColumns(words), [words]);
  const name = model.name ?? model.code;
  const isCompetitor = model.source.kind === "competitor";
  return (
    <>
      <SheetHeader className="pr-12">
        <SheetTitle>{model.name ?? t("results.noName")}</SheetTitle>
        <SheetDescription>{`${model.source.name} · ${model.code}`}</SheetDescription>
      </SheetHeader>
      <div role="region" aria-label={name} tabIndex={0} className={SCROLL}>
        <PhotoGallery
          photos={model.photos.map(galleryPhoto)}
          name={name}
          surface="white"
          aspect="4/3"
          thumbSize="lg"
          className="max-w-sm"
        />
        <div className="flex flex-wrap items-center gap-3 text-sm">
          {model.isActive ? null : <StatusBadge status={{ id: "inactive", label: t("catalog.inactiveBadge"), tone: "neutral" }} />}
          {isCompetitor ? <CompetitorBadge /> : null}
          {model.pageUrl ? (
            <a
              className="relative touch-target text-primary underline-offset-4 hover:underline"
              href={model.pageUrl}
              target="_blank"
              rel="noreferrer"
              aria-label={isCompetitor ? t("catalog.model.competitorPageOf", { name }) : t("results.supplierPageOf", { name })}
            >
              {isCompetitor ? t("catalog.model.competitorPage") : t("results.supplierPage")}
            </a>
          ) : null}
        </div>
        <AddToComparison modelId={model.modelId} modelName={name} onAdded={onAdded} />
        <CatalogModelLinks modelId={model.modelId} modelName={name} />
        {isCompetitor ? <CollectedPrices modelId={model.modelId} name={name} /> : null}
        <ModelMatches
          model={{ modelId: model.modelId, name, kind: model.source.kind, isActive: model.isActive }}
          hrefOf={hrefOf}
          pairing={pairing}
          onPaired={onPaired}
        />
        <section className="space-y-2">
          <h3 className="font-medium">{t("catalog.model.facts")}</h3>
          <Facts model={model} />
        </section>
        {model.description ? (
          <section className="space-y-2">
            <h3 className="font-medium">{t("catalog.model.description")}</h3>
            <p className="text-sm break-words whitespace-pre-line" lang={model.textLanguage}>{model.description}</p>
          </section>
        ) : null}
        <section className="space-y-2">
          <h3 className="font-medium">{t("catalog.model.variants")}</h3>
          <ProductVariants
            summary={capitalized(t("results.variants", { count: model.variants.length }))}
            columns={columns}
            rows={model.variants}
            getRowId={(variant) => variant.sku}
            label={t("catalog.model.variantsOf", { name })}
          />
        </section>
      </div>
    </>
  );
}

function ModelBody({ modelId, ...card }: CardProps & { modelId: number }) {
  const { t } = useTranslation();
  const load = useCallback((signal: AbortSignal) => fetchCatalogModel(modelId, signal), [modelId]);
  const { state, reload } = useLoad(load);
  if (state.kind === "ok") return <ModelCard model={state.value} {...card} />;
  return (
    <>
      <SheetHeader className="pr-12">
        <SheetTitle>{t("catalog.open")}</SheetTitle>
        <SheetDescription>{state.kind === "loading" ? t("catalog.model.loading") : ""}</SheetDescription>
      </SheetHeader>
      <div className="px-4 pb-4">
        {state.kind === "loading" ? <LoadingFallback className="py-12" /> : (
          <ErrorNote error={errorTextFor(state.error, catalogModelErrorText)}>
            <Button variant="outline" size="sm" className="relative touch-target" onClick={reload}>{t("common.retry")}</Button>
          </ErrorNote>
        )}
      </div>
    </>
  );
}

interface ModelSheetProps extends CardProps {
  modelId: number | null;
  onClose: () => void;
  // Where the focus goes on close when the link that opened the card has left the page, as «Додати пару» does with its pair
  fallbackFocus?: RefObject<HTMLElement | null>;
}

// The card of the model the address names (decision 2026-11-29): a link opens it, Back and the close button close it
export function ModelSheet({ modelId, onClose, fallbackFocus, ...card }: ModelSheetProps) {
  // The card stays drawn while the panel slides away
  const [shownId, setShownId] = useState(modelId);
  if (modelId !== null && modelId !== shownId) setShownId(modelId);
  const isOpen = modelId !== null;
  // As the card of our own product (own-products/ProductSheet.tsx): taken before the panel moves the focus in
  const opener = useRef<Element | null>(null);
  useLayoutEffect(() => {
    if (isOpen) opener.current = document.activeElement;
  }, [isOpen]);
  const finalFocus = () => (opener.current?.isConnected === false ? fallbackFocus?.current ?? true : true);
  return (
    <Sheet open={isOpen} onOpenChange={(isNowOpen) => { if (!isNowOpen) onClose(); }}>
      <SheetContent className="data-[side=right]:w-full data-[side=right]:sm:max-w-2xl" finalFocus={finalFocus}>
        {shownId === null ? null : <ModelBody key={shownId} modelId={shownId} {...card} />}
      </SheetContent>
    </Sheet>
  );
}
