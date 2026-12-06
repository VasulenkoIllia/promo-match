// The prices of a card and a variant's steps (owner's decisions 2026-12-07): the price shown, the regular one where a
// supplier's promotion lowers it, and the steps from larger lots with the one a run size takes in bold
import { Fragment } from "react";
import type { ResultVariant } from "@/core/api";
import { type PriceSpan, priceSpans } from "@/core/format";
import { type LadderLine, ladderLines, regularPriceOf } from "@/core/quantity-price";
import { priceSpanText, text } from "@/core/text";

const SECONDARY_LINE = "text-xs font-normal text-muted-foreground";

interface PriceLadderProps extends Omit<LadderLine, "currency"> {
  className?: string;
}

// One line of steps: each step stays whole and the line wraps between them (Midocean has up to 7, a competitor up to
// 28), the dot kept at the end of a line rather than the start of the next. A reader hears the steps apart and which
// one the run size takes.
export function PriceLadder({ steps, inEffect, className }: PriceLadderProps) {
  return (
    <span className={className}>
      {steps.map((step, index) => (
        <Fragment key={step.minQuantity}>
          {index ? <><span aria-hidden="true">{"\u00a0· "}</span><span className="sr-only">, </span></> : null}
          {index === inEffect ? (
            <strong className="font-semibold whitespace-nowrap text-foreground">
              {text.results.priceStep(step)}
              <span className="sr-only">{text.results.stepInEffect}</span>
            </strong>
          ) : (
            <span className="whitespace-nowrap">{text.results.priceStep(step)}</span>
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
  const regular = priceSpans(variants.map(regularPriceOf));
  const ladders = ladderLines(variants, quantity);
  return (
    <>
      <p>{prices.length ? prices.map((span) => priceSpanText(span, quantity)).join("; ") : text.results.noPrice}</p>
      {regular.length ? (
        <p className={SECONDARY_LINE}>{text.results.regularPrice(regular.map((span) => priceSpanText(span)).join("; "))}</p>
      ) : null}
      {ladders.map((line) => (
        <p key={line.currency} className={SECONDARY_LINE}>
          {/* The price above names its currency only where the card has one */}
          {prices.length > 1 ? text.results.stepsOf(line.currency) : null}
          <PriceLadder steps={line.steps} inEffect={line.inEffect} />
        </p>
      ))}
    </>
  );
}
