import type { ReactNode } from "react";
import { StatusBadge } from "@/components/erp/status-badge";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { STATUS_ICONS } from "@/lib/icons";
import { type ConfirmationHead, confirmationPdfUrl, type OrderConfirmations } from "@/core/confirmations-api";
import { confirmationErrorOf } from "@/core/confirmations-text";
import { moneyText } from "@/core/orders-text";
import { dayText, useWords } from "@/core/words";
import { ErrorNote } from "@/app/ErrorNote";
import type { Loaded } from "@/app/use-load";

function ConfirmationLine({ confirmation: { id, number, issuedOn, offerNumber, gross, isReplaced } }: { confirmation: ConfirmationHead }) {
  const words = useWords();
  const { t } = words;
  return (
    <li className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-3 first:pt-0 last:pb-0">
      <div className="min-w-0 space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <a className="relative touch-target font-medium break-words text-primary underline-offset-4 hover:underline" href={confirmationPdfUrl(id)} target="_blank"
            rel="noreferrer" aria-label={t("confirmations.list.open", { number })}>
            {number}
          </a>
          {isReplaced ? <StatusBadge status={{ id: "replaced", label: t("confirmations.list.replaced"), tone: "neutral" }} /> : null}
        </div>
        <p className="text-muted-foreground">{t("confirmations.list.dates", { issued: dayText(words, issuedOn), offer: offerNumber })}</p>
      </div>
      <p className="tabular-nums">{t("confirmations.list.gross", { sum: moneyText(words, gross) })}</p>
    </li>
  );
}

interface ConfirmationsCardProps {
  loaded: Loaded<OrderConfirmations>;
  // Under the list once an offer is approved: how to make the next one, where the page itself does not
  children?: ReactNode;
}

// The confirmations given for an order, the newest first, each as the PDF the client has
export function ConfirmationsCard({ loaded: { state, reload }, children }: ConfirmationsCardProps) {
  const { t } = useWords();
  const given = state.kind === "ok" ? state.value : null;
  const Icon = STATUS_ICONS.warning;
  return (
    <Card>
      <CardHeader><CardTitle><h2>{t("confirmations.list.title")}</h2></CardTitle></CardHeader>
      <CardContent className="space-y-4">
        {state.kind === "loading" ? <p role="status" className="text-muted-foreground">{t("confirmations.list.loading")}</p> : null}
        {state.kind === "error" ? (
          <ErrorNote error={confirmationErrorOf(state.error)}>
            <Button variant="outline" size="sm" className="relative touch-target" onClick={reload}>{t("common.retry")}</Button>
          </ErrorNote>
        ) : null}
        {given?.isOutdated ? <Alert variant="warning"><Icon aria-hidden /><AlertDescription>{t("confirmations.list.outdated")}</AlertDescription></Alert> : null}
        {given && !given.confirmations.length ? (
          <p className="text-muted-foreground">{t("confirmations.list.empty")}{given.approved ? "" : ` ${t("confirmations.list.needsApproval")}`}</p>
        ) : null}
        {given?.confirmations.length ? (
          <ul className="divide-y" aria-label={t("confirmations.list.title")}>
            {given.confirmations.map((confirmation) => <ConfirmationLine key={confirmation.id} confirmation={confirmation} />)}
          </ul>
        ) : null}
        {given?.approved ? children : null}
      </CardContent>
    </Card>
  );
}
