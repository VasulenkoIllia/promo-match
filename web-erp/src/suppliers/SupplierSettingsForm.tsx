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
  draftOf, hasDiscount, IMPORT_HOURS, invalidSettingsFields, MAX_NOTES_CHARS, type SettingsDraft, settingsInputOf,
  toggledDay,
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
}

// The admin's form on the supplier's card (decisions 2026-11-29, 2026-12-07): the pause, the days and the hour of the
// import, our discount and the supplier's nuances. A refused field is said beside it and nothing is sent; the server
// checks the same bounds. The fields stay open while a save goes (the kit's switch and checkboxes are no form controls
// a fieldset could close): a change made meanwhile is kept, and the saved values come into the form only when nothing
// changed since.
export function SupplierSettingsForm({ code, settings, discountNote, onSaved }: SupplierSettingsFormProps) {
  const words = useWords();
  const { t } = words;
  const id = useId();
  const [draft, setDraft] = useState<SettingsDraft>(() => draftOf(settings));
  const [save, setSave] = useState<SaveState>({ kind: "idle" });
  const [isChecked, setIsChecked] = useState(false);
  // A change made while a save goes: "saved" (supplier.saved) is then not said of the form as it stands
  const isEditedWhileSaving = useRef(false);
  const isSaving = save.kind === "saving";
  const isDiscounted = hasDiscount(settings);
  const invalid = isChecked ? invalidSettingsFields(draft, isDiscounted) : [];

  const change = (patch: Partial<SettingsDraft>) => {
    setDraft((current) => ({ ...current, ...patch }));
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
    const sent = draft;
    try {
      const saved = await saveSupplierSettings(code, settingsInputOf(sent, isDiscounted));
      setDraft((current) => (current === sent ? draftOf(saved) : current));
      setIsChecked(false);
      setSave(isEditedWhileSaving.current ? { kind: "idle" } : { kind: "saved" });
      onSaved();
    } catch (error) {
      setSave({ kind: "error", error: errorTextFor(error, settingsSaveErrorText) });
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
        <FieldSet data-invalid={isDaysInvalid || undefined} aria-describedby={`${id}-days-hint`}>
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
          {isDaysInvalid
            ? <FieldError id={`${id}-days-hint`}>{t("supplier.weekdaysMissing")}</FieldError>
            : <FieldDescription id={`${id}-days-hint`}>{t("supplier.weekdaysHint")}</FieldDescription>}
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
