import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { announce } from "@/lib/announce";
import type { ErrorText } from "@/core/text";
import { type Message, useWords } from "@/core/words";
import { ErrorNote } from "@/app/ErrorNote";

// Long enough for the browser's PDF viewer to have read it
const PREVIEW_KEPT_MS = 60_000;

// Thrown before anything is sent: what the person has to see to first
export class NotSent extends Error {
  readonly text: ErrorText;

  constructor(message: Message) {
    super("not sent");
    this.text = { message, detail: null };
  }
}

interface DocumentActionsProps {
  isOff: boolean;
  // give: of the button that gives the document its number; title and text: of the question before it
  words: { give: string; title: string; text: string };
  // Both throw the call's error, or NotSent
  preview: () => Promise<Blob>;
  give: () => Promise<void>;
  errorOf: (error: unknown) => ErrorText;
  // The order may not be what is on screen
  onFailed: () => void;
}

type Work = "preview" | "give";

// The preview of a document of an order, and the button that gives it a number for good
export function DocumentActions({ isOff, words, preview, give, errorOf, onFailed }: DocumentActionsProps) {
  const { t } = useWords();
  const [working, setWorking] = useState<Work | null>(null);
  const [error, setError] = useState<ErrorText | null>(null);
  const [isAsking, setIsAsking] = useState(false);
  const isDisabled = isOff || working !== null;

  // false: it failed
  const work = async (kind: Work, send: () => Promise<void>): Promise<boolean> => {
    if (isDisabled) return false;
    setWorking(kind);
    setError(null);
    try {
      await send();
      return true;
    } catch (caught) {
      if (caught instanceof NotSent) setError(caught.text);
      else {
        setError(errorOf(caught));
        onFailed();
      }
      return false;
    } finally {
      setWorking(null);
    }
  };

  const show = async () => {
    // Opened by the press itself: after the wait for the PDF the browser would take it for a pop-up
    const tab = window.open("", "_blank");
    if (!tab) {
      setError({ message: (now) => now.t("documents.actions.blocked"), detail: null });
      return;
    }
    // A link in the PDF opens in this tab, and its page has no business with the one of the app
    tab.opener = null;
    const isShown = await work("preview", async () => {
      const url = URL.createObjectURL(await preview());
      tab.location.href = url;
      setTimeout(() => URL.revokeObjectURL(url), PREVIEW_KEPT_MS);
    });
    if (isShown) announce(t("documents.actions.previewReady"));
    else tab.close();
  };

  return (
    <>
      {error ? <ErrorNote error={error} /> : null}
      <div className="flex flex-wrap gap-3">
        <Button type="button" variant="outline" disabled={isDisabled} focusableWhenDisabled onClick={() => void show()}>
          {t(working === "preview" ? "documents.actions.previewing" : "documents.actions.preview")}
        </Button>
        <Button type="button" disabled={isDisabled} focusableWhenDisabled onClick={() => {
          setError(null);
          setIsAsking(true);
        }}>{words.give}</Button>
      </div>
      <Dialog open={isAsking} onOpenChange={(isNowOpen) => { if (working === null) setIsAsking(isNowOpen); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{words.title}</DialogTitle>
            <DialogDescription>{words.text}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogClose render={<Button variant="outline" disabled={working !== null} focusableWhenDisabled />}>{t("documents.actions.cancel")}</DialogClose>
            {/* What stopped it stands under the fields of the page */}
            <Button disabled={working !== null} focusableWhenDisabled onClick={() => void work("give", give).then(() => setIsAsking(false))}>
              {working === "give" ? t("documents.actions.giving") : words.give}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
