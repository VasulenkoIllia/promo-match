import { useId, useState } from "react";
import { MAX_PAYMENT_DAYS } from "@/core/invoices-api";
import { deliveryDays, isDayWithin, typedPaymentDays } from "@/core/invoices-text";
import { useWords } from "@/core/words";
import { NotSent } from "@/documents/DocumentActions";

interface StartDays {
  // Of the invoice
  issuedOn: string;
  // "": the person has to name it
  deliveredOn: string;
  paymentDays: number;
}

// When the goods come and when to pay: as the draft has them until the person types another
export function useInvoiceDays({ issuedOn, deliveredOn, paymentDays }: StartDays) {
  const { t } = useWords();
  const id = useId();
  // null: as the draft has it
  const [typedDay, setTypedDay] = useState<string | null>(null);
  const [typedDays, setTypedDays] = useState<string | null>(null);
  // The person has pressed on with the day as it is: a day typed in part says nothing of itself
  const [isDayAsked, setIsDayAsked] = useState(false);
  const day = typedDay ?? deliveredOn;
  const days = typedDays ?? String(paymentDays);
  const range = deliveryDays(issuedOn);
  const isDayRight = isDayWithin(day, range);
  const wholeDays = typedPaymentDays(days);
  return {
    day: {
      id: `${id}-day`, value: day, onChange: setTypedDay, required: true, ...range,
      // Nothing is wrong with a field nobody has filled in yet
      error: isDayRight || (typedDay === null && !isDayAsked) ? null : t("invoices.invalid.deliveredOn"),
    },
    days: { id: `${id}-days`, value: days, onChange: setTypedDays, error: wholeDays === null ? t("invoices.invalid.paymentDays", { max: MAX_PAYMENT_DAYS }) : null },
    // For the request, on a press of a button. NotSent: one of the two is not right
    read: (): { deliveredOn: string; paymentDays: number } => {
      if (!isDayRight) {
        setIsDayAsked(true);
        throw new NotSent((words) => words.t("invoices.invalid.deliveredOn"));
      }
      if (wholeDays === null) throw new NotSent((words) => words.t("invoices.invalid.paymentDays", { max: MAX_PAYMENT_DAYS }));
      return { deliveredOn: day, paymentDays: wholeDays };
    },
  };
}
