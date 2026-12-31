import { useCallback, useId, useState } from "react";
import { FormSelect } from "@/components/erp/form-select";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { comparisonErrorOf } from "@/core/comparison-text";
import { useWords } from "@/core/words";
import { fetchComparison, fetchComparisons } from "@/app/api";
import { ErrorNote } from "@/app/ErrorNote";
import { useLoad } from "@/app/use-load";
import { ProductLine } from "./ProductLine";
import type { Choice } from "./VariantForm";

interface PickProps {
  onPick: (choice: Choice) => void;
}

// Of a comparison only what we buy: a competitor's product standing alone has no purchase price
function Rows({ id, onPick }: PickProps & { id: number }) {
  const { t } = useWords();
  const load = useCallback((signal: AbortSignal) => fetchComparison(id, signal), [id]);
  const { state, reload } = useLoad(load);
  if (state.kind === "loading") return <p role="status" className="text-sm text-muted-foreground">{t("orders.add.comparisonLoading")}</p>;
  if (state.kind === "error") {
    return (
      <ErrorNote error={comparisonErrorOf(state.error)}>
        <Button type="button" variant="outline" size="sm" className="relative touch-target" onClick={reload}>{t("common.retry")}</Button>
      </ErrorNote>
    );
  }
  const { rows, quantities } = state.value;
  const items = rows.flatMap((row) => (row.purchase ? [row.item] : []));
  if (!items.length) return <p role="status" className="text-sm text-muted-foreground">{t("orders.add.comparisonEmpty")}</p>;
  return (
    <ul className="divide-y" aria-label={t("orders.add.comparisonProducts")}>
      {items.map((item) => {
        const name = item.name ?? item.code;
        const about = `${item.source.name} · ${item.code}`;
        return (
          <ProductLine key={item.modelId} photo={item.photo} name={name} about={about} action={{
            label: t("orders.add.choose"), name: t("orders.add.chooseOf", { name, source: item.source.name, code: item.code }),
            onPress: () => onPick({ ownProductId: null, modelId: item.modelId, name, about, quantities }),
          }} />
        );
      })}
    </ul>
  );
}

// A supplier's product of a saved comparison, with the comparison's quantities
export function PickCompared({ onPick }: PickProps) {
  const { t } = useWords();
  const id = useId();
  const { state, reload } = useLoad(fetchComparisons);
  const [chosenId, setChosenId] = useState<number | null>(null);
  if (state.kind === "loading") return <p role="status" className="text-sm text-muted-foreground">{t("orders.add.comparisonLoading")}</p>;
  if (state.kind === "error") {
    return (
      <ErrorNote error={comparisonErrorOf(state.error)}>
        <Button type="button" variant="outline" size="sm" className="relative touch-target" onClick={reload}>{t("common.retry")}</Button>
      </ErrorNote>
    );
  }
  const { comparisons } = state.value;
  if (!comparisons.length) return <p role="status" className="text-sm text-muted-foreground">{t("orders.add.comparisonsNone")}</p>;
  return (
    <div className="space-y-5">
      <Field>
        <FieldLabel htmlFor={id}>{t("orders.add.comparison")}</FieldLabel>
        <FormSelect<number | null> id={id} value={chosenId} onValueChange={setChosenId}
          items={[{ value: null, label: t("orders.add.comparisonPick") }, ...comparisons.map(({ id: value, name }) => ({ value, label: name }))]} />
      </Field>
      {chosenId === null ? null : <Rows key={chosenId} id={chosenId} onPick={onPick} />}
    </div>
  );
}
