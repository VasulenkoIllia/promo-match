// The prices of a printing on one place, and the rows of places a product has (core/place-rows.ts; owner's decision
// 2026-12-30: prices of the same place side by side, and all the places in sight).
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import type { ComparisonOffer, ComparisonRow, PlacePrice, Printing } from "@/core/comparisons-api";
import {
  collectedNoteText, partText, placeDoubtText, placeSizeText, printNamesText, runPriceText, runTotalText,
} from "@/core/comparison-text";
import { missingPlace, offerPlaces, type PlaceRow, placeRows } from "@/core/place-rows";
import { onlinePriceText } from "@/core/text";
import { useWords } from "@/core/words";
import { STATUS_ICONS } from "@/lib/icons";
import { type AskedPrice, OfferPriceView } from "./PrintPrice";

const SMALL = "text-xs text-muted-foreground";

export interface PlacesView {
  // The rows open now, those unfolded last
  rows: PlaceRow[];
  folded: number;
  isOpen: boolean;
  toggle: () => void;
}

export function usePlaces({ offers }: ComparisonRow, index: number): PlacesView {
  const [isOpen, setIsOpen] = useState(false);
  const { shown, folded } = useMemo(() => placeRows(offers, index), [offers, index]);
  return { rows: isOpen ? [...shown, ...folded] : shown, folded: folded.length, isOpen, toggle: () => setIsOpen(!isOpen) };
}

export function PlaceSize({ row }: { row: PlaceRow }) {
  return <>{placeSizeText(useWords(), row.areaMm)}</>;
}

export function MorePlaces({ view: { folded, isOpen, toggle }, name }: { view: PlacesView; name: string }) {
  const { t, format } = useWords();
  if (!folded) return null;
  const text = isOpen ? t("comparisons.places.less") : t("comparisons.places.more", { count: folded, formatted: format.number(folded) });
  return (
    <Button variant="ghost" size="sm" className="-ml-2.5 h-auto text-left text-xs whitespace-normal" aria-expanded={isOpen}
      aria-label={`${text}: ${name}`} onClick={toggle}>
      {text}
    </Button>
  );
}

// The names of the site stand in its own German, as every text of a product
function SiteNames({ names }: { names: string[] }) {
  const { names: listed, more } = printNamesText(useWords(), names);
  return <><span lang="de">{listed}</span>{more ? ` ${more}` : null}</>;
}

function Lines({ lines }: { lines: { name: string; isOfSite: boolean; amount: string }[] }) {
  return (
    <dl className="max-w-56 tabular-nums">
      {lines.map(({ name, isOfSite, amount }, index) => (
        // The site may write two lines by one name
        <div key={index} className="flex justify-between gap-3">
          <dt lang={isOfSite ? "de" : undefined} className="min-w-0 break-words">{name}</dt>
          <dd className="shrink-0">{amount}</dd>
        </div>
      ))}
    </dl>
  );
}

// What the price is made of, an order placed online and the other techniques of the place, folded: on the native
// disclosure, as the kit has none
function Details({ price, currency }: { price: PlacePrice; currency: string }) {
  const words = useWords();
  const { t, format } = words;
  const online = onlinePriceText(words, { currency, online: price.online });
  const parts = price.parts.map((part) => {
    const { name, amount } = partText(words, part);
    return { name: name ?? part.name ?? "", isOfSite: name === null, amount };
  });
  const others = price.others.map((other) => ({ name: other.print, isOfSite: true, amount: runPriceText(words, { ...other, currency }) }));
  if (!parts.length && !others.length && !online) return null;
  return (
    <details className={SMALL}>
      <summary className="min-h-6 cursor-pointer rounded-sm outline-none select-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-touch">
        {t(others.length ? "comparisons.places.detailsAndOthers" : "comparisons.places.details")}
      </summary>
      <div className="space-y-1.5 pb-1">
        <Lines lines={parts} />
        {online ? <p className="tabular-nums">{online}</p> : null}
        {others.length ? (
          <div>
            <p className="text-foreground">{t("comparisons.places.others")}</p>
            <Lines lines={others} />
            {price.unlisted ? <p>{t("comparisons.morePrints", { rest: format.number(price.unlisted) })}</p> : null}
          </div>
        ) : null}
      </div>
    </details>
  );
}

interface PlacePriceProps {
  price: PlacePrice;
  currency: string;
  quantity: number;
  printing: Printing;
}

function PlacePriceView({ price, currency, quantity, printing }: PlacePriceProps) {
  const words = useWords();
  const { t } = words;
  const doubt = placeDoubtText(words, price, printing);
  const Warn = STATUS_ICONS.warning;
  return (
    <div className="space-y-0.5">
      <p className="flex flex-wrap items-baseline gap-x-1.5">
        <span className="font-medium tabular-nums">{runPriceText(words, { ...price, currency })}</span>
        <span className="text-xs">{t(price.isDeliveryIncluded ? "comparisons.places.withDelivery" : "comparisons.places.withoutDelivery")}</span>
      </p>
      {doubt ? <p className="flex gap-1.5 text-xs text-warning-foreground"><Warn aria-hidden className="mt-0.5 size-3.5 shrink-0" /><span>{doubt}</span></p> : null}
      <p className={`${SMALL} tabular-nums`}>{runTotalText(words, { ...price, currency }, quantity)}</p>
      {price.print ? <p lang="de" className="text-xs break-words">{price.print}</p> : null}
      {price.places.length ? <p className={`${SMALL} break-words`}><SiteNames names={price.places} /></p> : null}
      {price.choices.length ? <p className={`${SMALL} break-words`}>{t("comparisons.places.onlyFor")} <SiteNames names={price.choices} /></p> : null}
      <Details price={price} currency={currency} />
    </div>
  );
}

// One competitor's prices on one place: of each of its pages, by name where there are several. offers: its own, at least one
export function PlaceCell({ row, offers, asked: { quantity, index, printing } }: { row: PlaceRow; offers: ComparisonOffer[]; asked: AskedPrice }) {
  const { t } = useWords();
  const having = offers.flatMap((offer) => {
    const prices = row.prices.get(offer.modelId);
    const currency = offerPlaces(offer.prices[index])?.note.currency;
    return prices && currency !== undefined ? [{ offer, currency, prices }] : [];
  });
  if (!having.length) return <p className="text-muted-foreground">{t(`comparisons.places.${missingPlace(row, offers, index)}`)}</p>;
  return (
    <ul className="space-y-3">
      {having.map(({ offer, currency, prices }) => (
        <li key={offer.modelId} className="space-y-1.5">
          {/* One added here by hand may be another product */}
          {offers.length > 1 || offer.isAddedHere ? <p lang="de" className="line-clamp-2 text-xs break-words" title={offer.name ?? offer.code}>{offer.name ?? offer.code}</p> : null}
          {prices.map((price, place) => <PlacePriceView key={place} price={price} currency={currency} quantity={quantity} printing={printing} />)}
        </li>
      ))}
    </ul>
  );
}

// Under the prices by place: when they were collected; of a page without them, why
export function PlacesNote({ offer, asked }: { offer: ComparisonOffer; asked: AskedPrice }) {
  const words = useWords();
  const places = offerPlaces(offer.prices[asked.index]);
  if (!places) return <OfferPriceView offer={offer} asked={asked} />;
  // Each of the prices says for itself whether it holds the delivery
  return <p className={`${SMALL} first-letter:uppercase`}>{collectedNoteText(words, { ...places.note, isDeliveryIncluded: false })}</p>;
}
