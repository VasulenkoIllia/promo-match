import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { announce } from "@/lib/announce";
import { MAX_PRODUCTION_TIME_CHARS, type OfferDraft, type OfferTerms } from "@/core/offers-api";
import { offerErrorOf } from "@/core/offers-text";
import type { ErrorText } from "@/core/text";
import { useWords } from "@/core/words";
import { giveOffer, previewOffer } from "@/app/api";
import { ErrorNote } from "@/app/ErrorNote";
import { TextField } from "@/app/TextField";

// Long enough for the browser's PDF viewer to have read it
const PREVIEW_KEPT_MS = 60_000;

interface OfferTermsCardProps {
  draft: OfferDraft;
  // Once the fields of the page are saved, the version of the order they gave; null: one of them was not taken
  saved: () => Promise<string | null>;
  onGiven: () => void;
  // The order may not be what is on screen
  onFailed: () => void;
}

type Work = "preview" | "give";

// What the offer says of itself, its preview, and the button that gives it a number for good
export function OfferTermsCard({ draft, saved, onGiven, onFailed }: OfferTermsCardProps) {
  const { t } = useWords();
  const id = useId();
  const { orderId, manager, missing, hasSum, issuedOn } = draft;
  const [validUntil, setValidUntil] = useState(draft.validUntil);
  const [productionTime, setProductionTime] = useState(draft.productionTime ?? "");
  const [working, setWorking] = useState<Work | null>(null);
  const [error, setError] = useState<ErrorText | null>(null);
  const [isAsking, setIsAsking] = useState(false);
  const isOff = working !== null || missing.length > 0;

  // false: it failed, or a field of the page is not saved: the offer would go out without what stands in it
  const work = async (kind: Work, send: (terms: OfferTerms) => Promise<void>): Promise<boolean> => {
    if (isOff) return false;
    if (!validUntil) {
      setError({ message: (words) => words.t("offers.invalid.validUntil"), detail: null });
      return false;
    }
    setWorking(kind);
    setError(null);
    try {
      const version = await saved();
      if (version === null) {
        setError({ message: (words) => words.t("offers.terms.unsaved"), detail: null });
        return false;
      }
      await send({ validUntil, productionTime: productionTime.trim() || null, version });
      return true;
    } catch (caught) {
      setError(offerErrorOf(caught));
      onFailed();
      return false;
    } finally {
      setWorking(null);
    }
  };

  const preview = async () => {
    // Opened by the press itself: after the wait for the PDF the browser would take it for a pop-up
    const tab = window.open("", "_blank");
    if (!tab) {
      setError({ message: (words) => words.t("offers.terms.blocked"), detail: null });
      return;
    }
    // A link in the PDF opens in this tab, and its page has no business with the one of the app
    tab.opener = null;
    const isShown = await work("preview", async (terms) => {
      const url = URL.createObjectURL(await previewOffer(orderId, terms));
      tab.location.href = url;
      setTimeout(() => URL.revokeObjectURL(url), PREVIEW_KEPT_MS);
    });
    if (isShown) announce(t("offers.terms.previewReady"));
    else tab.close();
  };

  const give = async () => {
    await work("give", async (terms) => {
      const { offer } = await giveOffer(orderId, terms);
      announce(t("offers.terms.given", { number: offer.number }));
      onGiven();
    });
    // What stopped it stands under the buttons of the page
    setIsAsking(false);
  };

  return (
    <Card>
      <CardHeader><CardTitle><h2>{t("offers.terms.title")}</h2></CardTitle></CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-wrap gap-4">
          <TextField id={`${id}-until`} className="w-44" type="date" min={issuedOn} label={t("offers.terms.validUntil")} value={validUntil} onChange={setValidUntil} />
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
        {error ? <ErrorNote error={error} /> : null}
        <div className="flex flex-wrap gap-3">
          <Button type="button" variant="outline" disabled={isOff} focusableWhenDisabled onClick={() => void preview()}>
            {t(working === "preview" ? "offers.terms.previewing" : "offers.terms.preview")}
          </Button>
          <Button type="button" disabled={isOff} focusableWhenDisabled onClick={() => {
            setError(null);
            setIsAsking(true);
          }}>{t("offers.terms.give")}</Button>
        </div>
        <Dialog open={isAsking} onOpenChange={(isNowOpen) => { if (working === null) setIsAsking(isNowOpen); }}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>{t("offers.terms.giveTitle")}</DialogTitle>
              <DialogDescription>{t("offers.terms.giveText")}</DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <DialogClose render={<Button variant="outline" disabled={working !== null} focusableWhenDisabled />}>{t("offers.terms.cancel")}</DialogClose>
              <Button disabled={working !== null} focusableWhenDisabled onClick={() => void give()}>
                {t(working === "give" ? "offers.terms.giving" : "offers.terms.give")}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </CardContent>
    </Card>
  );
}
