import { type SubmitEvent, useCallback, useEffect, useId, useRef, useState } from "react";
import { FormSelect } from "@/components/erp/form-select";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import type { ResultVariant } from "@/core/api";
import { catalogErrorText } from "@/core/catalog-text";
import type { NewOrderItem } from "@/core/orders-api";
import { MAX_ORDER_QUANTITIES, type OrderQuantitiesIssue, typedOrderQuantities } from "@/core/orders-form";
import { type ErrorText, errorTextFor, priceText } from "@/core/text";
import { useWords, type Words } from "@/core/words";
import { fetchCatalogModel } from "@/app/api";
import { ErrorNote } from "@/app/ErrorNote";
import { useLoad } from "@/app/use-load";

// The product found, before its variant and quantities
export interface Choice {
  ownProductId: number | null;
  // The supplier's model; null: ours with no supplier
  modelId: number | null;
  name: string;
  // The supplier's product it is, where the name does not say
  about: string | null;
  // The comparison's; empty: none known
  quantities: number[];
}

function variantLabel(words: Words, { color, size, sku, price }: ResultVariant): string {
  const look = [color, size].filter(Boolean).join(", ");
  return [look, sku, price ? priceText(words, price) : words.t("orders.add.noPrice")].filter(Boolean).join(" · ");
}

interface FormProps {
  choice: Choice;
  isPending: boolean;
  error: ErrorText | null;
  onAdd: (item: NewOrderItem) => void;
}

// variants: of the supplier's model, on sale; null: the product has no supplier
function Fields({ choice, variants, isPending, error, onAdd }: FormProps & { variants: ResultVariant[] | null }) {
  const words = useWords();
  const { t } = words;
  const id = useId();
  // One variant needs no choice; of several none is taken for the user
  const [sku, setSku] = useState<string | null>(variants?.length === 1 ? variants[0].sku : null);
  const [quantities, setQuantities] = useState(choice.quantities.join(", "));
  const [issues, setIssues] = useState<{ isVariantMissing: boolean; quantities: OrderQuantitiesIssue | null }>({ isVariantMissing: false, quantities: null });
  const variantField = useRef<HTMLButtonElement>(null);
  const quantitiesField = useRef<HTMLInputElement>(null);

  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isPending) return;
    const typed = typedOrderQuantities(quantities);
    const isVariantMissing = variants !== null && sku === null;
    if (isVariantMissing || !Array.isArray(typed)) {
      setIssues({ isVariantMissing, quantities: Array.isArray(typed) ? null : typed });
      (isVariantMissing ? variantField : quantitiesField).current?.focus();
      return;
    }
    const { ownProductId, modelId } = choice;
    onAdd({
      ...(ownProductId === null ? {} : { ownProductId }), ...(modelId === null || sku === null ? {} : { modelId, sku }), quantities: typed,
    });
  };

  return (
    <form className="space-y-4" noValidate onSubmit={submit}>
      <FieldGroup>
        {variants ? (
          <Field data-invalid={issues.isVariantMissing || undefined}>
            <FieldLabel htmlFor={`${id}-variant`}>{t("orders.add.variant")}</FieldLabel>
            <FormSelect<string | null> id={`${id}-variant`} ref={variantField} value={sku} aria-invalid={issues.isVariantMissing || undefined}
              aria-describedby={issues.isVariantMissing ? `${id}-variant-note` : undefined}
              onValueChange={(next) => {
                setSku(next);
                setIssues((now) => ({ ...now, isVariantMissing: false }));
              }}
              items={[
                ...(variants.length > 1 ? [{ value: null, label: t("orders.add.variantPick") }] : []),
                ...variants.map((variant) => ({ value: variant.sku, label: variantLabel(words, variant) })),
              ]} />
            {issues.isVariantMissing ? <FieldError id={`${id}-variant-note`}>{t("orders.add.variantMissing")}</FieldError> : null}
          </Field>
        ) : null}
        <Field data-invalid={issues.quantities !== null || undefined}>
          <FieldLabel htmlFor={`${id}-quantities`}>{t("orders.add.quantities")}</FieldLabel>
          <Input id={`${id}-quantities`} ref={quantitiesField} autoComplete="off" value={quantities} aria-invalid={issues.quantities !== null || undefined}
            aria-describedby={`${id}-quantities-note`}
            onChange={(event) => {
              setQuantities(event.target.value);
              setIssues((now) => ({ ...now, quantities: null }));
            }} />
          {issues.quantities !== null
            ? <FieldError id={`${id}-quantities-note`}>{t(`orders.add.quantitiesIssues.${issues.quantities}`, { max: MAX_ORDER_QUANTITIES })}</FieldError>
            : <FieldDescription id={`${id}-quantities-note`}>{t("orders.add.quantitiesHint", { max: MAX_ORDER_QUANTITIES })}</FieldDescription>}
        </Field>
      </FieldGroup>
      {error ? <ErrorNote error={error} /> : null}
      <Button type="submit" disabled={isPending} focusableWhenDisabled>{t(isPending ? "orders.add.adding" : "orders.add.submit")}</Button>
    </form>
  );
}

function SupplierFields({ modelId, ...props }: FormProps & { modelId: number }) {
  const { t } = useWords();
  const load = useCallback((signal: AbortSignal) => fetchCatalogModel(modelId, signal), [modelId]);
  const { state, reload } = useLoad(load);
  if (state.kind === "loading") return <p role="status" className="text-sm text-muted-foreground">{t("orders.add.variantLoading")}</p>;
  if (state.kind === "error") {
    return (
      <ErrorNote error={errorTextFor(state.error, catalogErrorText)}>
        <Button type="button" variant="outline" size="sm" className="relative touch-target" onClick={reload}>{t("common.retry")}</Button>
      </ErrorNote>
    );
  }
  const { variants } = state.value;
  return variants.length ? <Fields {...props} variants={variants} /> : <p role="status">{t("orders.add.variantNone")}</p>;
}

// The second step of the panel: which variant of the product found and how many, one quantity or several to offer
export function VariantForm({ onBack, ...props }: FormProps & { onBack: () => void }) {
  const { t } = useWords();
  const { choice } = props;
  const heading = useRef<HTMLHeadingElement>(null);
  // The button pressed is hidden with its list
  useEffect(() => heading.current?.focus(), []);
  return (
    <div className="space-y-5">
      <Button type="button" size="sm" variant="outline" disabled={props.isPending} focusableWhenDisabled onClick={onBack}>{t("orders.add.back")}</Button>
      <div className="space-y-1">
        <h3 ref={heading} tabIndex={-1} className="font-medium break-words outline-none">{choice.name}</h3>
        {choice.about === null ? null : <p className="text-sm break-words text-muted-foreground">{choice.about}</p>}
      </div>
      {choice.modelId === null ? <Fields {...props} variants={null} /> : <SupplierFields {...props} modelId={choice.modelId} />}
    </div>
  );
}
