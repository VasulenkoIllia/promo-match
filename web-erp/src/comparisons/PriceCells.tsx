import type { ComponentType } from "react";
import { Link } from "react-router";
import { isTakenOff, offersOf } from "@/core/comparison-query";
import type { ComparisonOffer, ComparisonRow } from "@/core/comparisons-api";
import { CatalogPhoto } from "@/core/CatalogPhoto";
import { useWords } from "@/core/words";
import { Button } from "@/components/ui/button";
import { ItemBadges } from "@/catalog/CatalogItemCard";
import { FOR_PAIRING, FROM_LIST } from "@/catalog/model-link";
import { type AskedPrice, DailyPrice, OfferPriceView } from "./PrintPrice";

const LINK = "inline-flex min-h-6 items-center text-primary underline-offset-4 hover:underline pointer-coarse:min-h-touch";

type HrefOf = (modelId: number) => string;

export function PurchaseCell({ row: { purchase, item, isPaired }, index, hrefOf }: { row: ComparisonRow; index: number; hrefOf: HrefOf }) {
  const { t, format } = useWords();
  // A competitor's product put there alone: its supplier was not asked for
  if (!purchase && !isPaired) return <p className="text-muted-foreground">{t("comparisons.noPurchaseAlone")}</p>;
  if (!purchase) {
    return (
      <>
        <p className="text-muted-foreground">{t("comparisons.noPair")}</p>
        {/* One supplier too many is taken off in the same place where a missing one is put */}
        {item.isActive ? (
          <Link to={hrefOf(item.modelId)} state={FOR_PAIRING} className={`${LINK} text-xs`}
            aria-label={t("comparisons.changePairsOf", { name: item.name ?? item.code })}>
            {t("comparisons.changePairs")}
          </Link>
        ) : null}
      </>
    );
  }
  return (
    <div className="space-y-0.5">
      <DailyPrice price={purchase.prices[index]} />
      <p className="text-xs text-muted-foreground">
        {purchase.importedAt ? t("comparisons.importedAt", { date: format.date(purchase.importedAt, "date") }) : t("comparisons.neverImported")}
      </p>
    </div>
  );
}

export interface Competitor {
  code: string;
  name: string;
}

// What is changed among a row's competitors' products, in this comparison alone
export interface RowActions {
  hrefOf: HrefOf;
  // Some change is being saved: nothing else is pressed meanwhile
  isBusy: boolean;
  onRemove: (row: ComparisonRow) => void;
  // competitor: whose cell asked
  onAdd: (row: ComparisonRow, competitor: Competitor | null) => void;
  onTakeOff: (row: ComparisonRow, offer: ComparisonOffer) => void;
}

const ROW_BUTTON = "-ml-2.5 text-xs";

type PriceView = ComponentType<{ offer: ComparisonOffer; asked: AskedPrice }>;

interface OfferProps extends Pick<RowActions, "hrefOf" | "isBusy"> {
  offer: ComparisonOffer;
  asked: AskedPrice;
  Price: PriceView;
  // Several pages of one competitor are told apart by name, and one put by hand may be another product
  isNamed: boolean;
  // null: the row's own product, which goes with the row
  onTakeOff: (() => void) | null;
}

function Offer({ offer, asked, Price, isNamed, hrefOf, isBusy, onTakeOff }: OfferProps) {
  const { t } = useWords();
  const name = offer.name ?? offer.code;
  const source = offer.source.name;
  return (
    <li className="space-y-0.5">
      {isNamed ? <p lang="de" className="line-clamp-2 break-words" title={name}>{name}</p> : null}
      {offer.isAddedHere ? <p className="text-xs text-muted-foreground">{t("comparisons.beside.addedHere")}</p> : null}
      <Price offer={offer} asked={asked} />
      <p className="flex flex-wrap gap-x-3 text-xs">
        <Link to={hrefOf(offer.modelId)} state={FROM_LIST} className={LINK} aria-label={t("comparisons.cardOf", { name, source })}>
          {t("comparisons.card")}
        </Link>
        {offer.pageUrl ? (
          <a
            className={LINK}
            href={offer.pageUrl}
            target="_blank"
            rel="noreferrer"
            referrerPolicy="no-referrer"
            aria-label={t("comparisons.siteOf", { name, source })}
          >
            {t("comparisons.site")}
          </a>
        ) : null}
      </p>
      {onTakeOff ? (
        <Button variant="ghost" size="sm" className={ROW_BUTTON} disabled={isBusy} focusableWhenDisabled
          aria-label={t("comparisons.beside.takeOffOf", { name, source, code: offer.code })} onClick={onTakeOff}>
          {t("comparisons.remove")}
        </Button>
      ) : null}
    </li>
  );
}

