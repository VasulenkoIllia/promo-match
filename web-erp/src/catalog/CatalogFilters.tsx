import { type SubmitEvent, useId } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Field, FieldContent, FieldDescription, FieldError, FieldGroup, FieldLabel, FieldLegend, FieldSet,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import type { OfferKind, SearchOptions, SourceScope } from "@/core/api";
import {
  type CatalogField, type CatalogForm, invalidFields, MAX_CATALOG_TEXT_CHARS, MAX_CATALOG_WORDS, parsePrice,
} from "@/core/catalog-query";
import type { SharedCategoryEntry } from "@/core/format";
import { text } from "@/core/text";
import { CategoryPicker, SupplierCategoryPicker } from "@/search/CategoryPickers";
import { MinStock, Sources } from "@/search/Filters";

const OFFERS: OfferKind[] = ["promotion", "sale"];

interface CatalogFiltersProps {
  scope: SourceScope;
  options: SearchOptions;
  categories: Map<string, SharedCategoryEntry>;
  value: CatalogForm;
  onChange: (next: CatalogForm) => void;
  // The filters as typed go to the address; a field the API would refuse keeps them where they are
  onApply: () => void;
  onReset: () => void;
}

function PriceFields({ value, onChange, invalid }: Pick<CatalogFiltersProps, "value" | "onChange"> & {
  invalid: CatalogField[];
}) {
  const { t } = useTranslation();
  const id = useId();
  const isMinInvalid = invalid.includes("priceMin");
  const isMaxInvalid = invalid.includes("priceMax");
  const error = isMinInvalid || parsePrice(value.priceMax) === "invalid"
    ? t("catalog.priceInvalid")
    : isMaxInvalid ? t("catalog.priceUpsideDown") : null;
  return (
    <FieldSet data-invalid={isMinInvalid || isMaxInvalid || undefined}>
      <div className="grid grid-cols-2 gap-3">
        {(["priceMin", "priceMax"] as const).map((key) => (
          <Field key={key} data-invalid={invalid.includes(key) || undefined}>
            <FieldLabel htmlFor={`${id}-${key}`}>{t(`catalog.${key}`)}</FieldLabel>
            <Input
              id={`${id}-${key}`}
              type="text"
              inputMode="decimal"
              value={value[key]}
              aria-invalid={invalid.includes(key) || undefined}
              aria-describedby={`${id}-hint`}
              onChange={(event) => onChange({ ...value, [key]: event.target.value })}
            />
          </Field>
        ))}
      </div>
      {error ? <FieldError id={`${id}-hint`}>{error}</FieldError> : <FieldDescription id={`${id}-hint`}>{t("catalog.priceHint")}</FieldDescription>}
    </FieldSet>
  );
}

function OfferFields({ value, onChange }: Pick<CatalogFiltersProps, "value" | "onChange">) {
  const { t } = useTranslation();
  const id = useId();
  const toggle = (offer: OfferKind, isChecked: boolean) => onChange({
    ...value, offers: OFFERS.filter((each) => (each === offer ? isChecked : value.offers.includes(each))),
  });
  return (
    <FieldSet>
      <FieldLegend variant="label">{t("catalog.offers")}</FieldLegend>
      <FieldDescription>{t("catalog.offersHint")}</FieldDescription>
      <FieldGroup className="gap-2">
        {OFFERS.map((offer) => (
          <Field key={offer} orientation="horizontal">
            <Checkbox
              id={`${id}-${offer}`}
              checked={value.offers.includes(offer)}
              onCheckedChange={(checked) => toggle(offer, checked)}
            />
            <FieldLabel htmlFor={`${id}-${offer}`} className="font-normal">{text.results.offerName(offer)}</FieldLabel>
          </Field>
        ))}
      </FieldGroup>
    </FieldSet>
  );
}

// The catalogue's filters (decision 2026-11-29): the search's own fields for the suppliers, the categories and the
// stock, and the catalogue's text, price, offers and models taken off sale. They apply on «Показати», not as typed.
export function CatalogFilters({ scope, options, categories, value, onChange, onApply, onReset }: CatalogFiltersProps) {
  const { t } = useTranslation();
  const id = useId();
  const invalid = invalidFields(value);
  const isTextInvalid = invalid.includes("text");
  const onlySource = value.sources.length === 1 ? options.sources.find((source) => source.code === value.sources[0]) : undefined;
  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!invalid.length) onApply();
  };
  return (
    <form className="space-y-6" aria-label={t("catalog.filters")} noValidate onSubmit={submit}>
      <FieldGroup>
        <Field data-invalid={isTextInvalid || undefined}>
          <FieldLabel htmlFor={`${id}-text`}>{t("catalog.text")}</FieldLabel>
          <Input
            id={`${id}-text`}
            type="search"
            maxLength={MAX_CATALOG_TEXT_CHARS}
            value={value.text}
            aria-invalid={isTextInvalid || undefined}
            aria-describedby={`${id}-text-hint`}
            onChange={(event) => onChange({ ...value, text: event.target.value })}
          />
          {isTextInvalid
            ? <FieldError id={`${id}-text-hint`}>{t("catalog.textInvalid", { max: MAX_CATALOG_WORDS })}</FieldError>
            : <FieldDescription id={`${id}-text-hint`}>{t("catalog.textHint", { max: MAX_CATALOG_WORDS })}</FieldDescription>}
        </Field>
        <Sources options={options} value={value} onChange={onChange} legend={t(`catalog.sourcesOf.${scope}`)} />
        <CategoryPicker
          key={scope}
          groups={options.sharedCategories}
          chosen={value.sharedCategories}
          categories={categories}
          onChange={(sharedCategories) => onChange({ ...value, sharedCategories })}
        />
        {/* A node picked in one supplier's tree and not added is no choice in another's, even under the same path: a move
            in the history changes the supplier with the filters still on screen */}
        {onlySource ? (
          <SupplierCategoryPicker
            key={onlySource.code}
            source={onlySource}
            options={options.categories}
            chosen={value.supplierCategories}
            onChange={(supplierCategories) => onChange({ ...value, supplierCategories })}
          />
        ) : null}
        <MinStock options={options} value={value} onChange={onChange} isMinStockInvalid={invalid.includes("minStock")} />
        <PriceFields value={value} onChange={onChange} invalid={invalid} />
        <OfferFields value={value} onChange={onChange} />
        <Field orientation="horizontal">
          <Switch
            id={`${id}-inactive`}
            checked={value.isInactiveShown}
            onCheckedChange={(checked) => onChange({ ...value, isInactiveShown: checked })}
            aria-describedby={`${id}-inactive-hint`}
          />
          <FieldContent>
            <FieldLabel htmlFor={`${id}-inactive`}>{t("catalog.inactive")}</FieldLabel>
            <FieldDescription id={`${id}-inactive-hint`}>{t("catalog.inactiveHint")}</FieldDescription>
          </FieldContent>
        </Field>
      </FieldGroup>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={invalid.length > 0} focusableWhenDisabled>{t("catalog.apply")}</Button>
        <Button type="button" variant="outline" onClick={onReset}>{t("catalog.reset")}</Button>
      </div>
    </form>
  );
}
