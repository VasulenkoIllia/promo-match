import { type Ref, type SyntheticEvent, useEffect, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldDescription, FieldError, FieldLabel, FieldLegend, FieldSet } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { choiceIssues, initialChoice, type PriceChoice, requestOf, withPrint, withStep } from "@/core/price-choice";
import type { PriceForm, PriceRequest } from "@/core/prices-api";
import { quantityIssueText, quantityText } from "@/core/prices-text";
import { useWords } from "@/core/words";

interface TickProps {
  id: string;
  label: string;
  // The site's own word, shown as it is
  lang?: string;
  isTicked: boolean;
  isPartial?: boolean;
  box?: Ref<HTMLElement>;
  onTick: (isTicked: boolean) => void;
}

function Tick({ id, label, lang, isTicked, isPartial = false, box, onTick }: TickProps) {
  return (
    <Field orientation="horizontal" className="w-auto pointer-coarse:min-h-touch">
      <Checkbox ref={box} id={id} checked={isTicked} indeterminate={isPartial} onCheckedChange={onTick} />
      <FieldLabel htmlFor={id} lang={lang} className="font-normal">{label}</FieldLabel>
    </Field>
  );
}

const TICKS = "flex flex-wrap gap-x-5 gap-y-1";

// What to collect: the site's quantities by ticks or a user's own, and the kinds of printing where they can be picked, all
// of them to begin with (owner's decision 2026-12-23). A collection cannot be called back, so nothing starts before «Почати збір».
export function PriceOrderForm({ form, isSending, onStart, onClose }: {
  form: PriceForm;
  isSending: boolean;
  onStart: (request: PriceRequest) => void;
  onClose: () => void;
}) {
  const words = useWords();
  const { t, format } = words;
  const id = useId();
  const [choice, setChoice] = useState<PriceChoice>(() => initialChoice(form));
  // Said from the first press on: an empty form is not a mistake yet
  const [isChecked, setIsChecked] = useState(false);
  const issues = choiceIssues(choice, form);
  const firstBox = useRef<HTMLElement>(null);
  const firstPrint = useRef<HTMLElement>(null);
  const ownField = useRef<HTMLInputElement>(null);
  // The button that opened the form is gone with the focus on it
  useEffect(() => firstBox.current?.focus(), []);
  const quantityIssue = isChecked && issues.quantities ? quantityIssueText(words, issues.quantities, form) : null;

  function submit(event: SyntheticEvent) {
    event.preventDefault();
    if (isSending) return;
    setIsChecked(true);
    // To the field with the mistake, which may be off the screen of a phone
    if (issues.quantities !== null) ownField.current?.focus();
    else if (issues.hasNoPrints) firstPrint.current?.focus();
    else onStart(requestOf(choice));
  }

  return (
    <form className="space-y-4 rounded-md border bg-muted/50 p-3 text-sm" onSubmit={submit} noValidate>
      <FieldSet className="gap-2">
        <FieldLegend variant="label" className="mb-1">{t("catalog.prices.form.quantities")}</FieldLegend>
        <div className={TICKS}>
          <Tick
            box={firstBox}
            id={`${id}-every`}
            label={t("catalog.prices.form.allQuantities")}
            isTicked={choice.isEvery}
            isPartial={!choice.isEvery && choice.steps.length > 0}
            onTick={(isEvery) => setChoice({ ...choice, isEvery, steps: [] })}
          />
          {form.quantitySteps.map((step) => (
            <Tick
              key={step}
              id={`${id}-step-${step}`}
              label={quantityText(words, step)}
              isTicked={choice.isEvery || choice.steps.includes(step)}
              onTick={(isTicked) => setChoice(withStep(choice, form, step, isTicked))}
            />
          ))}
        </div>
        <Field data-invalid={quantityIssue !== null} className="max-w-sm">
          <FieldLabel htmlFor={`${id}-own`}>{t("catalog.prices.form.own")}</FieldLabel>
          <Input
            ref={ownField}
            id={`${id}-own`}
            inputMode="text"
            autoComplete="off"
            value={choice.own}
            aria-invalid={quantityIssue !== null}
            aria-describedby={`${id}-own-hint ${id}-own-error`}
            onChange={(event) => setChoice({ ...choice, own: event.target.value })}
          />
          <FieldDescription id={`${id}-own-hint`}>
            {form.minQuantity === null ? t("catalog.prices.form.ownHint")
              : t("catalog.prices.form.ownHintMin", { min: format.number(form.minQuantity) })}
          </FieldDescription>
          <FieldError id={`${id}-own-error`}>{quantityIssue}</FieldError>
        </Field>
      </FieldSet>
      {form.printOptions.length ? (
        <FieldSet className="gap-2" aria-describedby={`${id}-prints-error`}>
          <FieldLegend variant="label" className="mb-1">{t("catalog.prices.form.prints")}</FieldLegend>
          <div className={TICKS}>
            {form.printOptions.map((name, index) => (
              <Tick
                key={name}
                box={index === 0 ? firstPrint : undefined}
                id={`${id}-print-${index}`}
                label={name}
                lang="de"
                isTicked={choice.prints.includes(name)}
                onTick={(isTicked) => setChoice(withPrint(choice, form, name, isTicked))}
              />
            ))}
          </div>
          <FieldError id={`${id}-prints-error`}>
            {isChecked && issues.hasNoPrints ? t("catalog.prices.form.issues.noPrints") : null}
          </FieldError>
        </FieldSet>
      ) : null}
      <p className="text-muted-foreground">{t(`catalog.prices.form.time.${form.pace}`)} {t("catalog.prices.form.noCancel")}</p>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="sm" className="relative touch-target" disabled={isSending} focusableWhenDisabled>{t("catalog.prices.form.start")}</Button>
        <Button type="button" variant="outline" size="sm" className="relative touch-target" disabled={isSending} focusableWhenDisabled onClick={onClose}>
          {t("catalog.prices.form.cancel")}
        </Button>
      </div>
    </form>
  );
}
