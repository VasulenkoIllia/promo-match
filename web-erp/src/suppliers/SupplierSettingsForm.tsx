import { type SubmitEvent, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Field, FieldContent, FieldDescription, FieldError, FieldGroup, FieldLabel, FieldLegend, FieldSet,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { FormSelect } from "@/components/erp/form-select";
import {
  draftOf, hasDiscount, IMPORT_HOURS, invalidSettingsFields, MAX_NOTES_CHARS, openEdits, settingsChangeOf,
  type SettingsDraft, type SettingsEdits, toggledDay,
} from "@/core/supplier-settings";
import type { SupplierSettings } from "@/core/suppliers-api";
import { capitalized, importTimeText, settingsSaveErrorText, weekdayName } from "@/core/suppliers-text";
import { type ErrorText, errorTextFor } from "@/core/text";
import { useWords } from "@/core/words";
import { saveSupplierSettings } from "@/app/api";
import { ErrorNote } from "@/app/ErrorNote";

type SaveState = { kind: "idle" } | { kind: "saving" } | { kind: "saved" } | { kind: "error"; error: ErrorText };

const DAYS = [1, 2, 3, 4, 5, 6, 7];
const HOUR_ITEMS = IMPORT_HOURS.map((hour) => ({ value: hour, label: importTimeText(hour) }));

interface SupplierSettingsFormProps {
  code: string;
  settings: SupplierSettings;
  // What the last import priced with, said under the discount
  discountNote: string | null;
  // The card reads itself again: its state lines, the time and login of the save
  onSaved: () => void;
  // The save failed: what the server holds now is to be read, for it may have been made and its answer lost
  onFailed: () => void;
}

// The admin's form on the supplier's card (decisions 2026-11-29, 2026-12-07): the pause, the days and the hour of the
// import, our discount and the supplier's nuances. It keeps only what was changed, over what the server last said, so a
// card read again shows another admin's change, and a save sends the changes alone. A refused field is said beside it and
// nothing is sent; the server checks the same bounds. The fields stay open while a save goes (the kit's switch and
// checkboxes are no form controls a fieldset could close): a change made meanwhile is kept.
export function SupplierSettingsForm({ code, settings, discountNote, onSaved, onFailed }: SupplierSettingsFormProps) {
  const words = useWords();
  const { t } = words;
  const id = useId();
  // The server's last word: the card as read, or the answer of a save till the card is read again
  const [known, setKnown] = useState(settings);
  const [readSettings, setReadSettings] = useState(settings);
  const [edits, setEdits] = useState<SettingsEdits>({});
  const [save, setSave] = useState<SaveState>({ kind: "idle" });
  const [isChecked, setIsChecked] = useState(false);
  // A change made while a save goes: "saved" (supplier.saved) is then not said of the form as it stands
  const isEditedWhileSaving = useRef(false);
  const isSaving = save.kind === "saving";
  // While a save goes, the card may still be the one of before it: a field put back then is an edit of what is being
  // saved, and only the answer tells which edits are left
  const editsOver = (card: SupplierSettings, next: SettingsEdits) => (isSaving ? next : openEdits(card, next));
  if (settings !== readSettings) {
    setReadSettings(settings);
    setKnown(settings);
    setEdits(editsOver(settings, edits));
  }
  const draft: SettingsDraft = { ...draftOf(known), ...edits };
  const isDiscounted = hasDiscount(known);
  const invalid = isChecked ? invalidSettingsFields(draft, isDiscounted) : [];

  const change = (patch: SettingsEdits) => {
    setEdits((current) => editsOver(known, { ...current, ...patch }));
    if (isSaving) isEditedWhileSaving.current = true;
    else setSave({ kind: "idle" });
  };

  const submit = async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isSaving) return;
    setIsChecked(true);
    if (invalidSettingsFields(draft, isDiscounted).length) return;
    setSave({ kind: "saving" });
    isEditedWhileSaving.current = false;
    const sent = edits;
    try {
      const saved = await saveSupplierSettings(code, settingsChangeOf(known, sent));
      setKnown(saved);
      setEdits((current) => (current === sent ? {} : openEdits(saved, current)));
      setIsChecked(false);
      setSave(isEditedWhileSaving.current ? { kind: "idle" } : { kind: "saved" });
      onSaved();
    } catch (error) {
      setSave({ kind: "error", error: errorTextFor(error, settingsSaveErrorText) });
      onFailed();
    }
  };

  const isDaysInvalid = invalid.includes("weekdays");
  const isDiscountInvalid = invalid.includes("discount");
  return (
    <form className="max-w-3xl space-y-6" noValidate onSubmit={(event) => void submit(event)}>
      <FieldGroup>
        <Field orientation="horizontal">
          <Switch
            id={`${id}-pause`}
            checked={draft.isPaused}
            onCheckedChange={(checked) => change({ isPaused: checked })}
            aria-describedby={`${id}-pause-hint`}
          />
          <FieldContent>
            <FieldLabel htmlFor={`${id}-pause`}>{t("supplier.paused")}</FieldLabel>
            <FieldDescription id={`${id}-pause-hint`}>{t("supplier.pausedHint")}</FieldDescription>
          </FieldContent>
        </Field>
        <FieldSet data-invalid={isDaysInvalid || undefined} aria-describedby={isDaysInvalid ? `${id}-days-error` : undefined}>
          <FieldLegend variant="label">{t("supplier.weekdays")}</FieldLegend>
          <div className="flex flex-wrap gap-x-5 gap-y-2">
            {DAYS.map((day) => (
              <Field key={day} orientation="horizontal" className="w-auto">
                <Checkbox
                  id={`${id}-day-${day}`}
                  checked={draft.weekdays.includes(day)}
                  aria-invalid={isDaysInvalid || undefined}
                  onCheckedChange={(checked) => change({ weekdays: toggledDay(draft.weekdays, day, checked) })}
                />
                <FieldLabel htmlFor={`${id}-day-${day}`} className="font-normal">
                  {capitalized(weekdayName(words, day, "long"))}
                </FieldLabel>
              </Field>
            ))}
          </div>
          {isDaysInvalid ? <FieldError id={`${id}-days-error`}>{t("supplier.weekdaysMissing")}</FieldError> : null}
        </FieldSet>
        <Field>
          <FieldLabel htmlFor={`${id}-hour`}>{t("supplier.importHour")}</FieldLabel>
          <div className="max-w-32">
            <FormSelect<number>
              id={`${id}-hour`}
              aria-describedby={`${id}-hour-hint`}
              items={HOUR_ITEMS}
              value={draft.importHour}
              onValueChange={(importHour) => {
                // The list says a pick of the hour it has as well: no change, and "saved" stays
                if (importHour !== draft.importHour) change({ importHour });
              }}
            />
          </div>
          <FieldDescription id={`${id}-hour-hint`}>{t("supplier.importHourHint")}</FieldDescription>
        </Field>
        {isDiscounted ? (
          <Field data-invalid={isDiscountInvalid || undefined}>
            <FieldLabel htmlFor={`${id}-discount`}>{t("supplier.discount")}</FieldLabel>
            <Input
              id={`${id}-discount`}
              type="text"
              inputMode="numeric"
              className="max-w-32"
              value={draft.discount}
              aria-invalid={isDiscountInvalid || undefined}
              aria-describedby={`${id}-discount-hint${discountNote ? ` ${id}-discount-note` : ""}`}
              onChange={(event) => change({ discount: event.target.value })}
            />
            {isDiscountInvalid
              ? <FieldError id={`${id}-discount-hint`}>{t("supplier.discountInvalid")}</FieldError>
              : <FieldDescription id={`${id}-discount-hint`}>{t("supplier.discountHint")}</FieldDescription>}
            {discountNote ? <FieldDescription id={`${id}-discount-note`}>{discountNote}</FieldDescription> : null}
          </Field>
        ) : null}
        <Field>
          <FieldLabel htmlFor={`${id}-notes`}>{t("supplier.notes")}</FieldLabel>
          <Textarea
            id={`${id}-notes`}
            rows={5}
            maxLength={MAX_NOTES_CHARS}
            value={draft.notes}
            aria-describedby={`${id}-notes-hint`}
            onChange={(event) => change({ notes: event.target.value })}
          />
          <FieldDescription id={`${id}-notes-hint`}>{t("supplier.notesHint", { max: MAX_NOTES_CHARS })}</FieldDescription>
        </Field>
      </FieldGroup>
      {save.kind === "error" ? <ErrorNote error={save.error} /> : null}
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" disabled={isSaving} focusableWhenDisabled>{t("supplier.save")}</Button>
        <span role="status" className="text-sm text-muted-foreground">{save.kind === "saved" ? t("supplier.saved") : ""}</span>
      </div>
    </form>
  );
}
