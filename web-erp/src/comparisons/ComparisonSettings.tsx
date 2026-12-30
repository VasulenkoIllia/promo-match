import { type SubmitEvent, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  chosenCompetitors, MAX_COMPARISON_NAME_CHARS, MAX_COMPARISON_QUANTITIES, type QuantitiesIssue, toggledCompetitor, typedQuantities,
} from "@/core/comparison-query";
import { comparisonErrorOf, piecesText } from "@/core/comparison-text";
import { type ComparisonChange, type ComparisonTable, type Printing, PRINTINGS } from "@/core/comparisons-api";
import type { ErrorText } from "@/core/text";
import { useWords } from "@/core/words";
import { ErrorNote } from "@/app/ErrorNote";

interface EditFormProps {
  table: ComparisonTable;
  // Another change is being saved
  isBusy: boolean;
  // Throws the call's error: the form shows it
  onChange: (change: ComparisonChange) => Promise<void>;
  onClose: () => void;
}

// The comparison's name and quantities; the server gives the prices of the new quantities back with it
export function EditForm({ table, isBusy, onChange, onClose }: EditFormProps) {
  const { t } = useWords();
  const id = useId();
  const [name, setName] = useState(table.name);
  const [quantities, setQuantities] = useState(table.quantities.join(", "));
  const [issue, setIssue] = useState<{ isNameMissing: boolean; quantities: QuantitiesIssue | null }>({ isNameMissing: false, quantities: null });
  const [isPending, setIsPending] = useState(false);
  const [error, setError] = useState<ErrorText | null>(null);
  const nameField = useRef<HTMLInputElement>(null);
  const quantitiesField = useRef<HTMLInputElement>(null);

  const submit = async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isPending || isBusy) return;
    const typed = typedQuantities(quantities);
    const isNameMissing = !name.trim();
    if (isNameMissing || !Array.isArray(typed)) {
      setIssue({ isNameMissing, quantities: Array.isArray(typed) ? null : typed });
      (isNameMissing ? nameField : quantitiesField).current?.focus();
      return;
    }
    setIsPending(true);
    setError(null);
    try {
      await onChange({ name, quantities: typed });
      onClose();
    } catch (caught) {
      setError(comparisonErrorOf(caught));
      setIsPending(false);
    }
  };

  return (
    <Card>
      <CardHeader><CardTitle><h2>{t("comparisons.editTitle")}</h2></CardTitle></CardHeader>
      <CardContent>
        <form className="space-y-4" noValidate onSubmit={(event) => void submit(event)}>
          <FieldGroup>
            <Field data-invalid={issue.isNameMissing || undefined}>
              <FieldLabel htmlFor={`${id}-name`}>{t("comparisons.name")}</FieldLabel>
              <Input ref={nameField} id={`${id}-name`} autoFocus maxLength={MAX_COMPARISON_NAME_CHARS} value={name}
                aria-invalid={issue.isNameMissing || undefined} aria-describedby={`${id}-name-hint`}
                onChange={(event) => {
                  setName(event.target.value);
                  setIssue((now) => ({ ...now, isNameMissing: false }));
                }} />
              {issue.isNameMissing
                ? <FieldError id={`${id}-name-hint`}>{t("comparisons.nameMissing")}</FieldError>
                : <FieldDescription id={`${id}-name-hint`}>{t("comparisons.nameHint")}</FieldDescription>}
            </Field>
            <Field data-invalid={issue.quantities !== null || undefined}>
              <FieldLabel htmlFor={`${id}-quantities`}>{t("comparisons.quantities")}</FieldLabel>
              <Input ref={quantitiesField} id={`${id}-quantities`} inputMode="text" value={quantities}
                aria-invalid={issue.quantities !== null || undefined} aria-describedby={`${id}-quantities-hint`}
                onChange={(event) => {
                  setQuantities(event.target.value);
                  setIssue((now) => ({ ...now, quantities: null }));
                }} />
              {issue.quantities !== null
                ? <FieldError id={`${id}-quantities-hint`}>{t(`comparisons.quantitiesIssues.${issue.quantities}`, { max: MAX_COMPARISON_QUANTITIES })}</FieldError>
                : <FieldDescription id={`${id}-quantities-hint`}>{t("comparisons.quantitiesHint", { max: MAX_COMPARISON_QUANTITIES })}</FieldDescription>}
            </Field>
          </FieldGroup>
          {error ? <ErrorNote error={error} /> : null}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={isPending || isBusy} focusableWhenDisabled>{isPending ? t("comparisons.saving") : t("comparisons.save")}</Button>
            <Button type="button" variant="outline" disabled={isPending} onClick={onClose}>{t("comparisons.cancel")}</Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

interface PickersProps {
  table: ComparisonTable;
  quantity: number;
  onQuantity: (quantity: number) => void;
  // Some change is being saved: the next choice would be made from the old one
  isBusy: boolean;
  onCompetitors: (competitors: string[]) => void;
  onPrinting: (printing: Printing) => void;
}

// The quantity, the printing and the competitors of the whole comparison, as the catalogue's switch of scopes
// (app/ScopeSwitch.tsx). The quantity is only shown; the printing and the competitors chosen are kept with the comparison
export function ComparisonPickers({ table, quantity, onQuantity, isBusy, onCompetitors, onPrinting }: PickersProps) {
  const words = useWords();
  const { t } = words;
  const id = useId();
  const chosen = chosenCompetitors(table);
  return (
    <div className="flex flex-wrap gap-x-8 gap-y-4">
      <div className="space-y-1">
        <p id={`${id}-quantity`} className="text-sm font-medium">{t("comparisons.quantity")}</p>
        <div role="group" aria-labelledby={`${id}-quantity`} className="flex flex-wrap gap-1">
          {table.quantities.map((each) => (
            <Button key={each} type="button" variant={each === quantity ? "secondary" : "ghost"} aria-pressed={each === quantity}
              onClick={() => onQuantity(each)}>
              {piecesText(words, each)}
            </Button>
          ))}
        </div>
      </div>
      <div className="space-y-1">
        <p id={`${id}-printing`} className="text-sm font-medium">{t("comparisons.printing")}</p>
        <div role="group" aria-labelledby={`${id}-printing`} className="flex flex-wrap gap-1">
          {PRINTINGS.map((each) => (
            <Button key={each} type="button" variant={each === table.printing ? "secondary" : "ghost"} aria-pressed={each === table.printing}
              disabled={isBusy} focusableWhenDisabled
              onClick={() => {
                if (each !== table.printing) onPrinting(each);
              }}>
              {t(`comparisons.printings.${each}`)}
            </Button>
          ))}
        </div>
      </div>
      <div className="min-w-0 space-y-1">
        <p id={`${id}-competitors`} className="text-sm font-medium">{t("comparisons.competitors")}</p>
        <div role="group" aria-labelledby={`${id}-competitors`} className="flex flex-wrap gap-1">
          {table.sources.map(({ code, name }) => {
            const next = toggledCompetitor(table, code);
            return (
              <Button key={code} type="button" variant={chosen.includes(code) ? "secondary" : "ghost"} aria-pressed={chosen.includes(code)}
                disabled={next === null || isBusy} focusableWhenDisabled
                aria-describedby={next === null ? `${id}-last` : undefined}
                onClick={() => {
                  if (next) onCompetitors(next);
                }}>
                {name}
              </Button>
            );
          })}
        </div>
        {chosen.length === 1 ? <p id={`${id}-last`} className="text-sm text-muted-foreground">{t("comparisons.lastCompetitor")}</p> : null}
      </div>
    </div>
  );
}
