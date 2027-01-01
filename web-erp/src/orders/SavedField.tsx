import { type ChangeEvent, type ReactNode, useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { announce } from "@/lib/announce";
import { holdUnsavedChanges } from "@/lib/page-reload";
import type { ErrorText } from "@/core/text";
import { useWords } from "@/core/words";

interface SavedFieldProps<T> {
  label: string;
  // As the order has it, in the language's own numbers
  value: string;
  // undefined: not a value the field takes
  parse: (text: string) => T | undefined;
  invalidText: string;
  // Settles once the answer is on screen; throws the call's error
  onSave: (value: T) => Promise<void>;
  errorOf: (error: unknown) => ErrorText;
  hint?: ReactNode;
  className?: string;
  // A text of several lines, that many of them to start with: Enter starts a line there, and leaving the field saves
  rows?: number;
  inputMode?: "decimal" | "text" | "url";
  maxLength?: number;
  // Called once the field has refused what is typed in it, or its save has failed; what it gives back, once that is over.
  // A function that stays the same
  onRefused?: () => () => void;
}

// Held from the first key to the save, so leaving the page asks (LeaveGuard.tsx). In a ref: whoever waits for the save
// looks at it before the next render
function useUnsavedHold(isNothingTyped: boolean) {
  const held = useRef<(() => void) | null>(null);
  const hold = useCallback(() => {
    held.current ??= holdUnsavedChanges();
  }, []);
  const release = useCallback(() => {
    held.current?.();
    held.current = null;
  }, []);
  useEffect(() => {
    if (isNothingTyped) release();
  }, [isNothingTyped, release]);
  useEffect(() => release, [release]);
  return { hold, release };
}

// Before the next press is handled: a button may ask whether a field is refused
function useRefusedReport(isRefused: boolean, onRefused?: () => () => void) {
  useLayoutEffect(() => (isRefused ? onRefused?.() : undefined), [isRefused, onRefused]);
}

// A number or a text of an order saved as the person leaves the field or presses Enter, so the sums follow at once. While
// nothing is typed it shows the order's own value; a value refused stays as typed, with the reason under it.
export function SavedField<T>({
  label, value, parse, invalidText, onSave, errorOf, hint, className, rows, inputMode = "decimal", maxLength, onRefused,
}: SavedFieldProps<T>) {
  const words = useWords();
  const id = useId();
  // null: nothing typed since the last save
  const [draft, setDraft] = useState<string | null>(null);
  const [isInvalid, setIsInvalid] = useState(false);
  const [error, setError] = useState<ErrorText | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const { hold, release } = useUnsavedHold(draft === null);
  const typed = useRef<string | null>(null);
  // What is being sent, and what the server did not take; null: nothing
  const sending = useRef<string | null>(null);
  const failed = useRef<string | null>(null);
  const input = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null);
  const setInput = useCallback((element: HTMLInputElement | HTMLTextAreaElement | null) => {
    input.current = element;
  }, []);
  const note = isInvalid ? invalidText : error?.message(words);
  const isNumber = inputMode === "decimal";
  useRefusedReport(isInvalid || error !== null, onRefused);

  // The order got another value by another way (the price list's button, the markup against the price): what failed here
  // before it is out of date
  const [shownValue, setShownValue] = useState(value);
  if (shownValue !== value) {
    setShownValue(value);
    // A text is the person's own work, not a figure the order has a newer one of
    if (error && isNumber) {
      setDraft(null);
      setError(null);
    }
  }

  // The answer of the field before may bring a new value here with the focus already in: selected as Tab had it, or the
  // next key would be added to its end, a price of 4 becoming one of 1.6704. Not a text, which the next key would erase
  useLayoutEffect(() => {
    if (isNumber && draft === null && input.current === document.activeElement) input.current?.select();
  }, [draft, value, isNumber]);

  const save = async (isAsked: boolean) => {
    // Enter and then leaving the field is one save
    if (draft === null || draft === sending.current) return;
    // A number that failed goes again when the person asks, not as they pass through: the order may have a newer value
    if (!isAsked && isNumber && draft === failed.current) return;
    // With a save going on the order's value is about to change, so the draft is sent whatever it is
    if (sending.current === null && draft.trim() === value) {
      setDraft(null);
      setIsInvalid(false);
      setError(null);
      return;
    }
    const parsed = parse(draft);
    setIsInvalid(parsed === undefined);
    if (parsed === undefined) return;
    sending.current = draft;
    setError(null);
    setIsSaving(true);
    try {
      await onSave(parsed);
      // What was typed meanwhile stays, for its own save
      setDraft((now) => (now === draft ? null : now));
      if (typed.current === draft) release();
      if (sending.current === draft) setError(null);
      announce(words.t("orders.quantities.saved"));
    } catch (caught) {
      // One the person has already typed over says nothing of what stands in the field now
      if (typed.current !== draft) return;
      failed.current = draft;
      setError(errorOf(caught));
    } finally {
      if (sending.current === draft) {
        sending.current = null;
        setIsSaving(false);
      }
    }
  };

  const control = {
    ref: setInput, id, maxLength, value: draft ?? value, "aria-invalid": note ? true : undefined, "aria-busy": isSaving || undefined,
    "aria-describedby": note || hint ? `${id}-note` : undefined,
    onChange: (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      typed.current = event.target.value;
      failed.current = null;
      hold();
      setDraft(event.target.value);
      setIsInvalid(false);
      setError(null);
    },
    onBlur: () => void save(false),
  };
  return (
    <Field data-invalid={note ? true : undefined} className={className}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      {rows === undefined ? (
        <Input {...control} inputMode={inputMode} autoComplete="off" onKeyDown={(event) => {
          if (event.key === "Enter") void save(true);
        }} />
      ) : <Textarea {...control} rows={rows} />}
      {note ? <FieldError id={`${id}-note`}>{note}</FieldError> : hint ? <FieldDescription id={`${id}-note`}>{hint}</FieldDescription> : null}
    </Field>
  );
}
