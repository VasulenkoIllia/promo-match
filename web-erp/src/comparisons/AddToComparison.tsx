import { type SubmitEvent, useEffect, useId, useRef, useState } from "react";
import { Link } from "react-router";
import { FormSelect } from "@/components/erp/form-select";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import type { MatchedModel } from "@/core/catalog-api";
import { MAX_COMPARISON_NAME_CHARS } from "@/core/comparison-query";
import { comparisonErrorOf } from "@/core/comparison-text";
import type { ComparisonSummary } from "@/core/comparisons-api";
import type { ErrorText } from "@/core/text";
import { useWords } from "@/core/words";
import { announce } from "@/lib/announce";
import { addToComparison, createComparison, fetchComparisons } from "@/app/api";
import { comparisonPath } from "@/app/Shell";
import { useLoad } from "@/app/use-load";
import { PairsTick } from "./PairsTick";

// The value of the choice that makes a new comparison; the others are ids
const NEW_COMPARISON = "new";

type Target = Pick<ComparisonSummary, "id" | "name">;

// What the closed form leaves under the button; created: a comparison was made, and the product did not get into it
interface Outcome {
  comparison: Target;
  kind: "added" | "already" | "created";
}

interface AddFormProps {
  id: string;
  modelId: number;
  modelName: string;
  isPending: boolean;
  onPending: (isPending: boolean) => void;
  onCreated: (comparison: Target) => void;
  onAdded: (comparison: Target, isNew: boolean) => void;
  onClose: () => void;
}

const supplierText = ({ source, code, name }: MatchedModel) => [source.name, code, name].filter(Boolean).join(" · ");

// The comparison to add the product to: the last changed one is picked already, so several products of one comparison
// are a press each; a new one is made here
function AddForm({ id, modelId, modelName, isPending, onPending, onCreated, onAdded, onClose }: AddFormProps) {
  const words = useWords();
  const { t, format } = words;
  const { state } = useLoad(fetchComparisons);
  const listed = state.kind === "ok" ? state.value.comparisons : [];
  const [made, setMade] = useState<Target | null>(null);
  const comparisons = made ? [made, ...listed] : listed;
  const [picked, setPicked] = useState<string | null>(null);
  const [name, setName] = useState(() => t("comparisons.defaultName", { date: format.date(Date.now(), "date") }));
  const [suppliers, setSuppliers] = useState<MatchedModel[]>([]);
  const [supplierId, setSupplierId] = useState<number | null>(null);
  const [isPaired, setIsPaired] = useState(true);
  const [error, setError] = useState<ErrorText | null>(null);
  const select = useRef<HTMLButtonElement>(null);
  const supplierSelect = useRef<HTMLButtonElement>(null);
  const ids = { comparison: useId(), name: useId(), supplier: useId() };
  const choice = picked ?? (state.kind === "ok" ? String(comparisons[0]?.id ?? NEW_COMPARISON) : null);
  const isNew = choice === NEW_COMPARISON;
  const canSubmit = choice !== null && (!isNew || Boolean(name.trim())) && (!suppliers.length || !isPaired || supplierId !== null);

  useEffect(() => select.current?.focus(), []);
  // The question the add came back with; its hint, why it is asked, is read with the field
  useEffect(() => {
    if (suppliers.length) supplierSelect.current?.focus();
  }, [suppliers]);

  const submit = async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isPending || !canSubmit) return;
    onPending(true);
    setError(null);
    try {
      const comparison = isNew ? await createComparison(name) : comparisons.find((each) => String(each.id) === choice);
      if (!comparison) throw new Error("comparison: the one picked is not in the list");
      // An add that fails next must not make the comparison a second time
      if (isNew) {
        setMade(comparison);
        setPicked(String(comparison.id));
        onCreated(comparison);
      }
      const answer = await addToComparison(comparison.id, modelId, { isPaired, ...(isPaired && supplierId !== null ? { supplierModelId: supplierId } : {}) });
      if (answer.isAdded) {
        onAdded(comparison, answer.isNew);
        return;
      }
      setSuppliers(answer.suppliers);
      setSupplierId(null);
      onPending(false);
    } catch (caught) {
      setError(comparisonErrorOf(caught));
      onPending(false);
    }
  };

  return (
    <form
      id={id}
      className="w-full space-y-3 rounded-md border p-3"
      aria-label={t("comparisons.addOf", { name: modelName })}
      noValidate
      onSubmit={(event) => void submit(event)}
    >
      <FieldGroup className="gap-3">
        <Field>
          <FieldLabel htmlFor={ids.comparison}>{t("comparisons.addTo")}</FieldLabel>
          <FormSelect<string | null>
            id={ids.comparison}
            ref={select}
            items={[
              ...comparisons.map((each) => ({ value: String(each.id), label: each.name })),
              { value: NEW_COMPARISON, label: t("comparisons.newOne") },
            ]}
            value={choice}
            onValueChange={(value) => {
              setPicked(value);
              setError(null);
            }}
          />
          {state.kind === "loading" ? <FieldDescription>{t("comparisons.listLoading")}</FieldDescription> : null}
          {state.kind === "error" ? <FieldError>{comparisonErrorOf(state.error).message(words)}</FieldError> : null}
        </Field>
        {isNew ? (
          <Field>
            <FieldLabel htmlFor={ids.name}>{t("comparisons.name")}</FieldLabel>
            <Input id={ids.name} maxLength={MAX_COMPARISON_NAME_CHARS} value={name} aria-describedby={`${ids.name}-hint`}
              onChange={(event) => setName(event.target.value)} />
            <FieldDescription id={`${ids.name}-hint`}>{t("comparisons.nameHint")}</FieldDescription>
          </Field>
        ) : null}
        <PairsTick isTicked={isPaired} label={t("comparisons.addProducts.paired")} hint={t("comparisons.addProducts.pairedHint")} onTick={setIsPaired} />
        {suppliers.length && isPaired ? (
          <Field>
            <FieldLabel htmlFor={ids.supplier}>{t("comparisons.supplier")}</FieldLabel>
            <FormSelect<number | null>
              id={ids.supplier}
              ref={supplierSelect}
              items={suppliers.map((model) => ({ value: model.modelId, label: supplierText(model) }))}
              value={supplierId}
              placeholder={t("comparisons.supplierPick")}
              aria-describedby={`${ids.supplier}-hint`}
              onValueChange={setSupplierId}
            />
            <FieldDescription id={`${ids.supplier}-hint`}>{t("comparisons.supplierHint")}</FieldDescription>
          </Field>
        ) : null}
      </FieldGroup>
      {error ? <FieldError>{error.message(words)}</FieldError> : null}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="sm" disabled={isPending || !canSubmit} focusableWhenDisabled>
          {isPending ? t("comparisons.submitting") : t("comparisons.submit")}
        </Button>
        <Button type="button" size="sm" variant="outline" disabled={isPending} onClick={onClose}>{t("comparisons.cancel")}</Button>
      </div>
    </form>
  );
}

