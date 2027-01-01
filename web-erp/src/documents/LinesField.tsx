import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Textarea } from "@/components/ui/textarea";
import { MAX_DELIVERY_ADDRESS_CHARS, MAX_DELIVERY_ADDRESS_LINES } from "@/core/confirmations-api";
import { addressTooLong, isAddressTooLong } from "@/core/confirmations-text";
import { useWords } from "@/core/words";

interface LinesFieldProps {
  id: string;
  label: string;
  hint: string;
  // Shown in place of the hint
  error?: string | null;
  value: string;
  maxLength: number;
  onChange: (value: string) => void;
}

// A text of several lines that goes into a document
export function LinesField({ id, label, hint, error, value, maxLength, onChange }: LinesFieldProps) {
  return (
    <Field className="max-w-xl" data-invalid={error ? true : undefined}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Textarea id={id} rows={3} value={value} maxLength={maxLength} autoComplete="off" aria-invalid={error ? true : undefined} aria-describedby={`${id}-note`}
        onChange={(event) => onChange(event.target.value)} />
      {error ? <FieldError id={`${id}-note`}>{error}</FieldError> : <FieldDescription id={`${id}-note`}>{hint}</FieldDescription>}
    </Field>
  );
}

// Where the goods go, the same in every document that names it
export function DeliveryAddressField({ id, value, onChange }: Pick<LinesFieldProps, "id" | "value" | "onChange">) {
  const words = useWords();
  const { t } = words;
  return (
    <LinesField id={id} label={t("confirmations.terms.deliveryAddress")} hint={t("confirmations.terms.deliveryAddressHint", { max: MAX_DELIVERY_ADDRESS_LINES })}
      error={isAddressTooLong(value) ? addressTooLong(words) : null} value={value} maxLength={MAX_DELIVERY_ADDRESS_CHARS} onChange={onChange} />
  );
}
