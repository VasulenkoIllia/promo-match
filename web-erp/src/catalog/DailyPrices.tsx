import { type MouseEvent, useId, useState } from "react";
import { flushSync } from "react-dom";
import { Button } from "@/components/ui/button";
import type { DailyPrice, DailyStep } from "@/core/catalog-api";
import { dailyNoteText, noPriceText, runPriceText, stepQuantityText } from "@/core/comparison-text";
import { amountText } from "@/core/text";
import { useWords } from "@/core/words";

// A usual product has up to 11 quantities, a print shop's over two hundred
const FIRST_STEPS = 12;

function Step({ step, isOwnSteps }: { step: DailyStep; isOwnSteps: boolean }) {
  const words = useWords();
  return (
    <div className="rounded-md border px-2 py-1.5 tabular-nums">
      <dt className="text-xs text-muted-foreground">{stepQuantityText(words, step.quantity, isOwnSteps)}</dt>
      <dd>
        <span className="font-medium">{runPriceText(words, step)}</span>
        {step.online ? (
          <span className="block text-xs text-muted-foreground">
            {words.t("catalog.prices.online", { price: amountText(words, Number(step.online.amount)) })}
          </span>
        ) : null}
      </dd>
    </div>
  );
}

function Steps({ daily: { steps, isOwnSteps, limit } }: { daily: DailyPrice }) {
  const words = useWords();
  const { t, format } = words;
  const id = useId();
  const [isWhole, setIsWhole] = useState(false);
  const percent = steps.find((step) => step.online)?.online?.percent;
  const shown = isWhole ? steps : steps.slice(0, FIRST_STEPS);

  // Two hundred quantities fold away above the button: the card scrolls back to it, or it is left out of sight
  function toggle({ currentTarget }: MouseEvent<HTMLButtonElement>) {
    flushSync(() => setIsWhole(!isWhole));
    if (isWhole) currentTarget.scrollIntoView({ block: "center" });
  }

  return (
    <>
      <dl id={id} className="grid grid-cols-[repeat(auto-fill,minmax(6.75rem,1fr))] gap-2">
        {shown.map((step) => <Step key={step.quantity} step={step} isOwnSteps={isOwnSteps} />)}
      </dl>
      {steps.length > FIRST_STEPS ? (
        <Button variant="outline" size="sm" className="relative touch-target" aria-expanded={isWhole} aria-controls={id} onClick={toggle}>
          {isWhole ? t("catalog.daily.fewer") : t("catalog.daily.all", { formatted: format.number(steps.length) })}
        </Button>
      ) : null}
      {limit ? <p className="text-muted-foreground">{noPriceText(words, limit)}</p> : null}
      {steps.some((step) => step.isLowest) ? <p className="text-muted-foreground">{t("catalog.daily.lowest")}</p> : null}
      {percent === undefined ? null : <p className="text-muted-foreground">{t("catalog.prices.legendOnline", { percent })}</p>}
    </>
  );
}

// The price of a competitor's product the nightly import brings, by quantity, at the top of its card: it stood in the
// folded variants alone, and the card read as if it had none (owner's request 2026-12-30)
export function DailyPrices({ daily, collectedAt }: { daily: DailyPrice | null; collectedAt: string | null }) {
  const words = useWords();
  const { t } = words;
  return (
    <section className="space-y-2 text-sm">
      <h3 className="font-medium">{t("catalog.daily.title")}</h3>
      {daily ? (
        <>
          <p className="text-muted-foreground">{dailyNoteText(words, daily, collectedAt)}</p>
          <Steps daily={daily} />
        </>
      ) : <p className="text-muted-foreground">{t("catalog.daily.none")}</p>}
    </section>
  );
}
