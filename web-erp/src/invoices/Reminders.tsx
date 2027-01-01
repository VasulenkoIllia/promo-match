import { useEffect, useRef, useState } from "react";
import { announce } from "@/lib/announce";
import { type InvoiceHead, type OrderInvoices, reminderPdfUrl } from "@/core/invoices-api";
import { reminderErrorOf, reminderName } from "@/core/invoices-text";
import { moneyText } from "@/core/orders-text";
import type { ErrorText } from "@/core/text";
import { dayText, useWords } from "@/core/words";
import { giveReminder, previewReminder } from "@/app/api";
import { ErrorNote } from "@/app/ErrorNote";
import { DocumentActions } from "@/documents/DocumentActions";
import { GivenLine } from "@/documents/GivenCard";

interface RemindersProps {
  invoice: InvoiceHead;
  // What the order's invoices are after one is given
  onGiven: (after: OrderInvoices) => void;
  // The invoice may not be what is on screen
  onFailed: () => void;
}

// The reminders given of an invoice not paid in time, and the next one while something of it is overdue
export function Reminders({ invoice, onGiven, onFailed }: RemindersProps) {
  const words = useWords();
  const { t } = words;
  const { id, number, dueOn, left, isOverdue, reminders, nextReminder } = invoice;
  const section = useRef<HTMLElement>(null);
  // Why the last one was refused. Kept here: the buttons, and their own error with them, go once nothing is overdue
  const [refusal, setRefusal] = useState<ErrorText | null>(null);
  const isLeftWithRefusal = refusal !== null && nextReminder === null;
  useEffect(() => {
    // The button pressed is gone: only then is the focus nowhere
    if (isLeftWithRefusal && document.activeElement === document.body) section.current?.focus();
  }, [isLeftWithRefusal]);
  if (!isOverdue && !reminders.length && !isLeftWithRefusal) return null;
  const next = nextReminder === null ? null : { level: nextReminder, name: reminderName(words, nextReminder), number: `${number}-${nextReminder}` };
  return (
    <section ref={section} tabIndex={-1} aria-label={t("invoices.reminders.titleOf", { number })} className="w-full space-y-3 pt-2 outline-none">
      <h3 className="font-medium">{t("invoices.reminders.title")}</h3>
      {reminders.length ? (
        <ul className="divide-y">
          {reminders.map((reminder) => (
            <GivenLine key={reminder.id} number={reminder.number} href={reminderPdfUrl(reminder.id)} label={t("invoices.list.open", { number: reminder.number })}
              note={t("invoices.reminders.given", { name: reminderName(words, reminder.level), issued: dayText(words, reminder.issuedOn) })} />
          ))}
        </ul>
      ) : null}
      {isOverdue ? <p className="text-muted-foreground">{t("invoices.reminders.overdue", { due: dayText(words, dueOn), left: moneyText(words, left) })}</p> : null}
      {isLeftWithRefusal ? <ErrorNote error={refusal} /> : null}
      {next === null ? null : (
        <DocumentActions isOff={false} errorOf={reminderErrorOf}
          labels={{ preview: t("invoices.reminders.previewOf", { name: next.name, invoice: number }), give: t("invoices.reminders.giveOf", { name: next.name, invoice: number }) }}
          onFailed={(error) => {
            setRefusal(error);
            onFailed();
          }}
          preview={() => {
            setRefusal(null);
            return previewReminder(id, { level: next.level, left });
          }}
          give={async () => {
            setRefusal(null);
            onGiven(await giveReminder(id, { level: next.level, left }));
            announce(t("invoices.terms.given", { number: next.number }));
          }}
          words={{
            give: t("invoices.reminders.give", { name: next.name }), title: t("invoices.reminders.giveTitle", { name: next.name }),
            text: t("invoices.reminders.giveText", { invoice: number, left: moneyText(words, left), number: next.number }),
          }} />
      )}
    </section>
  );
}
