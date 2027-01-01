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

interface Asked {
  // Of the button that gives the document its number; title and text: of the question before it
  give: string;
  title: string;
  text: string;
}

interface DocumentActionsProps {
  isOff: boolean;
  words: Asked;
  // For a screen reader, where the page has these buttons more than once; each starts with what its button says
  labels?: { preview: string; give: string };
  // Throws NotSent for what is wrong with the fields: it stops a press of either button, and its words stand here until the
  // fields are right. Asked on every render, so it sets nothing
  check?: () => void;
  // A press it has stopped: a field nobody has filled in yet may say so from now on
  onStopped?: () => void;
  // Both throw the call's error, or NotSent
  preview: () => Promise<Blob>;
  give: () => Promise<void>;
  errorOf: (error: unknown) => ErrorText;
  // The order may not be what is on screen
  onFailed: (error: ErrorText) => void;
}

type Work = "preview" | "give";

function wrongOf(check?: () => void): ErrorText | null {
  try {
    check?.();
    return null;
  } catch (caught) {
    if (caught instanceof NotSent) return caught.text;
    throw caught;
  }
}

// The preview of a document of an order, and the button that gives it a number for good
export function DocumentActions({ isOff, words, labels, check, onStopped, preview, give, errorOf, onFailed }: DocumentActionsProps) {
  const { t } = useWords();
  const [working, setWorking] = useState<Work | null>(null);
  const [error, setError] = useState<ErrorText | null>(null);
  // What was wrong with the fields only after the question: a save on its way then has failed
  const [notSent, setNotSent] = useState<ErrorText | null>(null);
  const [isAsking, setIsAsking] = useState(false);
  // What was confirmed stays in the question while it closes: the words may be of the next document by then
  const [confirmed, setConfirmed] = useState<Asked | null>(null);
  const wrong = wrongOf(check);
  // A press was stopped by it, and it is not put right yet
  const [isStopped, setIsStopped] = useState(false);
  const isWrong = wrong !== null;
  const [wasWrong, setWasWrong] = useState(isWrong);
  if (wasWrong !== isWrong) {
    setWasWrong(isWrong);
    // Put right: the words about it go, whichever press brought them. What the server said stays until the next press
    if (!isWrong) {
      setIsStopped(false);
      setNotSent(null);
    }
  }
  const shown = isStopped ? wrong : notSent ?? error;
  const isDisabled = isOff || working !== null;
  const question = confirmed ?? words;

  const clear = () => {
    setError(null);
    setNotSent(null);
  };

  const isRight = (): boolean => {
    clear();
    if (!wrong) return true;
    setIsStopped(true);
    onStopped?.();
    return false;
  };

  // false: it failed
  const work = async (kind: Work, send: () => Promise<void>): Promise<boolean> => {
    if (isDisabled) return false;
    setWorking(kind);
    clear();
    try {
      await send();
      return true;
    } catch (caught) {
      if (caught instanceof NotSent) setNotSent(caught.text);
      else {
        const failed = errorOf(caught);
        setError(failed);
        onFailed(failed);
      }
      return false;
    } finally {
      setWorking(null);
    }
  };

  const ask = () => {
    if (!isRight()) return;
    setConfirmed(null);
    setIsAsking(true);
  };

  const confirm = async () => {
    setConfirmed(words);
    await work("give", give);
    setIsAsking(false);
  };

  const show = async () => {
    if (!isRight()) return;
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
      {shown ? <ErrorNote error={shown} /> : null}
      <div className="flex flex-wrap gap-3">
        <Button type="button" variant="outline" disabled={isDisabled} focusableWhenDisabled aria-label={working === "preview" ? undefined : labels?.preview}
          onClick={() => void show()}>
          {t(working === "preview" ? "documents.actions.previewing" : "documents.actions.preview")}
        </Button>
        <Button type="button" disabled={isDisabled} focusableWhenDisabled aria-label={labels?.give} onClick={ask}>{words.give}</Button>
      </div>
      <Dialog open={isAsking} onOpenChange={(isNowOpen) => { if (working === null) setIsAsking(isNowOpen); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{question.title}</DialogTitle>
            <DialogDescription>{question.text}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogClose render={<Button variant="outline" disabled={working !== null} focusableWhenDisabled />}>{t("documents.actions.cancel")}</DialogClose>
            {/* What stopped it stands under the fields of the page */}
            <Button disabled={working !== null} focusableWhenDisabled onClick={() => void confirm()}>
              {working === "give" ? t("documents.actions.giving") : question.give}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
