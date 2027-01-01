import { useId, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { announce } from "@/lib/announce";
import { addressTooLong, isAddressTooLong } from "@/core/confirmations-text";
import type { DeliveryNoteDraft, DeliveryNoteTerms } from "@/core/delivery-notes-api";
import { deliveryNoteErrorOf } from "@/core/delivery-notes-text";
import { useWords } from "@/core/words";
import { giveDeliveryNote, previewDeliveryNote } from "@/app/api";
import { DocumentActions, NotSent } from "@/documents/DocumentActions";
import { DeliveryAddressField } from "@/documents/LinesField";

interface DeliveryNoteTermsCardProps {
  draft: DeliveryNoteDraft;
  onGiven: () => void;
  // The approval may not be what is on screen
  onFailed: () => void;
}

// Where the goods go, a preview of the delivery note, and the button that gives it a number for good
export function DeliveryNoteTermsCard({ draft, onGiven, onFailed }: DeliveryNoteTermsCardProps) {
  const { t } = useWords();
  const id = useId();
  const { orderId, version, manager, missing, replaces, invoice } = draft;
  // The first line of the address names the client: what was typed for one never goes out to another
  const client = draft.client[0] ?? "";
  const [typed, setTyped] = useState<{ client: string; address: string } | null>(null);
  const address = typed?.client === client ? typed.address : draft.deliveryAddress ?? "";
  const terms = (): DeliveryNoteTerms => {
    if (isAddressTooLong(address)) throw new NotSent(addressTooLong);
    return { deliveryAddress: address.trim() || null, version };
  };
  const give = async () => {
    const { deliveryNote } = await giveDeliveryNote(orderId, terms());
    announce(t("deliveryNotes.terms.given", { number: deliveryNote.number }));
    onGiven();
  };
  const question = [
    replaces === null ? t("deliveryNotes.terms.giveText") : t("deliveryNotes.terms.giveReplaces", { number: replaces }),
    ...(invoice === null ? [] : [t("deliveryNotes.terms.giveInvoiced", { number: invoice })]),
  ].join(" ");
  return (
    <Card>
      <CardHeader><CardTitle><h2>{t("deliveryNotes.terms.title")}</h2></CardTitle></CardHeader>
      <CardContent className="space-y-4">
        <DeliveryAddressField id={`${id}-address`} value={address} onChange={(value) => setTyped({ client, address: value })} />
        {manager === null ? null : <p className="break-words">{t("confirmations.terms.manager", { name: manager })}</p>}
        <DocumentActions isOff={missing.length > 0} check={terms} preview={async () => previewDeliveryNote(orderId, terms())} give={give}
          errorOf={deliveryNoteErrorOf} onFailed={onFailed}
          words={{ give: t("deliveryNotes.terms.give"), title: t("deliveryNotes.terms.giveTitle"), text: question }} />
      </CardContent>
    </Card>
  );
}
