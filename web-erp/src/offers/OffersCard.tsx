import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { type OfferHead, offerPdfUrl } from "@/core/offers-api";
import { offerErrorOf } from "@/core/offers-text";
import { moneyText } from "@/core/orders-text";
import { dayText, useWords } from "@/core/words";
import { ErrorNote } from "@/app/ErrorNote";
import type { Loaded } from "@/app/use-load";

function OfferLine({ offer: { id, number, issuedOn, validUntil, gross }, children }: { offer: OfferHead; children?: ReactNode }) {
  const words = useWords();
  const { t } = words;
  return (
    <li className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-3 first:pt-0 last:pb-0">
      <div className="min-w-0 space-y-1">
        <a className="relative touch-target font-medium break-words text-primary underline-offset-4 hover:underline" href={offerPdfUrl(id)} target="_blank" rel="noreferrer"
          aria-label={t("offers.list.open", { number })}>
          {number}
        </a>
        <p className="text-muted-foreground">{t("offers.list.dates", { issued: dayText(words, issuedOn), until: dayText(words, validUntil) })}</p>
      </div>
      <p className="tabular-nums">{gross === null ? t("offers.list.noSum") : t("offers.list.gross", { sum: moneyText(words, gross) })}</p>
      {children}
    </li>
  );
}

interface OffersCardProps {
  loaded: Loaded<{ offers: OfferHead[] }>;
  // Under each offer: its approval, where the page has it
  approvalOf?: (offer: OfferHead) => ReactNode;
  // Under the list: how to make the next one, where the page itself does not
  children?: ReactNode;
}

// The offers given for an order, the newest first, each as the PDF the client has
export function OffersCard({ loaded: { state, reload }, approvalOf, children }: OffersCardProps) {
  const { t } = useWords();
  return (
    <Card>
      <CardHeader><CardTitle><h2>{t("offers.list.title")}</h2></CardTitle></CardHeader>
      <CardContent className="space-y-4">
        {state.kind === "loading" ? <p role="status" className="text-muted-foreground">{t("offers.list.loading")}</p> : null}
        {state.kind === "error" ? (
          <ErrorNote error={offerErrorOf(state.error)}>
            <Button variant="outline" size="sm" className="relative touch-target" onClick={reload}>{t("common.retry")}</Button>
          </ErrorNote>
        ) : null}
        {state.kind === "ok" && !state.value.offers.length ? <p className="text-muted-foreground">{t("offers.list.empty")}</p> : null}
        {state.kind === "ok" && state.value.offers.length ? (
          <ul className="divide-y" aria-label={t("offers.list.title")}>
            {state.value.offers.map((offer) => <OfferLine key={offer.id} offer={offer}>{approvalOf?.(offer)}</OfferLine>)}
          </ul>
        ) : null}
        {children}
      </CardContent>
    </Card>
  );
}
