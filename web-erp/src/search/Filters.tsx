import { type RefObject, useId, useRef } from "react";
import { useTranslation } from "react-i18next";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Field, FieldDescription, FieldError, FieldGroup, FieldLabel, FieldLegend, FieldSet,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { SearchOptions } from "@/core/api";
import { factKeysOf, type FilterState, isFactKey, type SharedCategoryEntry, withoutFact } from "@/core/format";
import { withSources } from "@/core/supplier-categories";
import { factText, text } from "@/core/text";
import { CategoryPicker, SupplierCategoryPicker } from "./CategoryPickers";
import { Chips } from "./Chips";

interface FiltersProps {
  options: SearchOptions;
  value: FilterState;
  onChange: (next: FilterState) => void;
  categories: Map<string, SharedCategoryEntry>;
  isMinStockInvalid: boolean;
}

type Change = (next: FilterState) => void;

// The suppliers' checkboxes and the minimum stock, here and in the catalogue's filters (src/catalog/CatalogFilters.tsx)
type SourcesValue = Pick<FilterState, "sources" | "supplierCategories">;

export function Sources<Value extends SourcesValue>({ options, value, onChange, legend = text.filters.sources }: {
  options: SearchOptions;
  value: Value;
  onChange: (next: Value) => void;
  // The catalogue lists the competitors here too (stage 8), named after the side it shows
  legend?: string;
}) {
  const id = useId();
  const toggle = (code: string, isChecked: boolean) => onChange(withSources(value,
    isChecked ? [...value.sources, code] : value.sources.filter((each) => each !== code)));
  return (
    <FieldSet>
      <FieldLegend variant="label">{legend}</FieldLegend>
      <FieldDescription>{text.filters.sourcesHint}</FieldDescription>
      <FieldGroup className="gap-2">
        {options.sources.map((source) => (
          <Field key={source.code} orientation="horizontal">
            <Checkbox
              id={`${id}-${source.code}`}
              checked={value.sources.includes(source.code)}
              onCheckedChange={(checked) => toggle(source.code, checked)}
            />
            <FieldLabel htmlFor={`${id}-${source.code}`} className="font-normal">{source.name}</FieldLabel>
          </Field>
        ))}
      </FieldGroup>
    </FieldSet>
  );
}

interface AppliedFactsProps {
  value: FilterState;
  onChange: Change;
  // Where the focus goes once the last one is taken away: the field after them
  fallbackFocus: RefObject<HTMLElement | null>;
}

// The hard filters added from what a query asked; a model the catalogue says nothing of does not pass them
function AppliedFacts({ value, onChange, fallbackFocus }: AppliedFactsProps) {
  const keys = factKeysOf(value.facts);
  if (!keys.length) return null;
  return (
    <FieldSet>
      <FieldLegend variant="label">{text.filters.facts}</FieldLegend>
      <Chips
        chips={keys.map((key) => {
          const name = factText({ [key]: value.facts[key] });
          return { key, name, removeLabel: text.filters.removeFact(name) };
        })}
        onRemove={(key) => {
          if (isFactKey(key)) onChange({ ...value, facts: withoutFact(value.facts, key) });
        }}
        fallbackFocus={fallbackFocus}
      />
      <FieldDescription>{text.filters.factsHint}</FieldDescription>
    </FieldSet>
  );
}

export function MinStock<Value extends Pick<FilterState, "minStock">>({
  options, value, onChange, isMinStockInvalid, inputRef,
}: {
  options: SearchOptions;
  value: Value;
  onChange: (next: Value) => void;
  isMinStockInvalid: boolean;
  inputRef?: RefObject<HTMLInputElement | null>;
}) {
  const id = useId();
  // A server without the field says nothing of stock, rather than that no one has it
  const withoutStock = options.sources.filter((source) => source.hasStock === false).map((source) => source.name);
  const describedBy = [`${id}-hint`, withoutStock.length ? `${id}-nostock` : null].filter(Boolean).join(" ");
  return (
    <Field data-invalid={isMinStockInvalid || undefined}>
      <FieldLabel htmlFor={id}>{text.filters.minStock}</FieldLabel>
      {/* Text, not number: a number field reports "" for "-" or "1e", and the filter would drop silently */}
      <Input
        ref={inputRef}
        id={id}
        type="text"
        inputMode="numeric"
        value={value.minStock}
        aria-invalid={isMinStockInvalid || undefined}
        aria-describedby={describedBy}
        onChange={(event) => onChange({ ...value, minStock: event.target.value })}
      />
      {isMinStockInvalid
        ? <FieldError id={`${id}-hint`}>{text.filters.minStockInvalid}</FieldError>
        : <FieldDescription id={`${id}-hint`}>{text.filters.minStockHint}</FieldDescription>}
      {withoutStock.length ? <FieldDescription id={`${id}-nostock`}>{text.filters.minStockNoData(withoutStock)}</FieldDescription> : null}
    </Field>
  );
}

function ModelPicker({ options, value, onChange }: Pick<FiltersProps, "options" | "value" | "onChange">) {
  const id = useId();
  const labelOf = (model: SearchOptions["models"][number]) =>
    [model.name, model.isDefault && text.filters.modelDefault, !model.isConfigured && text.filters.modelNoKey]
      .filter(Boolean).join(", ");
  const items = options.models.map((model) => ({ value: model.name, label: labelOf(model) }));
  return (
    <Field>
      <FieldLabel htmlFor={id}>{text.filters.model}</FieldLabel>
      <Select
        items={items}
        value={value.model || null}
        onValueChange={(next) => {
          if (typeof next === "string") onChange({ ...value, model: next });
        }}
      >
        <SelectTrigger id={id} className="w-full"><SelectValue /></SelectTrigger>
        <SelectContent>
          {options.models.map((model) => (
            <SelectItem key={model.name} value={model.name} disabled={!model.isConfigured}>{labelOf(model)}</SelectItem>
          ))}
        </SelectContent>
      </Select>
    </Field>
  );
}

// The search's filters on the kit's fields, in the words of core/text.ts
export function Filters({ options, value, onChange, categories, isMinStockInvalid }: FiltersProps) {
  const { t } = useTranslation();
  // The one supplier chosen, whose own tree is shown
  const onlySource = value.sources.length === 1 ? options.sources.find((source) => source.code === value.sources[0]) : undefined;
  const minStock = useRef<HTMLInputElement>(null);
  return (
    <FieldGroup>
      <Sources options={options} value={value} onChange={onChange} legend={t(`catalog.sourcesOf.${value.scope ?? "suppliers"}`)} />
      {/* A category picked in one scope and not added is no choice of the other's */}
      <CategoryPicker
        key={value.scope ?? "suppliers"}
        groups={options.sharedCategories}
        chosen={value.sharedCategories}
        categories={categories}
        onChange={(sharedCategories) => onChange({ ...value, sharedCategories })}
      />
      {onlySource ? (
        <SupplierCategoryPicker
          source={onlySource}
          options={options.categories}
          chosen={value.supplierCategories}
          onChange={(supplierCategories) => onChange({ ...value, supplierCategories })}
        />
      ) : null}
      <AppliedFacts value={value} onChange={onChange} fallbackFocus={minStock} />
      <MinStock options={options} value={value} onChange={onChange} isMinStockInvalid={isMinStockInvalid} inputRef={minStock} />
      <ModelPicker options={options} value={value} onChange={onChange} />
    </FieldGroup>
  );
}
