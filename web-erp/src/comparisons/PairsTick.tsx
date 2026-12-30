import { type ReactNode, useId } from "react";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldContent, FieldDescription, FieldLabel } from "@/components/ui/field";

interface PairsTickProps {
  isTicked: boolean;
  label: string;
  hint?: string;
  isDisabled?: boolean;
  onTick: (isTicked: boolean, place: string) => void;
  // Under it, by its place
  noteOf?: (place: string) => ReactNode;
}

// Whether a product stands with the same one at the competitors and its supplier
export function PairsTick({ isTicked, label, hint, isDisabled = false, onTick, noteOf }: PairsTickProps) {
  const id = useId();
  return (
    <Field orientation="horizontal" className="pointer-coarse:min-h-touch">
      <Checkbox id={id} checked={isTicked} disabled={isDisabled} aria-describedby={hint ? `${id}-hint` : undefined} onCheckedChange={(checked) => onTick(checked, id)} />
      <FieldContent>
        <FieldLabel htmlFor={id}>{label}</FieldLabel>
        {hint ? <FieldDescription id={`${id}-hint`}>{hint}</FieldDescription> : null}
        {noteOf?.(id)}
      </FieldContent>
    </Field>
  );
}
