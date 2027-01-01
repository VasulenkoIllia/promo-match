import { useId, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { announce } from "@/lib/announce";
import { isDayWithin, validUntilDays } from "@/core/invoices-text";
import { MAX_PRODUCTION_TIME_CHARS, type OfferDraft, type OfferTerms } from "@/core/offers-api";
import { offerErrorOf } from "@/core/offers-text";
import { useWords } from "@/core/words";
import { giveOffer, previewOffer } from "@/app/api";
import { TextField } from "@/app/TextField";
import { DocumentActions, NotSent } from "@/documents/DocumentActions";

interface OfferTermsCardProps {
  draft: OfferDraft;
  // Once the fields of the page are saved, the version of the order they gave; null: one of them was not taken
  saved: () => Promise<string | null>;
  onGiven: () => void;
  // The order may not be what is on screen
  onFailed: () => void;
}

// What the offer says of itself, its preview, and the button that gives it a number for good
export function OfferTermsCard({ draft, saved, onGiven, onFailed }: OfferTermsCardProps) {
  const { t } = useWords();
  const id = useId();
  const { orderId, manager, missing, hasSum, issuedOn } = draft;
  const [validUntil, setValidUntil] = useState(draft.validUntil);
  const [productionTime, setProductionTime] = useState(draft.productionTime ?? "");

  const range = validUntilDays(issuedOn);
  const isDayRight = isDayWithin(validUntil, range);
  const checkDay = () => {
    if (!isDayRight) throw new NotSent((words) => words.t("offers.invalid.validUntil"));
  };
  // NotSent: the day is not right, or a field above is not saved and the offer would go out without what stands in it
  const terms = async (): Promise<OfferTerms> => {
    checkDay();
    const version = await saved();
    if (version === null) throw new NotSent((words) => words.t("offers.terms.unsaved"));
    return { validUntil, productionTime: productionTime.trim() || null, version };
  };

  const give = async () => {
    const { offer } = await giveOffer(orderId, await terms());
    announce(t("offers.terms.given", { number: offer.number }));
    onGiven();
  };

  return (
    <Card>
      <CardHeader><CardTitle><h2>{t("offers.terms.title")}</h2></CardTitle></CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-wrap gap-4">
          <TextField id={`${id}-until`} className="w-44" type="date" required {...range} label={t("offers.terms.validUntil")}
            error={isDayRight ? null : t("offers.invalid.validUntil")} value={validUntil} onChange={setValidUntil} />
          <TextField id={`${id}-time`} className="w-full max-w-md" label={t("offers.terms.productionTime")} hint={t("offers.terms.productionTimeHint")}
            value={productionTime} maxLength={MAX_PRODUCTION_TIME_CHARS} autoComplete="off" onChange={setProductionTime} />
        </div>
        {manager.name === null ? null : (
          <div className="flex items-center gap-3">
            {manager.photoUrl === null ? null : <img src={manager.photoUrl} alt="" width={40} height={40} className="size-10 rounded-md border object-cover" />}
            <p className="min-w-0 break-words">
              {t("offers.terms.manager", { name: manager.name })}{manager.photoUrl === null ? ` ${t("offers.terms.noManagerPhoto")}` : ""}
            </p>
          </div>
        )}
        {missing.length ? null : <p className="text-muted-foreground">{t(hasSum ? "offers.terms.withSum" : "offers.terms.noSum")}</p>}
        <DocumentActions isOff={missing.length > 0} check={checkDay} preview={async () => previewOffer(orderId, await terms())} give={give}
          errorOf={offerErrorOf} onFailed={onFailed}
          words={{ give: t("offers.terms.give"), title: t("offers.terms.giveTitle"), text: t("offers.terms.giveText") }} />
      </CardContent>
    </Card>
  );
}
