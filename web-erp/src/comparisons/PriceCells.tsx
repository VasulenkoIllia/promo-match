import { Link } from "react-router";
import type { CatalogItem } from "@/core/catalog-api";
import { offersOf } from "@/core/comparison-query";
import type { ComparisonOffer, ComparisonRow } from "@/core/comparisons-api";
import { CatalogPhoto } from "@/core/CatalogPhoto";
import { useWords } from "@/core/words";
import { Button } from "@/components/ui/button";
import { ItemBadges } from "@/catalog/CatalogItemCard";
import { forPairing, FROM_LIST } from "@/catalog/model-link";
import { type AskedPrice, DailyPrice, OfferPriceView } from "./PrintPrice";

const LINK = "inline-flex min-h-6 items-center text-primary underline-offset-4 hover:underline pointer-coarse:min-h-touch";

type HrefOf = (modelId: number) => string;

// To the card's form that pairs the product by hand (owner's decision 2026-12-30). competitor: whose product is looked
// for; absent: any of several will do
function PairLink({ item, competitor, hrefOf }: { item: CatalogItem; competitor?: { code: string; name: string }; hrefOf: HrefOf }) {
  const { t } = useWords();
  if (!item.isActive) return null;
  const name = item.name ?? item.code;
  return (
    <Link to={hrefOf(item.modelId)} state={forPairing(competitor?.code ?? null)} className={`${LINK} text-xs`}
      aria-label={competitor ? t("comparisons.addPairIn", { name, source: competitor.name }) : t("comparisons.addPairOf", { name })}>
      {t("comparisons.addPair")}
    </Link>
  );
}

export function PurchaseCell({ row: { purchase, item }, index, hrefOf }: { row: ComparisonRow; index: number; hrefOf: HrefOf }) {
  const { t, format } = useWords();
  if (!purchase) {
    return (
      <>
        <p className="text-muted-foreground">{t("comparisons.noPair")}</p>
        {/* One supplier too many is taken off in the same place where a missing one is put */}
        {item.isActive ? (
          <Link to={hrefOf(item.modelId)} state={forPairing(null)} className={`${LINK} text-xs`}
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

interface OfferProps {
  offer: ComparisonOffer;
  asked: AskedPrice;
  // Several pages of one competitor are told apart by name
  isNamed: boolean;
  hrefOf: HrefOf;
}

function Offer({ offer, asked, isNamed, hrefOf }: OfferProps) {
  const { t } = useWords();
  const name = offer.name ?? offer.code;
  const source = offer.source.name;
  return (
    <li className="space-y-0.5">
      {isNamed ? <p lang="de" className="line-clamp-2 break-words" title={name}>{name}</p> : null}
      <OfferPriceView offer={offer} asked={asked} />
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
    </li>
  );
}

// The competitors that are not found to sell the product; a row of a competitor's own product has no other side to pair
export function NotFound({ row, competitors, hrefOf }: { row: ComparisonRow; competitors: { code: string; name: string }[]; hrefOf: HrefOf }) {
  return row.purchase ? <PairLink item={row.item} competitor={competitors.length === 1 ? competitors[0] : undefined} hrefOf={hrefOf} /> : null;
}

interface OffersProps extends Omit<OfferProps, "offer" | "isNamed"> {
  row: ComparisonRow;
  competitor: { code: string; name: string };
}

// Every page of one competitor that sells the product, all at once (owner's decision 2026-12-29)
export function OffersCell({ row, competitor, asked, hrefOf }: OffersProps) {
  const { t } = useWords();
  const offers = offersOf(row, competitor.code);
  if (!offers.length) {
    return (
      <>
        <p className="text-muted-foreground">{t("comparisons.notFound")}</p>
        <NotFound row={row} competitors={[competitor]} hrefOf={hrefOf} />
      </>
    );
  }
  return (
    <ul className="space-y-3">
      {offers.map((offer) => <Offer key={offer.modelId} offer={offer} asked={asked} isNamed={offers.length > 1} hrefOf={hrefOf} />)}
    </ul>
  );
}

interface ProductCellProps {
  row: ComparisonRow;
  // The competitors with no column of their own to pair the product in: none of the products is found there
  without: { code: string; name: string }[];
  hrefOf: OfferProps["hrefOf"];
  isBusy: boolean;
  onRemove: (row: ComparisonRow) => void;
}

export function ProductCell({ row, without, hrefOf, isBusy, onRemove }: ProductCellProps) {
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
        <div className="flex flex-wrap items-center gap-x-3 font-normal">
          <Button
            variant="ghost"
            size="sm"
            className="-ml-2.5"
            disabled={isBusy}
            focusableWhenDisabled
            aria-label={t("comparisons.removeOf", { name })}
            onClick={() => onRemove(row)}
          >
            {t("comparisons.remove")}
          </Button>
          {without.length ? <NotFound row={row} competitors={without} hrefOf={hrefOf} /> : null}
        </div>
      </div>
    </div>
  );
}
