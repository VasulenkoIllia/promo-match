import { type SubmitEvent, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { type OnlineDiscount, parsePercent } from "@/core/online-discounts-api";
import { onlineDiscountSaveErrorText } from "@/core/suppliers-text";
import { type ErrorText, errorTextFor } from "@/core/text";
import { momentText, useWords } from "@/core/words";
import { saveOnlineDiscount } from "@/app/api";
import { ErrorNote } from "@/app/ErrorNote";

type SaveState = { kind: "idle" } | { kind: "saving" } | { kind: "saved" } | { kind: "error"; error: ErrorText };

function useSavedNote(): (discount: OnlineDiscount) => string {
  const words = useWords();
  return ({ updatedAt, updatedBy }) => (updatedAt && updatedBy
    ? words.t("supplier.updatedAt", { at: momentText(words, updatedAt), login: updatedBy }) : words.t("supplier.neverSaved"));
}

// The discount a competitor gives on an order placed on its site (decision 2026-12-28), behind the second price beside its
// own, on the competitor's card (Competitors.tsx). The admin's percent, saved on its own. The field shows the server's percent until it is typed in,
// and stays open while a save goes: a change made meanwhile is kept, and "saved" is then not said of it. A percent
// refused is said beside it and not sent.
export function OnlineDiscountForm({ discount, onSaved }: { discount: OnlineDiscount; onSaved: () => Promise<void> }) {
  const { t } = useTranslation();
  const id = useId();
  const savedNote = useSavedNote();
  // null: not typed in since the last save
  const [draft, setDraft] = useState<string | null>(null);
  const value = draft ?? String(discount.percent);
  const isEditedWhileSaving = useRef(false);
  const [isInvalid, setIsInvalid] = useState(false);
  const [save, setSave] = useState<SaveState>({ kind: "idle" });
  const isSaving = save.kind === "saving";

  const submit = async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isSaving) return;
    const percent = parsePercent(value);
    setIsInvalid(percent === null);
    if (percent === null) return;
    setSave({ kind: "saving" });
    isEditedWhileSaving.current = false;
    try {
      await saveOnlineDiscount(discount.code, percent);
      setSave({ kind: isEditedWhileSaving.current ? "idle" : "saved" });
      // What was sent stays in the field until the server's percent is read
      await onSaved();
      setDraft((current) => (current === draft ? null : current));
    } catch (error) {
      setSave({ kind: "error", error: errorTextFor(error, onlineDiscountSaveErrorText) });
    }
  };

  return (
    <form className="space-y-2" noValidate onSubmit={(event) => void submit(event)}>
      <Field data-invalid={isInvalid || undefined}>
        <FieldLabel htmlFor={`${id}-percent`}>{t("suppliers.online.field", { name: discount.name })}</FieldLabel>
        <div className="flex flex-wrap items-center gap-2">
          <Input
            id={`${id}-percent`}
            type="text"
            inputMode="numeric"
            className="max-w-24"
            value={value}
            aria-invalid={isInvalid || undefined}
            aria-describedby={`${id}-hint`}
            onChange={(event) => {
              setDraft(event.target.value);
              setIsInvalid(false);
              if (isSaving) isEditedWhileSaving.current = true;
              else setSave({ kind: "idle" });
            }}
          />
          <Button type="submit" variant="outline" disabled={isSaving} focusableWhenDisabled
            aria-label={t("suppliers.online.saveOf", { name: discount.name })}>
            {t("supplier.save")}
          </Button>
          <span role="status" className="text-sm text-muted-foreground">{save.kind === "saved" ? t("supplier.saved") : ""}</span>
        </div>
        {isInvalid
          ? <FieldError id={`${id}-hint`}>{t("supplier.discountInvalid")}</FieldError>
          : <FieldDescription id={`${id}-hint`}>{savedNote(discount)}</FieldDescription>}
      </Field>
      {save.kind === "error" ? <ErrorNote error={save.error} /> : null}
    </form>
  );
}

export function OnlineDiscountView({ discount }: { discount: OnlineDiscount }) {
  const { t } = useTranslation();
  const savedNote = useSavedNote();
  return (
    <div className="text-sm">
      <p className="font-medium">{t("suppliers.online.title")}</p>
      <p>{discount.percent ? t("suppliers.online.view", { percent: discount.percent }) : t("suppliers.online.off")}</p>
      <p className="text-muted-foreground">{savedNote(discount)}</p>
    </div>
  );
}
