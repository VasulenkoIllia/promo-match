import { type ReactNode, type RefObject, useId, useRef } from "react";
import { useTranslation } from "react-i18next";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Field, FieldDescription, FieldError, FieldGroup, FieldLabel, FieldLegend, FieldSet,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { OFFER_KINDS, type OfferKind, type SearchOptions } from "@/core/api";
import { factKeysOf, type FilterState, isFactKey, MAX_MIN_STOCK, parseMinStock, type SharedCategoryEntry, withoutFact } from "@/core/format";
import { SCREEN_SETTING } from "@/core/search-settings";
import { withSources } from "@/core/supplier-categories";
import { factText, moreFiltersText, offerName } from "@/core/text";
import type { SearchSettingsChoice } from "@/core/useSearchSettings";
import { useWords } from "@/core/words";
import { CategoryPicker, SupplierCategoryPicker } from "./CategoryPickers";
import { Chips } from "./Chips";
import { SettingsBlock } from "./SettingsBlock";

interface FiltersProps {
  options: SearchOptions;
  value: FilterState;
  onChange: (next: FilterState) => void;
  categories: Map<string, SharedCategoryEntry>;
  isMinStockInvalid: boolean;
  settings: SearchSettingsChoice;
}

type Change = (next: FilterState) => void;

// The suppliers' checkboxes, the minimum stock and the supplier's marks, here and in the catalogue's filters
// (src/catalog/CatalogFilters.tsx)
type SourcesValue = Pick<FilterState, "sources" | "supplierCategories">;

