import type { ReactNode } from "react";
import { deliveryNotePdfUrl, type OrderDeliveryNotes } from "@/core/delivery-notes-api";
import { deliveryNoteErrorOf } from "@/core/delivery-notes-text";
import { dayText, useWords } from "@/core/words";
import type { Loaded } from "@/app/use-load";
import { GivenCard, GivenLine } from "@/documents/GivenCard";

interface DeliveryNotesCardProps {
  loaded: Loaded<OrderDeliveryNotes>;
  // Under the list: how to make the next one, where the page itself does not
  children?: ReactNode;
}

// The delivery notes given for an order, the newest first, each as the PDF the client has
export function DeliveryNotesCard({ loaded, children }: DeliveryNotesCardProps) {
  const words = useWords();
  const { t } = words;
  return (
    <GivenCard
      loaded={loaded}
      errorOf={deliveryNoteErrorOf}
      words={{ title: t("deliveryNotes.list.title"), loading: t("deliveryNotes.list.loading"), empty: t("deliveryNotes.list.empty") }}
      warningOf={({ isOutdated }) => (isOutdated ? t("deliveryNotes.list.outdated") : null)}
      linesOf={({ deliveryNotes }) => deliveryNotes.map(({ id, number, issuedOn, confirmationNumber, isReplaced }) => (
        <GivenLine key={id} number={number} href={deliveryNotePdfUrl(id)} label={t("deliveryNotes.list.open", { number })}
          badge={isReplaced ? { id: "replaced", label: t("confirmations.list.replaced"), tone: "neutral" } : undefined}
          note={t("deliveryNotes.list.dates", { issued: dayText(words, issuedOn), confirmation: confirmationNumber })} />
      ))}
    >
      {({ isReady }) => (isReady ? children : <p className="text-muted-foreground">{t("deliveryNotes.list.needsConfirmation")}</p>)}
    </GivenCard>
  );
}
