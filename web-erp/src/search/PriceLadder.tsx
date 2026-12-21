// The prices of a card and a variant's steps (owner's decisions 2026-12-07): the price shown, the regular one where a
// supplier's promotion lowers it, and the steps from larger lots with the one a run size takes in bold
import { Fragment } from "react";
import type { ResultVariant } from "@/core/api";
import { type PriceSpan, priceSpans } from "@/core/format";
import { type LadderLine, ladderLines, regularPriceOf } from "@/core/quantity-price";
import { priceSpanText, priceStepText } from "@/core/text";
import { useWords } from "@/core/words";

const SECONDARY_LINE = "text-xs font-normal text-muted-foreground";
const PRICE_LINE = "text-destructive-foreground";

interface PriceLadderProps extends Omit<LadderLine, "currency"> {
  className?: string;
}

// One line of steps: each step stays whole and the line wraps between them (Midocean has up to 7, a competitor up to
// 28), the dot kept at the end of a line rather than the start of the next. A reader hears the steps apart and which
// one the run size takes.
export function PriceLadder({ steps, inEffect, className }: PriceLadderProps) {
  const words = useWords();
  return (
    <span className={className}>
      {steps.map((step, index) => (
        <Fragment key={step.minQuantity}>
          {index ? <><span aria-hidden="true">{"\u00a0· "}</span><span className="sr-only">, </span></> : null}
          {index === inEffect ? (
            <strong className="font-semibold whitespace-nowrap text-foreground">
              {priceStepText(words, step)}
              <span className="sr-only">{` (${words.t("results.stepInEffect")})`}</span>
            </strong>
          ) : (
            <span className="whitespace-nowrap">{priceStepText(words, step)}</span>
          )}
        </Fragment>
      ))}
    </span>
  );
}

interface CardPricesProps {
  // The card's price spans by currency (core/format.ts, variantSummary)
  prices: PriceSpan[];
  // With a run size, priced for it (core/quantity-price.ts)
  variants: ResultVariant[];
  quantity: number | undefined;
}

// The card's price, under it the regular one where a promotion lowers it, then the steps
export function CardPrices({ prices, variants, quantity }: CardPricesProps) {
  const words = useWords();
  const regular = priceSpans(variants.map(regularPriceOf));
  const ladders = ladderLines(variants, quantity);
  return (
    <>
      {/* Red, for the eye to find it on every card (managers' feedback 2026-12-14); the kit's one red for text */}
      {prices.length ? (
        <p className={PRICE_LINE}>{prices.map((span) => priceSpanText(words, span, quantity)).join("; ")}</p>
      ) : <p>{words.t("results.noPrice")}</p>}
      {regular.length ? (
        <p className={SECONDARY_LINE}>{words.t("results.regularPrice", { price: regular.map((span) => priceSpanText(words, span)).join("; ") })}</p>
      ) : null}
      {ladders.map((line) => (
        <p key={line.currency} className={SECONDARY_LINE}>
          {/* The price above names its currency only where the card has one */}
          {prices.length > 1 ? `${line.currency}: ` : null}
          <PriceLadder steps={line.steps} inEffect={line.inEffect} />
        </p>
      ))}
    </>
  );
}
