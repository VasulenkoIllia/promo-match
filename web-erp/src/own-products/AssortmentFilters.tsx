import { type SubmitEvent, useId, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { FormSelect, type FormSelectItem } from "@/components/erp/form-select";
import { Button } from "@/components/ui/button";
import { Field, FieldContent, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import type { SharedGroupOption } from "@/core/api";
import { categoryName } from "@/core/format";
import { type Language, useLanguage } from "@/lib/i18n";
import { LINK_FILTERS, type LinkFilter } from "@/core/assortment-api";
import { type AssortmentForm, isTextInvalid, MAX_ASSORTMENT_TEXT_CHARS, MAX_ASSORTMENT_WORDS } from "@/core/assortment-query";

// The groups and their categories of the shared list as one select; `null` for none chosen
export function categoryItems(
  groups: SharedGroupOption[], noneLabel: string, isGroupTaken: boolean, language: Language,
): FormSelectItem<string | null>[] {
  return [
    { value: null, label: noneLabel },
    ...groups.flatMap((group) => {
      const groupName = categoryName(group.name, language);
      return [
        ...(isGroupTaken ? [{ value: group.code, label: groupName }] : []),
        ...group.categories.map((category) => ({ value: category.code, label: `${groupName} > ${categoryName(category.name, language)}` })),
      ];
    }),
  ];
}

interface AssortmentFiltersProps {
  // null while the shared list is read: the category field waits for it
  groups: SharedGroupOption[] | null;
  value: AssortmentForm;
  onChange: (next: AssortmentForm) => void;
  onApply: () => void;
  onReset: () => void;
}

// «Наш склад»'s filters: they apply on «Показати», not as typed, as the catalogue's
export function AssortmentFilters({ groups, value, onChange, onApply, onReset }: AssortmentFiltersProps) {
  const { t } = useTranslation();
  const { language } = useLanguage();
  const id = useId();
  const isInvalid = isTextInvalid(value.text);
  const categories = useMemo(
    () => (groups ? categoryItems(groups, t("own.allCategories"), true, language) : null), [groups, t, language],
  );
  const links: FormSelectItem<LinkFilter | null>[] = [
    { value: null, label: t("own.linkFilters.all") },
    ...LINK_FILTERS.map((each) => ({ value: each, label: t(`own.linkFilters.${each}`) })),
  ];
  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!isInvalid) onApply();
  };
  return (
    <form className="space-y-6" aria-label={t("own.filters")} noValidate onSubmit={submit}>
      <FieldGroup>
        <Field data-invalid={isInvalid || undefined}>
          <FieldLabel htmlFor={`${id}-text`}>{t("own.text")}</FieldLabel>
          <Input
            id={`${id}-text`}
            type="search"
            maxLength={MAX_ASSORTMENT_TEXT_CHARS}
            value={value.text}
            aria-invalid={isInvalid || undefined}
            aria-describedby={`${id}-text-hint`}
            onChange={(event) => onChange({ ...value, text: event.target.value })}
          />
          {isInvalid
            ? <FieldError id={`${id}-text-hint`}>{t("own.textInvalid", { max: MAX_ASSORTMENT_WORDS })}</FieldError>
            : <FieldDescription id={`${id}-text-hint`}>{t("own.textHint", { max: MAX_ASSORTMENT_WORDS })}</FieldDescription>}
        </Field>
        <Field>
          <FieldLabel htmlFor={`${id}-category`}>{t("own.category")}</FieldLabel>
          {categories ? (
            <FormSelect<string | null>
              id={`${id}-category`}
              items={categories}
              value={value.category}
              onValueChange={(category) => onChange({ ...value, category })}
            />
          ) : <Input id={`${id}-category`} readOnly value={value.category ?? t("own.allCategories")} />}
        </Field>
        <Field>
          <FieldLabel htmlFor={`${id}-links`}>{t("own.links")}</FieldLabel>
          <FormSelect<LinkFilter | null>
            id={`${id}-links`}
            items={links}
            value={value.links}
            onValueChange={(next) => onChange({ ...value, links: next })}
          />
        </Field>
        <Field orientation="horizontal">
          <Switch
            id={`${id}-archive`}
            checked={value.isArchivedShown}
            onCheckedChange={(checked) => onChange({ ...value, isArchivedShown: checked })}
            aria-describedby={`${id}-archive-hint`}
          />
          <FieldContent>
            <FieldLabel htmlFor={`${id}-archive`}>{t("own.archived")}</FieldLabel>
            <FieldDescription id={`${id}-archive-hint`}>{t("own.archivedHint")}</FieldDescription>
          </FieldContent>
        </Field>
      </FieldGroup>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={isInvalid} focusableWhenDisabled>{t("own.apply")}</Button>
        <Button type="button" variant="outline" onClick={onReset}>{t("own.reset")}</Button>
      </div>
    </form>
  );
}
