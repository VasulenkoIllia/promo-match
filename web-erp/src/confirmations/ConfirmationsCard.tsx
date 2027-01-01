import type { ReactNode } from "react";
import { confirmationPdfUrl, type OrderConfirmations } from "@/core/confirmations-api";
import { confirmationErrorOf } from "@/core/confirmations-text";
import { moneyText } from "@/core/orders-text";
import { dayText, useWords } from "@/core/words";
import type { Loaded } from "@/app/use-load";
import { GivenCard, GivenLine } from "@/documents/GivenCard";

interface ConfirmationsCardProps {
  loaded: Loaded<OrderConfirmations>;
  // Under the list once an offer is approved: how to make the next one, where the page itself does not
  children?: ReactNode;
}

// The confirmations given for an order, the newest first, each as the PDF the client has
export function ConfirmationsCard({ loaded, children }: ConfirmationsCardProps) {
  const words = useWords();
  const { t } = words;
  const isApproved = loaded.state.kind === "ok" && loaded.state.value.approved !== null;
  return (
    <GivenCard
      loaded={loaded}
      errorOf={confirmationErrorOf}
      words={{
        title: t("confirmations.list.title"), loading: t("confirmations.list.loading"),
        empty: `${t("confirmations.list.empty")}${isApproved ? "" : ` ${t("confirmations.list.needsApproval")}`}`,
      }}
      warningOf={({ isOutdated }) => (isOutdated ? t("confirmations.list.outdated") : null)}
      linesOf={({ confirmations }) => confirmations.map(({ id, number, issuedOn, offerNumber, gross, isReplaced }) => (
        <GivenLine key={id} number={number} href={confirmationPdfUrl(id)} label={t("confirmations.list.open", { number })}
          badge={isReplaced ? { id: "replaced", label: t("confirmations.list.replaced"), tone: "neutral" } : undefined}
          note={t("confirmations.list.dates", { issued: dayText(words, issuedOn), offer: offerNumber })}
          aside={t("confirmations.list.gross", { sum: moneyText(words, gross) })} />
      ))}
    >
      {() => (isApproved ? children : null)}
    </GivenCard>
  );
}
