import type { CollectedPrice, ComparisonOffer, NoPrintPrice, Printing, QuantityPrice, RunPrice } from "@/core/comparisons-api";
import {
  collectedNoteText, differenceText, noPriceText, noPrintPriceText, offerTermsText, partText, printNamesText, runPriceText,
  runTotalText,
} from "@/core/comparison-text";
import { onlinePriceText } from "@/core/text";
import { useWords } from "@/core/words";

const SMALL = "text-xs text-muted-foreground";

// Which price of the comparison is on screen
export interface AskedPrice {
  quantity: number;
  // The place of the quantity among the comparison's
  index: number;
  printing: Printing;
}

function OnlinePrice({ price }: { price: Pick<RunPrice, "currency" | "online"> }) {
  const online = onlinePriceText(useWords(), price);
  return online ? <p className={`${SMALL} tabular-nums`}>{online}</p> : null;
}

// The daily price of the quantity on screen, or why there is none; under it the difference and the online order's
export function DailyPrice({ price }: { price: QuantityPrice }) {
  const words = useWords();
  if (price.kind !== "price") return <p className="text-muted-foreground">{noPriceText(words, price)}</p>;
  const difference = differenceText(words, price);
  return (
    <>
      <p className="font-medium tabular-nums">{runPriceText(words, price)}</p>
      {difference ? <p className="tabular-nums">{difference}</p> : null}
      <OnlinePrice price={price} />
    </>
  );
}

function DailyNote({ offer }: { offer: ComparisonOffer }) {
  const words = useWords();
  const { t, format } = words;
  const parts = [offerTermsText(words, offer), offer.collectedAt ? t("comparisons.collectedAt", { date: format.date(offer.collectedAt, "date") }) : null];
  return <p className={SMALL}>{parts.filter((part) => part !== null).join(", ")}</p>;
}

// The names of the printing and the site's own lines are the site's German words, as every text of a product
function Collected({ price, quantity }: { price: CollectedPrice; quantity: number }) {
  const words = useWords();
  const { t } = words;
  return (
    <>
      <p className="font-medium tabular-nums">{runPriceText(words, price)}</p>
      <p className={`${SMALL} tabular-nums`}>{runTotalText(words, price, quantity)}</p>
      {price.prints.length ? <p lang="de" className="text-xs break-words">{price.prints.join(", ")}</p> : null}
      {price.parts.length ? (
        <div role="group" aria-label={t("comparisons.partsOf")}>
          <dl className={`${SMALL} max-w-56 tabular-nums`}>
            {price.parts.map((part, index) => {
              const { name, amount } = partText(words, part);
              return (
                // The site may write two lines by one name
                <div key={index} className="flex justify-between gap-3">
                  <dt lang={name === null ? "de" : undefined} className="min-w-0 break-words">{name ?? part.name}</dt>
                  <dd>{amount}</dd>
                </div>
              );
            })}
          </dl>
        </div>
      ) : null}
      <OnlinePrice price={price} />
      <p className={SMALL}>{collectedNoteText(words, price)}</p>
    </>
  );
}

function PrintNames({ prints }: { prints: string[] }) {
  const { names, more } = printNamesText(useWords(), prints);
  return <p className="text-xs break-words"><span lang="de">{names}</span>{more ? ` ${more}` : null}</p>;
}

// The daily price below is small: it holds a printing nobody asked for, or may (owner's decision 2026-12-29)
function Missing({ price, offer, printing }: { price: NoPrintPrice & { daily?: QuantityPrice }; offer: ComparisonOffer; printing: Printing }) {
  const words = useWords();
  const { t } = words;
  const { daily } = price;
  return (
    <>
      <p className="break-words text-muted-foreground first-letter:uppercase">{noPrintPriceText(words, price, printing)}</p>
      {price.kind === "print-unnamed" && price.prints.length ? <PrintNames prints={price.prints} /> : null}
      {daily ? (
        <>
          <p className={`${SMALL} tabular-nums`}>
            {daily.kind === "price" ? t("comparisons.daily", { price: runPriceText(words, daily) })
              : t("comparisons.dailyMissing", { reason: noPriceText(words, daily) })}
          </p>
          {daily.kind === "price" ? <OnlinePrice price={daily} /> : null}
          <DailyNote offer={offer} />
        </>
      ) : null}
    </>
  );
}

export function OfferPriceView({ offer, asked }: { offer: ComparisonOffer; asked: AskedPrice }) {
  const price = offer.prices[asked.index];
  switch (price.kind) {
    case "collected":
      return <Collected price={price} quantity={asked.quantity} />;
    case "not-collected":
    case "print-not-collected":
    case "print-unnamed":
    case "print-absent":
    case "quantity-not-collected":
    case "site-reason":
      return <Missing price={price} offer={offer} printing={asked.printing} />;
    default:
      return <><DailyPrice price={price} /><DailyNote offer={offer} /></>;
  }
}
