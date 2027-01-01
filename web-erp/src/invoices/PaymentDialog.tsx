import { type RefObject, type SubmitEvent, useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { announce } from "@/lib/announce";
import { type InvoiceHead, MAX_PAYMENT_NOTE_CHARS, type OrderInvoices, type Payment, type PaymentFields } from "@/core/invoices-api";
import { documentDay, isDayWithin, paymentDayRange, paymentErrorOf, typedAmount } from "@/core/invoices-text";
import { CENT_DECIMALS, decimalFieldText } from "@/core/orders-form";
import { moneyText } from "@/core/orders-text";
import type { ErrorText } from "@/core/text";
import { dayText, useWords } from "@/core/words";
import { addPayment, changePayment, removePayment } from "@/app/api";
import { ErrorNote } from "@/app/ErrorNote";
import { TextField } from "@/app/TextField";
import { useFinalFocus } from "@/app/use-final-focus";
import { type RunChange, useOrderAction } from "@/orders/use-order-changes";

interface PaymentFormProps {
  start: { amount: string; paidOn: string; note: string };
  isPending: boolean;
  error: ErrorText | null;
  save: (payment: PaymentFields) => void;
}

function PaymentForm({ start, isPending, error, save }: PaymentFormProps) {
  const { t } = useWords();
  const id = useId();
  const [fields, setFields] = useState(start);
  const [isChecked, setIsChecked] = useState(false);
  const set = (key: keyof typeof start) => (value: string) => setFields((now) => ({ ...now, [key]: value }));
  const amount = typedAmount(fields.amount);
  const range = paymentDayRange(documentDay());
  const isDayWrong = !isDayWithin(fields.paidOn, range);
  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    setIsChecked(true);
    if (amount === null || isDayWrong) document.getElementById(`${id}-${amount === null ? "amount" : "day"}`)?.focus();
    else save({ amount, paidOn: fields.paidOn, note: fields.note.trim() || null });
  };
  return (
    <form className="contents" noValidate onSubmit={submit}>
      <div className="space-y-4">
        <TextField id={`${id}-amount`} label={t("invoices.payments.amount")} inputMode="decimal" autoComplete="off" readOnly={isPending} value={fields.amount}
          error={isChecked && amount === null ? t("invoices.invalid.amount") : null} onChange={set("amount")} />
        <TextField id={`${id}-day`} label={t("invoices.payments.paidOn")} type="date" {...range} readOnly={isPending} value={fields.paidOn}
          error={isChecked && isDayWrong ? t("invoices.invalid.paidOn") : null} onChange={set("paidOn")} />
        <TextField id={`${id}-note`} label={t("invoices.payments.note")} hint={t("invoices.payments.noteHint")} autoComplete="off" readOnly={isPending}
          maxLength={MAX_PAYMENT_NOTE_CHARS} value={fields.note} onChange={set("note")} />
      </div>
      {error ? <ErrorNote error={error} /> : null}
      <DialogFooter>
        <DialogClose render={<Button variant="outline" disabled={isPending} focusableWhenDisabled />}>{t("invoices.payments.cancel")}</DialogClose>
        <Button type="submit" disabled={isPending} focusableWhenDisabled>{t(isPending ? "invoices.payments.saving" : "invoices.payments.save")}</Button>
      </DialogFooter>
    </form>
  );
}

// What the dialog was opened for, and the payments as they were then. They stay as they were while it is open: a save sent
// again after its answer was lost is refused, and not written twice, for all that the list behind the dialog was read anew
export type OpenedPayment = { kind: "add"; paid: string } | { kind: "change" | "remove"; payment: Payment };

interface PaymentDialogProps {
  invoice: InvoiceHead;
  run: RunChange<OrderInvoices>;
  opened: OpenedPayment;
  isOpen: boolean;
  onClose: () => void;
  // Where the focus goes when the button pressed is gone with its payment
  fallbackFocus: RefObject<HTMLElement | null>;
}

// Writes a payment of an invoice, corrects one or takes it off. One for all its payments, beside the list and not in its
// lines: a payment a colleague has removed meanwhile goes without the dialog that is to say so
export function PaymentDialog({ invoice, run, opened, isOpen, onClose, fallbackFocus }: PaymentDialogProps) {
  const words = useWords();
  const { t, format } = words;
  const { isPending, error, act, clear } = useOrderAction(run, paymentErrorOf);
  const finalFocus = useFinalFocus(isOpen, fallbackFocus);
  const { id, number, left } = invoice;
  const close = () => {
    clear();
    onClose();
  };
  const send = async (change: () => Promise<OrderInvoices>, done: string) => {
    if (!await act(change)) return;
    close();
    announce(done);
  };
  const save = (fields: PaymentFields) =>
    void send(() => (opened.kind === "add" ? addPayment(id, fields, opened.paid) : changePayment(id, opened.payment, fields)), t("invoices.payments.saved"));
  const amountOfField = (amount: string) => decimalFieldText(amount, CENT_DECIMALS, format.locale);
  const startOf = (now: OpenedPayment) => (now.kind === "add"
    // What is left is what comes as often as not
    ? { amount: Number(left) > 0 ? amountOfField(left) : "", paidOn: documentDay(), note: "" }
    : { amount: amountOfField(now.payment.amount), paidOn: now.payment.paidOn, note: now.payment.note ?? "" });
  return (
    <Dialog open={isOpen} onOpenChange={(isNowOpen) => {
      if (!isNowOpen && !isPending) close();
    }}>
      <DialogContent finalFocus={finalFocus}>
        {opened.kind === "remove" ? (
          <>
            <DialogHeader>
              <DialogTitle>{t("invoices.payments.removeTitle")}</DialogTitle>
              <DialogDescription>
                {t("invoices.payments.removeText", { sum: moneyText(words, opened.payment.amount), day: dayText(words, opened.payment.paidOn), number })}
              </DialogDescription>
            </DialogHeader>
            {error ? <ErrorNote error={error} /> : null}
            <DialogFooter>
              <DialogClose render={<Button variant="outline" disabled={isPending} focusableWhenDisabled />}>{t("invoices.payments.keep")}</DialogClose>
              <Button variant="destructive" disabled={isPending} focusableWhenDisabled
                onClick={() => void send(() => removePayment(id, opened.payment), t("invoices.payments.removed"))}>{t("invoices.payments.remove")}</Button>
            </DialogFooter>
          </>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>{t(opened.kind === "add" ? "invoices.payments.addTitle" : "invoices.payments.changeTitle")}</DialogTitle>
              <DialogDescription>{t("invoices.payments.about", { number, left: moneyText(words, left) })}</DialogDescription>
            </DialogHeader>
            <PaymentForm start={startOf(opened)} isPending={isPending} error={error} save={save} />
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
