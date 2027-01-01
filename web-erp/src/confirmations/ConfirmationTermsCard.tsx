import { useId, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { announce } from "@/lib/announce";
import {
  type ConfirmationDraft, type ConfirmationTerms, type DeliveryTerms, MAX_COMMENT_CHARS, MAX_DELIVERY_TIME_CHARS,
} from "@/core/confirmations-api";
import { addressTooLong, confirmationErrorOf, isAddressTooLong } from "@/core/confirmations-text";
import { useWords } from "@/core/words";
import { giveConfirmation, previewConfirmation } from "@/app/api";
import { TextField } from "@/app/TextField";
import { DocumentActions, NotSent } from "@/documents/DocumentActions";
import { DeliveryAddressField, LinesField } from "@/documents/LinesField";

type Fields = Record<keyof DeliveryTerms, string>;

// The fields start from the draft and follow it when it is read again, but for those the person has typed in: these stay,
// as long as the draft is for the client they were typed for
function useFields(draft: ConfirmationDraft) {
  // The first line of the address names the client: a street put right leaves it the same
  const client = draft.client[0] ?? "";
  const [typed, setTyped] = useState<{ client: string; fields: Partial<Fields> }>({ client, fields: {} });
  const { deliveryTime, deliveryAddress, comment } = draft;
  const fields: Fields = {
    deliveryTime: deliveryTime ?? "", deliveryAddress: deliveryAddress ?? "", comment: comment ?? "", ...(typed.client === client ? typed.fields : {}),
  };
  const setField = (field: keyof Fields) => (value: string) =>
    setTyped((now) => ({ client, fields: { ...(now.client === client ? now.fields : {}), [field]: value } }));
  return { fields, setField };
}

interface ConfirmationTermsCardProps {
  draft: ConfirmationDraft;
  onGiven: () => void;
  // The approval may not be what is on screen
  onFailed: () => void;
}

// What the confirmation says of the delivery, its preview, and the button that gives it a number for good
export function ConfirmationTermsCard({ draft, onGiven, onFailed }: ConfirmationTermsCardProps) {
  const { t } = useWords();
  const id = useId();
  const { orderId, version, manager, missing, replaces } = draft;
  const { fields: { deliveryTime, deliveryAddress, comment }, setField } = useFields(draft);
  const terms = (): ConfirmationTerms => {
    if (isAddressTooLong(deliveryAddress)) throw new NotSent(addressTooLong);
    return { deliveryTime: deliveryTime.trim() || null, deliveryAddress: deliveryAddress.trim() || null, comment: comment.trim() || null, version };
  };
  const give = async () => {
    const { confirmation } = await giveConfirmation(orderId, terms());
    announce(t("confirmations.terms.given", { number: confirmation.number }));
    onGiven();
  };
  return (
    <Card>
      <CardHeader><CardTitle><h2>{t("confirmations.terms.title")}</h2></CardTitle></CardHeader>
      <CardContent className="space-y-4">
        <TextField id={`${id}-time`} className="max-w-xl" label={t("confirmations.terms.deliveryTime")} hint={t("confirmations.terms.deliveryTimeHint")}
          value={deliveryTime} maxLength={MAX_DELIVERY_TIME_CHARS} autoComplete="off" onChange={setField("deliveryTime")} />
        <DeliveryAddressField id={`${id}-address`} value={deliveryAddress} onChange={setField("deliveryAddress")} />
        <LinesField id={`${id}-comment`} label={t("confirmations.terms.comment")} hint={t("confirmations.terms.commentHint")}
          value={comment} maxLength={MAX_COMMENT_CHARS} onChange={setField("comment")} />
        {manager === null ? null : <p className="break-words">{t("confirmations.terms.manager", { name: manager })}</p>}
        <DocumentActions isOff={missing.length > 0} check={terms} preview={async () => previewConfirmation(orderId, terms())} give={give}
          errorOf={confirmationErrorOf} onFailed={onFailed}
          words={{
            give: t("confirmations.terms.give"), title: t("confirmations.terms.giveTitle"),
            text: replaces === null ? t("confirmations.terms.giveText") : t("confirmations.terms.giveReplaces", { number: replaces }),
          }} />
      </CardContent>
    </Card>
  );
}
