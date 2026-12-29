// The prices of a card and a variant's steps (owner's decisions 2026-12-07): the price shown, the regular one where a
// supplier's promotion lowers it, and the steps from larger lots with the one a run size takes in bold
import { Fragment } from "react";
import type { ResultVariant } from "@/core/api";
import { type PriceSpan, priceSpans } from "@/core/format";
import { type LadderLine, ladderLines, onlineVariant, regularPriceOf, variantLadder } from "@/core/quantity-price";
import { priceSpanText, priceStepText } from "@/core/text";
import { useWords } from "@/core/words";
import { OnlinePriceLine } from "@/catalog/OnlinePriceLine";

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

// A variant's steps in the table's cell, under them a competitor's steps ordered online
export function VariantLadder({ variant, quantity }: { variant: ResultVariant; quantity: number | undefined }) {
  const words = useWords();
  const ladder = variantLadder(variant, quantity);
  const online = onlineVariant(variant);
  const onlineLadder = online && variantLadder(online, quantity);
  if (!ladder) return null;
  return (
    <span className="block min-w-48 whitespace-normal">
      <PriceLadder {...ladder} />
      {onlineLadder ? (
        <span className={`mt-1 block ${SECONDARY_LINE}`}>
          {words.t("price.onlineSteps", { percent: variant.price?.online?.percent })}{" "}<PriceLadder {...onlineLadder} />
        </span>
      ) : null}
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

// The card's price, under it a competitor's price ordered online, the regular one where a promotion lowers it, then the
// steps and a competitor's steps ordered online
export function CardPrices({ prices, variants, quantity }: CardPricesProps) {
  const words = useWords();
  const regular = priceSpans(variants.map(regularPriceOf));
  const ladders = ladderLines(variants, quantity);
  const onlineLadders = ladderLines(variants.flatMap((variant) => onlineVariant(variant) ?? []), quantity);
  const percent = variants.find((variant) => variant.price?.online)?.price?.online?.percent;
  return (
    <>
      {/* Red, for the eye to find it on every card (managers' feedback 2026-12-14); the kit's one red for text */}
      {prices.length ? (
        <p className={PRICE_LINE}>{prices.map((span) => priceSpanText(words, span, quantity)).join("; ")}</p>
      ) : <p>{words.t("results.noPrice")}</p>}
      <OnlinePriceLine price={variants.map((variant) => variant.price)} />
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
      {onlineLadders.map((line) => (
        <p key={line.currency} className={SECONDARY_LINE}>
          {words.t("price.onlineSteps", { percent })}{" "}
          {prices.length > 1 ? `${line.currency}: ` : null}
          <PriceLadder steps={line.steps} inEffect={line.inEffect} />
        </p>
      ))}
    </>
  );
}
