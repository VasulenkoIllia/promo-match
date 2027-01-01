import { useCallback, useRef, useState } from "react";
import { Link } from "react-router";
import { Button, buttonVariants } from "@/components/ui/button";
import { type InvoiceHead, invoicePdfUrl, type OrderInvoices, type Payment } from "@/core/invoices-api";
import { invoiceBadge, invoiceErrorOf, invoiceNote } from "@/core/invoices-text";
import { moneyText } from "@/core/orders-text";
import { dayText, useWords } from "@/core/words";
import { invoicePath, prepaymentPath } from "@/app/Shell";
import type { Loaded } from "@/app/use-load";
import { GivenCard, GivenLine } from "@/documents/GivenCard";
import { type OpenedPayment, PaymentDialog } from "@/invoices/PaymentDialog";
import { Reminders } from "@/invoices/Reminders";
import type { RunChange } from "@/orders/use-order-changes";

function PaymentLine({ payment, open }: { payment: Payment; open: (kind: "change" | "remove") => void }) {
  const words = useWords();
  const { t } = words;
  const { amount, paidOn, note } = payment;
  const named = { sum: moneyText(words, amount), day: dayText(words, paidOn) };
  const button = { type: "button", size: "sm", variant: "ghost", className: "relative touch-target", "aria-haspopup": "dialog" } as const;
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2">
      <div className="min-w-0">
        <p className="tabular-nums">{named.day}: <span className="font-medium">{named.sum}</span></p>
        {note === null ? null : <p className="break-words text-muted-foreground">{note}</p>}
      </div>
      <div className="flex gap-1">
        <Button {...button} aria-label={t("invoices.payments.changeOf", named)} onClick={() => open("change")}>{t("invoices.payments.change")}</Button>
        <Button {...button} aria-label={t("invoices.payments.removeOf", named)} onClick={() => open("remove")}>{t("invoices.payments.remove")}</Button>
      </div>
    </li>
  );
}

interface PaymentsProps {
  invoice: InvoiceHead;
  run: RunChange<OrderInvoices>;
}

// What came for an invoice and what is still to come
function Payments({ invoice, run }: PaymentsProps) {
  const words = useWords();
  const { t } = words;
  const { number, paid, left, overpaid, state, payments } = invoice;
  // What the dialog shows stays while it closes
  const [opened, setOpened] = useState<OpenedPayment>({ kind: "add", paid });
  const [isOpen, setIsOpen] = useState(false);
  const addButton = useRef<HTMLButtonElement>(null);
  const open = (next: OpenedPayment) => {
    setOpened(next);
    setIsOpen(true);
  };
  const lines = [
    { label: t("invoices.payments.paid"), value: paid },
    state === "overpaid" ? { label: t("invoices.payments.overpaid"), value: overpaid } : { label: t("invoices.payments.left"), value: left },
  ];
  return (
    <section aria-label={t("invoices.payments.titleOf", { number })} className="w-full space-y-3 pt-2">
      <h3 className="font-medium">{t("invoices.payments.title")}</h3>
      {payments.length
        ? <ul className="divide-y">{payments.map((payment) => <PaymentLine key={payment.id} payment={payment} open={(kind) => open({ kind, payment })} />)}</ul>
        : <p className="text-muted-foreground">{t("invoices.payments.empty")}</p>}
      <dl className="max-w-sm space-y-2">
        {lines.map(({ label, value }) => (
          <div key={label} className="flex justify-between gap-4 last:font-medium">
            <dt>{label}</dt>
            <dd className="text-right tabular-nums">{moneyText(words, value)}</dd>
          </div>
        ))}
      </dl>
      <Button ref={addButton} type="button" variant="outline" aria-haspopup="dialog" aria-label={t("invoices.payments.addOf", { number })}
        onClick={() => open({ kind: "add", paid })}>{t("invoices.payments.add")}</Button>
      <PaymentDialog invoice={invoice} run={run} opened={opened} isOpen={isOpen} onClose={() => setIsOpen(false)} fallbackFocus={addButton} />
    </section>
  );
}

// How to make the next one, the one before the delivery first, or why there is none yet
function NextInvoice({ orderId, given: { invoices, isReady, isPrepaymentReady } }: { orderId: number; given: OrderInvoices }) {
  const { t } = useWords();
  const isPrepaid = invoices.length > 0;
  if (invoices.some(({ kind }) => kind !== "prepayment")) return null;
  const link = buttonVariants({ variant: "outline" });
  return (
    <>
      {isReady ? null : <p className="text-muted-foreground">{t(isPrepaid || isPrepaymentReady ? "invoices.list.needsNote" : "invoices.list.needsConfirmation")}</p>}
      {isReady || isPrepaymentReady ? (
        <div className="flex flex-wrap gap-3">
          {isPrepaymentReady ? <Link to={prepaymentPath(orderId)} className={link}>{t("invoices.prepayment.prepare")}</Link> : null}
          {isReady ? <Link to={invoicePath(orderId)} className={link}>{t(isPrepaid ? "invoices.list.prepareFinal" : "invoices.list.prepare")}</Link> : null}
        </div>
      ) : null}
    </>
  );
}

function outdatedText({ invoices: [newest], isOutdated }: OrderInvoices): "outdated" | "outdatedPrepayment" | null {
  if (!isOutdated) return null;
  return newest?.kind === "prepayment" ? "outdatedPrepayment" : "outdated";
}

interface InvoicesCardProps {
  orderId: number;
  loaded: Loaded<OrderInvoices>;
}

// The invoices of an order, each as the PDF the client has, with the payments and the reminders of it, and how to make the
// next
export function InvoicesCard({ orderId, loaded }: InvoicesCardProps) {
  const words = useWords();
  const { t } = words;
  const { replace, recheck } = loaded;
  const run = useCallback<RunChange<OrderInvoices>>(async (change) => {
    try {
      replace(await change());
    } catch (error) {
      // It may have been done with only the answer lost
      void recheck();
      throw error;
    }
  }, [replace, recheck]);
  return (
    <GivenCard
      loaded={loaded}
      errorOf={invoiceErrorOf}
      words={{ title: t("invoices.list.title"), loading: t("invoices.list.loading"), empty: t("invoices.list.empty") }}
      warningOf={(given) => {
        const key = outdatedText(given);
        return key && t(`invoices.list.${key}`);
      }}
      linesOf={({ invoices }) => invoices.map((invoice) => (
        <GivenLine key={invoice.id} number={invoice.number} href={invoicePdfUrl(invoice.id)} label={t("invoices.list.open", { number: invoice.number })}
          badge={invoiceBadge(words, invoice)}
          note={invoiceNote(words, invoice)}
          aside={t("invoices.list.gross", { sum: moneyText(words, invoice.gross) })}>
          <Payments invoice={invoice} run={run} />
          <Reminders invoice={invoice} onGiven={replace} onFailed={() => void recheck()} />
        </GivenLine>
      ))}
    >
      {(given) => <NextInvoice orderId={orderId} given={given} />}
    </GivenCard>
  );
}