export function Sources<Value extends SourcesValue>({ options, value, onChange, legend }: {
  options: SearchOptions;
  value: Value;
  onChange: (next: Value) => void;
  // The catalogue lists the competitors here too (stage 8), named after the side it shows
  legend?: string;
}) {
  const { t } = useTranslation();
  const id = useId();
  const toggle = (code: string, isChecked: boolean) => onChange(withSources(value,
    isChecked ? [...value.sources, code] : value.sources.filter((each) => each !== code)));
  return (
    <FieldSet>
      <FieldLegend variant="label">{legend ?? t("filters.sources")}</FieldLegend>
      <FieldDescription>{t("filters.sourcesHint")}</FieldDescription>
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
  const words = useWords();
  const keys = factKeysOf(value.facts);
  if (!keys.length) return null;
  return (
    <FieldSet>
      <FieldLegend variant="label">{words.t("filters.facts")}</FieldLegend>
      <Chips
        chips={keys.map((key) => {
          const name = factText(words, { [key]: value.facts[key] });
          return { key, name, removeLabel: words.t("filters.removeFact", { name }) };
        })}
        onRemove={(key) => {
          if (isFactKey(key)) onChange({ ...value, facts: withoutFact(value.facts, key) });
        }}
        fallbackFocus={fallbackFocus}
      />
      <FieldDescription>{words.t("filters.factsHint")}</FieldDescription>
    </FieldSet>
  );
}

export function MinStock<Value extends Pick<FilterState, "minStock">>({
  options, value, onChange, isMinStockInvalid,
}: {
  options: SearchOptions;
  value: Value;
  onChange: (next: Value) => void;
  isMinStockInvalid: boolean;
}) {
  const { t } = useTranslation();
  const id = useId();
  // A server without the field says nothing of stock, rather than that no one has it
  const withoutStock = options.sources.filter((source) => source.hasStock === false).map((source) => source.name);
  const describedBy = [`${id}-hint`, withoutStock.length ? `${id}-nostock` : null].filter(Boolean).join(" ");
  return (
    <Field data-invalid={isMinStockInvalid || undefined}>
      <FieldLabel htmlFor={id}>{t("filters.minStock")}</FieldLabel>
      {/* Text, not number: a number field reports "" for "-" or "1e", and the filter would drop silently */}
      <Input
        id={id}
        type="text"
        inputMode="numeric"
        value={value.minStock}
        aria-invalid={isMinStockInvalid || undefined}
        aria-describedby={describedBy}
        onChange={(event) => onChange({ ...value, minStock: event.target.value })}
      />
      {isMinStockInvalid
        ? <FieldError id={`${id}-hint`}>{t("filters.minStockInvalid", { max: MAX_MIN_STOCK })}</FieldError>
        : <FieldDescription id={`${id}-hint`}>{t("filters.minStockHint")}</FieldDescription>}
      {withoutStock.length ? <FieldDescription id={`${id}-nostock`}>{t("filters.minStockNoData", { names: withoutStock.join(", ") })}</FieldDescription> : null}
    </Field>
  );
}

// The supplier's marks: a model with a variant of one of them (Axpol and Blue Collection mark theirs, decision 2026-12-07)
export function Offers<Value extends Pick<FilterState, "offers">>({ value, onChange }: {
  value: Value;
  onChange: (next: Value) => void;
}) {
  const words = useWords();
  const { t } = words;
  const id = useId();
  const toggle = (offer: OfferKind, isChecked: boolean) => onChange({
    ...value, offers: OFFER_KINDS.filter((each) => (each === offer ? isChecked : value.offers.includes(each))),
  });
  return (
    <FieldSet>
      <FieldLegend variant="label">{t("catalog.offers")}</FieldLegend>
      <FieldDescription>{t("catalog.offersHint")}</FieldDescription>
      <FieldGroup className="gap-2">
        {OFFER_KINDS.map((offer) => (
          <Field key={offer} orientation="horizontal">
            <Checkbox
              id={`${id}-${offer}`}
              checked={value.offers.includes(offer)}
              onCheckedChange={(checked) => toggle(offer, checked)}
            />
            <FieldLabel htmlFor={`${id}-${offer}`} className="font-normal">{offerName(words, offer)}</FieldLabel>
          </Field>
        ))}
      </FieldGroup>
    </FieldSet>
  );
}

interface MoreProps {
  // How many of its fields hold a choice, and whether one of them is wrong, said on its folded line: a filter at work or
  // in error is never hidden unsaid
  count: number;
  hasError: boolean;
  summaryRef: RefObject<HTMLElement | null>;
  children: ReactNode;
}

// «Додатково», folded (owner's decision 2026-12-01): what a manager seldom needs, on the native disclosure, as the kit has none
function More({ count, hasError, summaryRef, children }: MoreProps) {
  const words = useWords();
  return (
    <details className="rounded-md border" data-slot="search-more">
      <summary
        ref={summaryRef}
        className="min-h-touch cursor-pointer rounded-md px-3 py-2 text-sm font-medium outline-none select-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {moreFiltersText(words, count, hasError)}
      </summary>
      <FieldGroup className="border-t p-3">{children}</FieldGroup>
    </details>
  );
}

// The search's filters on the kit's fields, in the words of i18n filters: the scope's sources, the shared category and the
// exact conditions open, the rest in «Додатково»
export function Filters({ options, value, onChange, categories, isMinStockInvalid, settings }: FiltersProps) {
  const { t } = useTranslation();
  // The one supplier chosen, whose own tree is shown
  const onlySource = value.sources.length === 1 ? options.sources.find((source) => source.code === value.sources[0]) : undefined;
  const more = useRef<HTMLElement>(null);
  const moreCount = Number(parseMinStock(value.minStock) !== undefined) + Number(value.supplierCategories.length > 0)
    + Number(value.offers.length > 0) + Number(settings.changed.includes(SCREEN_SETTING));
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
      <AppliedFacts value={value} onChange={onChange} fallbackFocus={more} />
      <More count={moreCount} hasError={isMinStockInvalid} summaryRef={more}>
        <SettingsBlock choice={settings} />
        <MinStock options={options} value={value} onChange={onChange} isMinStockInvalid={isMinStockInvalid} />
        {/* No competitor marks an offer: the scope's switch clears them too (QueryPanel.tsx) */}
        {value.scope === "competitors" ? null : <Offers value={value} onChange={onChange} />}
        {/* A node picked in one supplier's tree and not added is no choice in another's, even under the same path. The
            search changes no supplier for another in one step today: the key stays so that a later way to do it brings none along */}
        {onlySource ? (
          <SupplierCategoryPicker
            key={onlySource.code}
            source={onlySource}
            options={options.categories}
            chosen={value.supplierCategories}
            onChange={(supplierCategories) => onChange({ ...value, supplierCategories })}
          />
        ) : null}
      </More>
    </FieldGroup>
  );
}
