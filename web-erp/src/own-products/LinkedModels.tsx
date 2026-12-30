import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { announce } from "@/lib/announce";
import { STATUS_ICONS } from "@/lib/icons";
import type { LinkType } from "@/core/api";
import type { LinkedItem, SuggestedItem } from "@/core/assortment-api";
import { catalogHrefOf } from "@/core/assortment-query";
import { CatalogPhoto } from "@/core/CatalogPhoto";
import { type ErrorText, linkTypeName, ownProductErrorOf } from "@/core/text";
import { useWords } from "@/core/words";
import { useOwnProducts } from "@/app/own-products";
import { ErrorNote } from "@/app/ErrorNote";
import { itemPriceText, itemStockText } from "@/catalog/CatalogItemCard";
import { OnlinePriceLine } from "@/catalog/OnlinePriceLine";

type ShownItem = LinkedItem | SuggestedItem;

// The price with its own terms beside it, never a verdict against the purchase price (decision 2026-11-30); a
// supplier's stock, which a competitor's page does not give
function useFacts(item: ShownItem): string {
  const words = useWords();
  const { t, format } = words;
  const isCompetitor = item.source.kind === "competitor";
  return [
    itemPriceText(words, item, (price) => t("catalog.from", { price })),
    item.priceTerms ? t(`catalog.matches.terms.${item.priceTerms}`) : null,
    item.collectedAt ? t("catalog.matches.collectedAt", { date: format.date(item.collectedAt, "date") }) : null,
    isCompetitor ? null : itemStockText(words, item),
  ].filter((part) => part !== null).join(" · ");
}

// One action of a row: its own pending state and error, beside the row
function useRowAction() {
  const [isPending, setIsPending] = useState(false);
  const [error, setError] = useState<ErrorText | null>(null);
  const run = async (action: () => Promise<void>) => {
    setIsPending(true);
    setError(null);
    try {
      await action();
    } catch (caught) {
      setError(ownProductErrorOf(caught));
    } finally {
      setIsPending(false);
    }
  };
  return { isPending, error, run };
}

// The row goes after its action: the focus moves to the next row's first control, else the previous one's, else the
// card's scroll, as a chip does (search/Chips.tsx)
function focusAfterRow(button: HTMLElement): HTMLElement | null {
  const row = button.closest("li");
  const sibling = row?.nextElementSibling ?? row?.previousElementSibling;
  return sibling?.querySelector<HTMLElement>("button, a") ?? button.closest<HTMLElement>("[role=region]");
}

function ModelRow({ item, badge, actions, error }: { item: ShownItem; badge: ReactNode; actions: ReactNode; error: ErrorText | null }) {
  const { t } = useTranslation();
  const facts = useFacts(item);
  const title = item.name ?? t("own.noName");
  const Warn = STATUS_ICONS.warning;
  return (
    <li className="flex flex-wrap items-start gap-3 py-3">
      <div className="flex size-16 shrink-0 items-center justify-center overflow-hidden rounded-md bg-muted *:size-full *:object-contain">
        {item.photo
          ? <CatalogPhoto url={item.photo.url} thumbUrl={item.photo.thumbUrl} alt="" />
          : <span className="text-xs text-muted-foreground">{t("own.noPhoto")}</span>}
      </div>
      <div className="min-w-40 flex-1 space-y-1 text-sm">
        <p className="text-muted-foreground">{item.source.name} · {item.code}</p>
        <p className="font-medium break-words" lang={item.textLanguage}>{title}</p>
        <p className="text-muted-foreground">
          {facts}
          <OnlinePriceLine price={item.price} />
        </p>
        {item.isActive ? null : (
          <p className="flex items-center gap-1.5 text-warning-foreground">
            <Warn aria-hidden className="size-3.5 shrink-0" />
            {t("own.notInCatalog")}
          </p>
        )}
        {error ? <ErrorNote error={error} /> : null}
      </div>
      <div className="flex w-full flex-wrap items-center gap-2 @md:ml-auto @md:w-auto @md:justify-end">
        {badge}
        {actions}
      </div>
    </li>
  );
}

const OTHER_TYPE: Record<LinkType, LinkType> = { same: "analog", analog: "same" };

interface LinkedRowProps {
  productId: number;
  item: LinkedItem;
  // After a change: the card reads itself again
  onChanged: () => Promise<void>;
}

// A linked model: its type, the other type in one click, its card in the catalogue, and the unlink
export function LinkedRow({ productId, item, onChanged }: LinkedRowProps) {
  const words = useWords();
  const { t } = words;
  const own = useOwnProducts();
  const { isPending, error, run } = useRowAction();
  const name = item.name ?? item.code;
  const other = linkTypeName(words, OTHER_TYPE[item.type]);
  const setOther = () => run(async () => {
    await own.link(productId, item.modelId, OTHER_TYPE[item.type]);
    await onChanged();
    announce(t("own.linkedAs", { name, type: other }));
  });
  const unlink = (next: HTMLElement | null) => run(async () => {
    await own.unlink(productId, item.modelId);
    await onChanged();
    next?.focus();
    announce(t("own.unlinked", { name }));
  });
  const buttonClass = "relative touch-target";
  return (
    <ModelRow
      item={item}
      error={error}
      badge={<Badge variant={item.type === "same" ? "success" : "info"}>{linkTypeName(words, item.type)}</Badge>}
      actions={
        <>
          <Button variant="outline" size="sm" className={buttonClass} disabled={isPending} focusableWhenDisabled
            aria-label={t("own.makeTypeOf", { name, type: other })} onClick={() => void setOther()}>
            {t("own.makeType", { type: other })}
          </Button>
          <Link to={catalogHrefOf(item.modelId)} className="relative touch-target text-sm text-primary underline-offset-4 hover:underline"
            aria-label={t("own.inCatalogOf", { name })}>
            {t("own.inCatalog")}
          </Link>
          <Button variant="outline" size="sm" className={buttonClass} disabled={isPending} focusableWhenDisabled
            aria-label={t("own.unlinkModel", { name })} onClick={(event) => void unlink(focusAfterRow(event.currentTarget))}>
            {t("own.unlink")}
          </Button>
        </>
      }
    />
  );
}

// A competitor's product matched by code, EAN or hand with one of the product's models: linked in one click with the type the
// server suggests
export function SuggestionRow({ productId, item, onChanged }: { productId: number; item: SuggestedItem; onChanged: () => Promise<void> }) {
  const words = useWords();
  const { t } = words;
  const own = useOwnProducts();
  const { isPending, error, run } = useRowAction();
  const name = item.name ?? item.code;
  const type = linkTypeName(words, item.type);
  const link = (next: HTMLElement | null) => run(async () => {
    await own.link(productId, item.modelId, item.type);
    await onChanged();
    next?.focus();
    announce(t("own.linkedAs", { name, type }));
  });
  return (
    <ModelRow
      item={item}
      error={error}
      badge={null}
      actions={
        <>
          <Link to={catalogHrefOf(item.modelId)} className="relative touch-target text-sm text-primary underline-offset-4 hover:underline"
            aria-label={t("own.inCatalogOf", { name })}>
            {t("own.inCatalog")}
          </Link>
          <Button size="sm" className="relative touch-target" disabled={isPending} focusableWhenDisabled
            aria-label={t("own.linkAsOf", { name, type })} onClick={(event) => void link(focusAfterRow(event.currentTarget))}>
            {t("own.linkAs", { type })}
          </Button>
        </>
      }
    />
  );
}
