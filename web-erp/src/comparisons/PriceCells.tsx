import { Link } from "react-router";
import type { ComparisonOffer, ComparisonRow, Purchase } from "@/core/comparisons-api";
import { CatalogPhoto } from "@/core/CatalogPhoto";
import { useWords } from "@/core/words";
import { Button } from "@/components/ui/button";
import { ItemBadges } from "@/catalog/CatalogItemCard";
import { FROM_LIST } from "@/catalog/model-link";
import { type AskedPrice, DailyPrice, OfferPriceView } from "./PrintPrice";

const LINK = "inline-flex min-h-6 items-center text-primary underline-offset-4 hover:underline pointer-coarse:min-h-touch";

export function PurchaseCell({ purchase, index }: { purchase: Purchase | null; index: number }) {
  const { t, format } = useWords();
  if (!purchase) return <p className="text-muted-foreground">{t("comparisons.noPair")}</p>;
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
  hrefOf: (modelId: number) => string;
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

// Every page of one competitor that sells the product, all at once (owner's decision 2026-12-29)
export function OffersCell({ offers, asked, hrefOf }: { offers: ComparisonOffer[]; asked: AskedPrice; hrefOf: OfferProps["hrefOf"] }) {
  const { t } = useWords();
  if (!offers.length) return <p className="text-muted-foreground">{t("comparisons.notFound")}</p>;
  return (
    <ul className="space-y-3">
      {offers.map((offer) => <Offer key={offer.modelId} offer={offer} asked={asked} isNamed={offers.length > 1} hrefOf={hrefOf} />)}
    </ul>
  );
}

interface ProductCellProps {
  row: ComparisonRow;
  hrefOf: OfferProps["hrefOf"];
  isBusy: boolean;
  onRemove: (row: ComparisonRow) => void;
}

export function ProductCell({ row, hrefOf, isBusy, onRemove }: ProductCellProps) {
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
      </div>
    </div>
  );
}
