import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { announce } from "@/lib/announce";
import type { CollectedPrices as Prices, PriceOrder, PriceRequest } from "@/core/prices-api";
import {
  askedText, collectedText, failureText, incompleteText, pricesErrorText, progressPercent, progressText,
} from "@/core/prices-text";
import { errorTextFor } from "@/core/text";
import { useWords } from "@/core/words";
import { ErrorNote } from "@/app/ErrorNote";
import { PriceGridTable } from "./PriceGridTable";
import { PriceOrderForm } from "./PriceOrderForm";
import { useProductPrices } from "./use-product-prices";

// The table on screen anew, with all it shows: what was asked for may have been less
const renewalOf = ({ scope }: Prices): PriceRequest =>
  ({ quantities: scope.quantities, isSiteQuantities: scope.isSiteQuantities, printOptions: scope.variants, isRenewed: true });

// The bar never goes back: the service learns how many prices a product has as it reads them
function useSteadyPercent(order: PriceOrder): number | null {
  const percent = progressPercent(order);
  const [shown, setShown] = useState(percent);
  if (percent !== null && (shown === null || percent > shown)) setShown(percent);
  return percent === null ? shown : Math.max(percent, shown ?? 0);
}

function OrderProgress({ order, isPollFailing }: { order: PriceOrder; isPollFailing: boolean }) {
  const words = useWords();
  const { t } = words;
  const percent = useSteadyPercent(order);
  const text = isPollFailing ? t("catalog.prices.progress.offline") : progressText(words, order);
  return (
    <div className="space-y-2 rounded-md border p-3 text-sm">
      <p>{t("catalog.prices.progress.asked", { scope: askedText(words, order.asked) })}</p>
      <Progress
        value={percent}
        className="**:data-[slot=progress-track]:h-2"
        aria-label={t("catalog.prices.progress.label")}
        aria-valuetext={text}
      />
      <p className="text-muted-foreground tabular-nums">{text}</p>
    </div>
  );
}

function PricesShown({ prices, name }: { prices: Prices; name: string }) {
  const words = useWords();
  const { t } = words;
  const incomplete = incompleteText(words, prices);
  return (
    <div className="space-y-2 text-sm">
      <p>{collectedText(words, prices)}</p>
      {prices.isReused ? <p className="text-muted-foreground">{t("catalog.prices.reused")}</p> : null}
      {incomplete ? <p>{incomplete}</p> : null}
      <p className="text-muted-foreground">{t(prices.isVatIncluded ? "catalog.prices.legendGross" : "catalog.prices.legendNet")}</p>
      <PriceGridTable prices={prices} name={name} />
    </div>
  );
}

// A competitor's prices by printing and quantity, collected on request (owner's decision 2026-12-23): the last ones with
// their date, the collection going on, whoever started it, and the form of a new one. Drawn for no product whose prices
// are not collected on request.
export function CollectedPrices({ modelId, name }: { modelId: number; name: string }) {
  const words = useWords();
  const { t } = words;
  const { state, reload, isPollFailing, isOrdering, orderError, order: send } = useProductPrices(modelId);
  const [isFormOpen, setIsFormOpen] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const value = state.kind === "ok" ? state.value : null;
  const isGoing = value?.order != null;
  // The end of a collection watched here is said aloud: the bar only goes away
  const wasGoing = useRef(false);
  const endText = value?.failure ? t("catalog.prices.progress.ended") : t("catalog.prices.progress.done");
  useEffect(() => {
    if (wasGoing.current && !isGoing && value) announce(endText);
    wasGoing.current = isGoing;
  }, [isGoing, value, endText]);

  if (state.kind === "loading") return <p className="text-sm text-muted-foreground">{t("catalog.prices.loading")}</p>;
  if (state.kind === "error") {
    const failed = errorTextFor(state.error, pricesErrorText);
    return (
      <ErrorNote error={{ ...failed, message: (each) => `${each.t("catalog.prices.failed")} ${failed.message(each)}` }}>
        <Button variant="outline" size="sm" className="relative touch-target" onClick={reload}>{t("common.retry")}</Button>
      </ErrorNote>
    );
  }
  if (!value) return null;
  const { order, prices, failure, form, canCollect } = value;

  // The form and the pressed button go away: the focus, and the scroll with it, stays with the block they were in
  function closeForm() {
    setIsFormOpen(false);
    heading.current?.focus();
  }

  async function start(request: PriceRequest) {
    if (isOrdering) return;
    if (await send(request)) closeForm();
  }

  const isAsking = canCollect && !order;
  return (
    <section className="space-y-3">
      <div className="space-y-1">
        <h3 ref={heading} tabIndex={-1} className="font-medium outline-none">{t("catalog.prices.title")}</h3>
        <p className="text-sm text-muted-foreground">{t("catalog.prices.hint")}</p>
      </div>
      {order ? <OrderProgress key={order.createdAt} order={order} isPollFailing={isPollFailing} /> : null}
      {failure && !order ? <ErrorNote error={{ message: (each) => failureText(each, failure), detail: null }} /> : null}
      {orderError ? <ErrorNote error={errorTextFor(orderError, pricesErrorText)} /> : null}
      {!prices && !order && !failure ? <p className="text-sm text-muted-foreground">{t("catalog.prices.none")}</p> : null}
      {canCollect || order ? null : <p className="text-sm text-muted-foreground">{t("catalog.prices.unavailable")}</p>}
      {isAsking && isFormOpen ? (
        <PriceOrderForm form={form} isSending={isOrdering} onStart={(request) => void start(request)} onClose={closeForm} />
      ) : null}
      {isAsking && !isFormOpen ? (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" className="relative touch-target" disabled={isOrdering} focusableWhenDisabled onClick={() => setIsFormOpen(true)}>
            {t("catalog.prices.collect")}
          </Button>
          {prices ? (
            <Button
              variant="outline" size="sm" className="relative touch-target" disabled={isOrdering} focusableWhenDisabled
              onClick={() => void start(renewalOf(prices))}
            >
              {t("catalog.prices.renew")}
            </Button>
          ) : null}
        </div>
      ) : null}
      {prices ? <PricesShown prices={prices} name={name} /> : null}
    </section>
  );
}
