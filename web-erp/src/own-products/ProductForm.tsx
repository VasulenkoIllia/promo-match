import { type SubmitEvent, useId, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { FormSelect, type FormSelectItem } from "@/components/erp/form-select";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useLanguage } from "@/lib/i18n";
import type { SharedGroupOption } from "@/core/api";
import type { OwnProductCard } from "@/core/assortment-api";
import { changeOf, fieldsOf, MAX_DESCRIPTION_CHARS, type ProductFields } from "@/core/assortment-query";
import { type ErrorText, ownProductErrorOf } from "@/core/text";
import { MAX_CODE_CHARS, MAX_NAME_CHARS, useOwnProducts } from "@/app/own-products";
import { ErrorNote } from "@/app/ErrorNote";
import { categoryItems } from "./AssortmentFilters";

interface ProductFormProps {
  card: OwnProductCard;
  // null while the shared list is read
  groups: SharedGroupOption[] | null;
  onSaved: (card: OwnProductCard) => void;
}

// The cover: the rule's own pick, one of the linked models with a photo, or the one chosen even when its photo is gone,
// so the field shows what is stored
function useCoverItems(card: OwnProductCard): FormSelectItem<number | null>[] {
  const { t } = useTranslation();
  return useMemo(() => [
    { value: null, label: t("own.coverAuto") },
    ...card.links.filter((item) => item.photo || item.modelId === card.chosenCoverModelId).map((item) => ({
      value: item.modelId, label: `${item.source.name} · ${item.code}${item.name ? ` · ${item.name}` : ""}`,
    })),
  ], [card.links, card.chosenCoverModelId, t]);
}

// Only the fields the user touched: the rest follow the card as it is read again (a link, the archive, another person's
// edit), so a save never sends back what this form did not change
type Touched = Partial<ProductFields>;

function withoutSent(touched: Touched, sent: ProductFields): Touched {
  return Object.fromEntries(Object.entries(touched).filter(([key, value]) => value !== sent[key as keyof ProductFields]));
}

// The product's own fields; only those changed go to the server. A save keeps what was typed after it was pressed.
export function ProductForm({ card, groups, onSaved }: ProductFormProps) {
  const { t } = useTranslation();
  const own = useOwnProducts();
  const [touched, setTouched] = useState<Touched>({});
  const [isNameMissing, setIsNameMissing] = useState(false);
  const [isPending, setIsPending] = useState(false);
  const [error, setError] = useState<ErrorText | null>(null);
  // What the last save said, as a kind, so the words follow a language switch
  const [said, setSaid] = useState<"" | "saved" | "unchanged">("");
  const nameField = useRef<HTMLInputElement>(null);
  const id = useId();
  const coverItems = useCoverItems(card);
  const stored = fieldsOf(card);
  const merged: ProductFields = { ...stored, ...touched };
  // A cover picked and unlinked meanwhile is what the card has again
  const fields = coverItems.some((item) => item.value === merged.coverModelId) ? merged : { ...merged, coverModelId: stored.coverModelId };
  const { language } = useLanguage();
  const categories = useMemo(
    () => (groups ? categoryItems(groups, t("own.noCategory"), false, language) : null), [groups, t, language],
  );
  const edit = (next: Touched) => {
    setTouched((now) => ({ ...now, ...next }));
    setSaid("");
  };

  const submit = async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isPending) return;
    if (!fields.name.trim()) {
      setIsNameMissing(true);
      nameField.current?.focus();
      return;
    }
    const change = changeOf(card, fields);
    if (!Object.keys(change).length) {
      setSaid("unchanged");
      return;
    }
    setIsPending(true);
    setError(null);
    const sent = fields;
    try {
      const saved = await own.change(card.id, change);
      setTouched((now) => withoutSent(now, sent));
      onSaved(saved);
      setSaid("saved");
    } catch (caught) {
      setError(ownProductErrorOf(caught));
    } finally {
      setIsPending(false);
    }
  };

  return (
    <form className="space-y-4" aria-labelledby={`${id}-heading`} noValidate onSubmit={(event) => void submit(event)}>
      <h3 id={`${id}-heading`} className="font-medium">{t("own.fields")}</h3>
      <FieldGroup>
        <Field data-invalid={isNameMissing || undefined}>
          <FieldLabel htmlFor={`${id}-name`}>{t("own.name")}</FieldLabel>
          <Input ref={nameField} id={`${id}-name`} maxLength={MAX_NAME_CHARS} value={fields.name} aria-required
            aria-invalid={isNameMissing || undefined} aria-describedby={isNameMissing ? `${id}-name-error` : undefined}
            onChange={(event) => {
              edit({ name: event.target.value });
              setIsNameMissing(false);
            }} />
          {isNameMissing ? <FieldError id={`${id}-name-error`}>{t("own.nameMissing")}</FieldError> : null}
        </Field>
        <Field>
          <FieldLabel htmlFor={`${id}-code`}>{t("own.code")}</FieldLabel>
          <Input id={`${id}-code`} maxLength={MAX_CODE_CHARS} value={fields.code} aria-describedby={`${id}-code-hint`}
            onChange={(event) => edit({ code: event.target.value })} />
          <FieldDescription id={`${id}-code-hint`}>{t("own.codeHint")}</FieldDescription>
        </Field>
        <Field>
          <FieldLabel htmlFor={`${id}-description`}>{t("own.descriptionField")}</FieldLabel>
          <Textarea id={`${id}-description`} maxLength={MAX_DESCRIPTION_CHARS} rows={4} value={fields.description}
            aria-describedby={`${id}-description-hint`} onChange={(event) => edit({ description: event.target.value })} />
          <FieldDescription id={`${id}-description-hint`}>{t("own.descriptionHint", { max: MAX_DESCRIPTION_CHARS })}</FieldDescription>
        </Field>
        <Field>
          <FieldLabel htmlFor={`${id}-category`}>{t("own.category")}</FieldLabel>
          {categories ? (
            <FormSelect<string | null> id={`${id}-category`} items={categories} value={fields.category}
              aria-describedby={`${id}-category-hint`} onValueChange={(category) => edit({ category })} />
          ) : <Input id={`${id}-category`} readOnly value={card.category?.name ?? t("own.noCategory")} />}
          <FieldDescription id={`${id}-category-hint`}>{t("own.categoryHint")}</FieldDescription>
        </Field>
        <Field>
          <FieldLabel htmlFor={`${id}-cover`}>{t("own.cover")}</FieldLabel>
          <FormSelect<number | null> id={`${id}-cover`} items={coverItems} value={fields.coverModelId}
            aria-describedby={`${id}-cover-hint`} onValueChange={(coverModelId) => edit({ coverModelId })} />
          <FieldDescription id={`${id}-cover-hint`}>{t("own.coverHint")}</FieldDescription>
        </Field>
      </FieldGroup>
      {error ? <ErrorNote error={error} /> : null}
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={isPending} focusableWhenDisabled>{isPending ? t("own.saving") : t("own.save")}</Button>
        <span role="status" className="text-sm text-muted-foreground">
          {said === "saved" ? t("own.saved") : said === "unchanged" ? t("own.nothingChanged") : ""}
        </span>
      </div>
    </form>
  );
}
