import { useId, useState } from "react";
import { MAX_PAYMENT_DAYS } from "@/core/invoices-api";
import { deliveryDays, isDayWithin, typedPaymentDays } from "@/core/invoices-text";
import { useWords } from "@/core/words";
import { NotSent } from "@/documents/DocumentActions";

interface StartDays {
  // Of the invoice
  issuedOn: string;
  // "": none is known
  deliveredOn: string;
  // The invoice may go out without the day of the delivery
  isDayOptional: boolean;
  paymentDays: number;
}

// A day typed in part, or one there is not: the field shows it and gives "", as if it were empty
function isDayUnfinished(id: string): boolean {
  const field = document.getElementById(id);
  return field instanceof HTMLInputElement && field.validity.badInput;
}

// When the goods come and when to pay: as the draft has them until the person types another
export function useInvoiceDays({ issuedOn, deliveredOn, isDayOptional, paymentDays }: StartDays) {
  const { t } = useWords();
  const id = useId();
  const dayId = `${id}-day`;
  // null: as the draft has it
  const [typedDay, setTypedDay] = useState<string | null>(null);
  const [typedDays, setTypedDays] = useState<string | null>(null);
  const day = typedDay ?? deliveredOn;
  const days = typedDays ?? String(paymentDays);
  const range = deliveryDays(issuedOn);
  const isDayRight = (isDayOptional && day === "") || isDayWithin(day, range);
  const wholeDays = typedPaymentDays(days);
  return {
    day: { id: dayId, value: day, onChange: setTypedDay, error: isDayRight ? null : t("invoices.invalid.deliveredOn"), ...range },
    days: { id: `${id}-days`, value: days, onChange: setTypedDays, error: wholeDays === null ? t("invoices.invalid.paymentDays", { max: MAX_PAYMENT_DAYS }) : null },
    // For the request. NotSent: one of the two is not right
    read: (): { deliveredOn: string; paymentDays: number } => {
      if (!isDayRight || isDayUnfinished(dayId)) throw new NotSent((words) => words.t("invoices.invalid.deliveredOn"));
      if (wholeDays === null) throw new NotSent((words) => words.t("invoices.invalid.paymentDays", { max: MAX_PAYMENT_DAYS }));
      return { deliveredOn: day, paymentDays: wholeDays };
    },
  };
}
