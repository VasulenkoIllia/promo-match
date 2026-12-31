import type { ComponentProps, ReactNode } from "react";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";

interface TextFieldProps extends Omit<ComponentProps<typeof Input>, "id" | "value" | "onChange"> {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  hint?: ReactNode;
  // What is wrong with the value; shown in place of the hint
  error?: string | null;
}

// One text field of a form that keeps its values in its own state: the label, the input, and under it the hint or what
// is wrong, tied to the input for a screen reader
export function TextField({ id, label, value, onChange, hint, error, className, ...input }: TextFieldProps) {
  return (
    <Field data-invalid={error ? true : undefined} className={className}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Input id={id} value={value} aria-invalid={error ? true : undefined} aria-describedby={error || hint ? `${id}-note` : undefined}
        onChange={(event) => onChange(event.target.value)} {...input} />
      {error ? <FieldError id={`${id}-note`}>{error}</FieldError>
        : hint ? <FieldDescription id={`${id}-note`}>{hint}</FieldDescription> : null}
    </Field>
  );
}
