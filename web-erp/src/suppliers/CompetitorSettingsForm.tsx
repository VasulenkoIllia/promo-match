import { type SubmitEvent, useId, useRef, useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field, FieldContent, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { useFormat } from "@/lib/format";
import { STATUS_ICONS } from "@/lib/icons";
import {
  type CompetitorCard, type CompetitorInput, draftOf, isNameValid, MAX_NAME_CHARS, type PaidSwitch, type RunLimits, turnedOn,
} from "@/core/competitor-settings-api";
import { competitorSaveErrorText } from "@/core/suppliers-text";
import { type ErrorText, errorTextFor } from "@/core/text";
import { useWords } from "@/core/words";
import { saveCompetitorSettings } from "@/app/api";
import { ErrorNote } from "@/app/ErrorNote";

export type Hold = <T>(save: () => Promise<T>) => Promise<T>;

type SaveState = { kind: "idle" } | { kind: "asking" } | { kind: "saving" } | { kind: "saved" } | { kind: "error"; error: ErrorText };

const USD = "USD";

// What turning a switch on starts to spend, said before the save. The focus goes to «Скасувати»: a second Enter must not
// agree to a cost nobody read. A group and not the kit's alert role: the buttons read the sums out themselves
function PaidQuestion({ paid, limits, onConfirm, onCancel }: {
  paid: PaidSwitch[]; limits: RunLimits | null; onConfirm: () => void; onCancel: () => void;
}) {
  const { t } = useWords();
  const format = useFormat();
  const id = useId();
  const Warn = STATUS_ICONS.warning;
  const limitOf = { import: limits?.translateUsd ?? null, embed: limits?.embedUsd ?? null };
  return (
    <Alert variant="warning" role="group" aria-labelledby={id}>
      <Warn aria-hidden />
      <AlertDescription className="space-y-2">
        <div id={id} className="space-y-2">
          {paid.map((each) => {
            const limit = limitOf[each];
            return (
              <p key={each}>
                {limit === null ? t(`suppliers.competitors.paid.${each}Off`)
                  : t(`suppliers.competitors.paid.${each}`, { usd: format.price(String(limit), USD) })}
              </p>
            );
          })}
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="sm" aria-describedby={id} onClick={onConfirm}>{t("suppliers.competitors.paid.confirm")}</Button>
          <Button type="button" size="sm" variant="outline" autoFocus aria-describedby={id} onClick={onCancel}>
            {t("suppliers.competitors.paid.cancel")}
          </Button>
        </div>
      </AlertDescription>
    </Alert>
  );
}

interface CompetitorSettingsFormProps {
  card: CompetitorCard;
  // The heading with the competitor's name: the fields of the panel's two forms are read with it
  headingId: string;
  limits: RunLimits | null;
  // The panel's own, around the call: it stays open while a save goes
  hold: Hold;
  // Settles with the reading that follows the save
  onSaved: (saved: CompetitorCard) => Promise<void>;
  // The save failed: what the server holds now is to be read
  onFailed: () => Promise<void>;
}

// The admin's form of one competitor (decision 2026-12-29): what it is called, its nightly import and its nightly vectors.
// It keeps only what was changed, over what the server last said, so a card read again shows another admin's change and a
// save asks about every paid switch it would turn on. The fields stay open while a save goes, as on the supplier's card.
export function CompetitorSettingsForm({ card, headingId, limits, hold, onSaved, onFailed }: CompetitorSettingsFormProps) {
  const { t } = useWords();
  const id = useId();
  // The server's last word: the card as read, or the answer of a save till the card is read again
  const [known, setKnown] = useState(card);
  const [readCard, setReadCard] = useState(card);
  if (card !== readCard) {
    setReadCard(card);
    setKnown(card);
  }
  const [edits, setEdits] = useState<Partial<CompetitorInput>>({});
  const [save, setSave] = useState<SaveState>({ kind: "idle" });
  const [isInvalid, setIsInvalid] = useState(false);
  const isEditedWhileSaving = useRef(false);
  const saveButton = useRef<HTMLButtonElement>(null);
  const draft = draftOf(known, edits);
  const paid = turnedOn(known, draft);
  const isSaving = save.kind === "saving";
  const isAsking = save.kind === "asking" && paid.length > 0;

  const change = (patch: Partial<CompetitorInput>) => {
    setEdits((current) => ({ ...current, ...patch }));
    if (isSaving) isEditedWhileSaving.current = true;
    else setSave({ kind: "idle" });
  };

  const send = async () => {
    setSave({ kind: "saving" });
    isEditedWhileSaving.current = false;
    try {
      const saved = await hold(() => saveCompetitorSettings(card.code, draft, known));
      setKnown(saved);
      setEdits((current) => (current === edits ? {} : current));
      setSave({ kind: isEditedWhileSaving.current ? "idle" : "saved" });
      await onSaved(saved);
    } catch (error) {
      setSave({ kind: "error", error: errorTextFor(error, competitorSaveErrorText) });
      // Changed meanwhile (409): the form then stands over the new values, and the admin decides again. After any other
      // failure the save may still have been made, its answer lost: the table must not say a paid switch is off
      await onFailed();
    }
  };

  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isSaving || isAsking) return;
    setIsInvalid(!isNameValid(draft.name));
    if (!isNameValid(draft.name)) return;
    if (paid.length) setSave({ kind: "asking" });
    else void send();
  };

  const nameOf = (field: string) => ({ id: `${id}-${field}`, "aria-labelledby": `${id}-${field}-label ${headingId}` });
  return (
    <form className="space-y-4" noValidate onSubmit={submit}>
      <FieldGroup>
        <Field data-invalid={isInvalid || undefined}>
          <FieldLabel id={`${id}-name-label`} htmlFor={`${id}-name`}>{t("suppliers.competitors.name")}</FieldLabel>
          <Input
            {...nameOf("name")}
            type="text"
            maxLength={MAX_NAME_CHARS}
            value={draft.name}
            aria-invalid={isInvalid || undefined}
            aria-describedby={isInvalid ? `${id}-name-error` : undefined}
            onChange={(event) => {
              setIsInvalid(false);
              change({ name: event.target.value });
            }}
          />
          {isInvalid ? <FieldError id={`${id}-name-error`}>{t("suppliers.competitors.nameInvalid")}</FieldError> : null}
        </Field>
        <Field orientation="horizontal">
          <Switch
            {...nameOf("import")}
            checked={draft.isImportOn}
            disabled={!known.hasSource}
            onCheckedChange={(isImportOn) => change({ isImportOn })}
            aria-describedby={`${id}-import-hint`}
          />
          <FieldContent>
            <FieldLabel id={`${id}-import-label`} htmlFor={`${id}-import`}>{t("suppliers.competitors.import")}</FieldLabel>
            <FieldDescription id={`${id}-import-hint`}>
              {t(known.hasSource ? "suppliers.competitors.importHint" : "suppliers.competitors.importNoSource")}
            </FieldDescription>
          </FieldContent>
        </Field>
        <Field orientation="horizontal">
          <Switch
            {...nameOf("embed")}
            checked={draft.isNightlyEmbedOn}
            onCheckedChange={(isNightlyEmbedOn) => change({ isNightlyEmbedOn })}
            aria-describedby={`${id}-embed-hint`}
          />
          <FieldContent>
            <FieldLabel id={`${id}-embed-label`} htmlFor={`${id}-embed`}>{t("suppliers.competitors.embed")}</FieldLabel>
            <FieldDescription id={`${id}-embed-hint`}>{t("suppliers.competitors.embedHint")}</FieldDescription>
          </FieldContent>
        </Field>
      </FieldGroup>
      {save.kind === "error" ? <ErrorNote error={save.error} /> : null}
      {isAsking ? (
        <PaidQuestion
          paid={paid}
          limits={limits}
          onConfirm={() => {
            saveButton.current?.focus();
            void send();
          }}
          onCancel={() => {
            saveButton.current?.focus();
            setSave({ kind: "idle" });
          }}
        />
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <Button ref={saveButton} type="submit" variant="outline" disabled={isSaving || isAsking} focusableWhenDisabled
          aria-label={t("suppliers.competitors.saveOf", { name: known.name })}>
          {t("supplier.save")}
        </Button>
        <span role="status" className="text-sm text-muted-foreground">{save.kind === "saved" ? t("supplier.saved") : ""}</span>
      </div>
    </form>
  );
}