// «До порівняння» on a card of the search and of the catalogue: any product, a supplier's or a competitor's (owner's
// decision 2026-12-29). Nothing is read until the form is opened: a page shows up to a hundred of these buttons.
export function AddToComparison({ modelId, modelName, onAdded }: {
  modelId: number;
  modelName: string;
  onAdded?: (comparisonId: number) => void;
}) {
  const { t } = useWords();
  const [isOpen, setIsOpen] = useState(false);
  // While the call goes on the button waits too: a form closed and opened again would send the product twice
  const [isPending, setIsPending] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const formId = useId();

  // The focus is inside the form, which goes
  const close = () => {
    setIsOpen(false);
    setIsPending(false);
    button.current?.focus();
  };

  return (
    <div className="w-full space-y-2">
      <Button
        ref={button}
        type="button"
        size="sm"
        variant="outline"
        aria-expanded={isOpen}
        aria-controls={isOpen ? formId : undefined}
        aria-label={t("comparisons.addOf", { name: modelName })}
        disabled={isPending}
        focusableWhenDisabled
        onClick={() => {
          setIsOpen(!isOpen);
          if (!isOpen) setOutcome(null);
        }}
      >
        {t("comparisons.add")}
      </Button>
      {outcome && !isOpen ? (
        <p className="text-sm text-muted-foreground">
          {t(`comparisons.${outcome.kind}`)}{" "}
          <Link to={comparisonPath(outcome.comparison.id)} className="relative touch-target text-primary underline-offset-4 hover:underline">
            {outcome.comparison.name}
          </Link>
        </p>
      ) : null}
      {isOpen ? (
        <AddForm
          id={formId}
          modelId={modelId}
          modelName={modelName}
          isPending={isPending}
          onPending={setIsPending}
          onCreated={(comparison) => setOutcome({ comparison, kind: "created" })}
          onAdded={(comparison, isNew) => {
            const kind = isNew ? "added" : "already";
            setOutcome({ comparison, kind });
            close();
            announce(`${t(`comparisons.${kind}`)} ${comparison.name}`);
            // One there already may have been brought into sight
            onAdded?.(comparison.id);
          }}
          onClose={close}
        />
      ) : null}
    </div>
  );
}