interface OffersProps extends Omit<RowActions, "onRemove"> {
  row: ComparisonRow;
  competitor: Competitor;
  asked: AskedPrice;
  // What stands for the price of each, where the prices themselves are elsewhere (PlacePrices.tsx)
  Price?: PriceView;
}

// Every page of one competitor that stands beside the product, all at once (owner's decision 2026-12-29)
export function OffersCell({ row, competitor, asked, Price = OfferPriceView, hrefOf, isBusy, onAdd, onTakeOff }: OffersProps) {
  const { t } = useWords();
  const offers = offersOf(row, competitor.code);
  if (!offers.length) {
    const name = row.item.name ?? row.item.code;
    return (
      <>
        <p className="text-muted-foreground">
          {t(isTakenOff(row, competitor.code) ? "comparisons.beside.takenOffHere" : row.isPaired ? "comparisons.notFound" : "comparisons.beside.notAdded")}
        </p>
        <Button variant="ghost" size="sm" className={ROW_BUTTON} disabled={isBusy} focusableWhenDisabled
          aria-label={t("comparisons.beside.openIn", { name, source: competitor.name })} onClick={() => onAdd(row, competitor)}>
          {t("comparisons.beside.openHere")}
        </Button>
      </>
    );
  }
  return (
    <ul className="space-y-3">
      {offers.map((offer) => (
        <Offer key={offer.modelId} offer={offer} asked={asked} Price={Price} isNamed={offers.length > 1 || offer.isAddedHere} hrefOf={hrefOf} isBusy={isBusy}
          onTakeOff={offer.modelId === row.item.modelId ? null : () => onTakeOff(row, offer)} />
      ))}
    </ul>
  );
}

interface ProductCellProps extends Omit<RowActions, "onTakeOff"> {
  row: ComparisonRow;
}

export function ProductCell({ row, hrefOf, isBusy, onRemove, onAdd }: ProductCellProps) {
  const { t } = useWords();
  const { item } = row;
  const name = item.name ?? item.code;
  return (
    <div className="flex items-start gap-3">
      <div className="flex size-14 shrink-0 items-center justify-center overflow-hidden rounded-md bg-muted *:size-full *:object-contain">
        {item.photo ? <CatalogPhoto url={item.photo.url} thumbUrl={item.photo.thumbUrl} alt="" /> : null}
      </div>
      <div className="min-w-0 flex-1 space-y-1">
        <Link
          to={hrefOf(item.modelId)}
          state={FROM_LIST}
          lang={item.textLanguage}
          className="relative inline-block touch-target font-medium text-primary underline-offset-4 hover:underline"
          title={name}
        >
          <span className="line-clamp-3 break-words">{name}</span>
        </Link>
        <p className="text-xs font-normal break-words text-muted-foreground">{item.source.name} · {item.code}</p>
        <div className="flex flex-wrap gap-1"><ItemBadges item={{ ...item, offers: [] }} /></div>
        <div className="-ml-2.5 flex flex-wrap items-center">
          <Button variant="ghost" size="sm" disabled={isBusy} focusableWhenDisabled aria-label={t("comparisons.beside.openOf", { name })}
            onClick={() => onAdd(row, null)}>
            {t("comparisons.beside.open")}
          </Button>
          <Button variant="ghost" size="sm" disabled={isBusy} focusableWhenDisabled aria-label={t("comparisons.removeOf", { name })}
            onClick={() => onRemove(row)}>
            {t("comparisons.remove")}
          </Button>
        </div>
      </div>
    </div>
  );
}
