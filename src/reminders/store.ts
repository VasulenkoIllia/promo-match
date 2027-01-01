// The reminders of an invoice not paid in time (stage 10, step 7, docs/integrations.md, «Нагадування про оплату»): each asks for
// what is left of the invoice on its day, and each next one follows the one before it. One given never changes, whatever
// is paid afterwards.
import { GIVE_TIMEOUT_MS, type Tx } from "../documents/approved.js";
import { today } from "../documents/days.js";
import { DocumentConflict, DocumentNotFound } from "../documents/errors.js";
import type { DocumentFile } from "../documents/issue-routes.js";
import { missingForInvoice, SELLER_SELECT } from "../documents/parties.js";
import type { Prisma, PrismaClient } from "../generated/prisma/client.js";
import type { InvoiceContent } from "../invoices/content.js";
import { balanceOf, isOverdue } from "../invoices/payments.js";
import { lockInvoice, type OrderInvoices, readInvoices } from "../invoices/store.js";
import { nextLevel, type ReminderContent, reminderNumber } from "./content.js";
import { renderReminder } from "./pdf.js";
import type { ReminderBody } from "./request.js";

const SETTINGS_ID = 1;

export interface RemindersService {
  // Both, DocumentNotFound: no such invoice; DocumentConflict: it is not overdue, the level or what is left is not as the user
  // has seen it, or something the reminder needs is missing. The same PDF without a number
  preview(invoiceId: number, seen: ReminderBody, userId: number): Promise<Buffer>;
  // With the invoices of the order after it
  issue(invoiceId: number, seen: ReminderBody, userId: number): Promise<{ id: number; number: string; state: OrderInvoices }>;
  file(id: number): Promise<DocumentFile | null>;
}

async function readContent(db: Tx, invoiceId: number, seen: ReminderBody, userId: number): Promise<ReminderContent> {
  const invoice = await db.invoice.findUnique({
    where: { id: invoiceId },
    select: { number: true, dueOn: true, gross: true, content: true, payments: { select: { amount: true } }, _count: { select: { reminders: true } } },
  });
  if (!invoice) throw new DocumentNotFound("no such invoice");
  const balance = balanceOf(invoice.gross, invoice.payments.map(({ amount }) => amount));
  const level = nextLevel(invoice._count.reminders, isOverdue(balance, invoice.dueOn, today()));
  if (level === null) throw new DocumentConflict("not-overdue", "nothing of the invoice is overdue, or it has every reminder");
  // The same request sent again asks for a level given already
  if (seen.level !== level || seen.left !== balance.left) throw new DocumentConflict("changed", "read the invoice again");
  const seller = await db.documentSettings.findUniqueOrThrow({ where: { id: SETTINGS_ID }, select: SELLER_SELECT });
  const manager = (await db.userProfile.findUnique({ where: { userId }, select: { name: true } }))?.name ?? null;
  const missing = missingForInvoice(seller, manager);
  if (missing.length || manager === null) throw new DocumentConflict("missing", missing.join(", "));
  // Written by the app alone, in this shape, whatever the kind of the invoice
  const { client, clientNumber } = invoice.content as unknown as Pick<InvoiceContent, "client" | "clientNumber">;
  return { seller, manager, client, clientNumber, invoiceNumber: invoice.number, level, gross: invoice.gross.toFixed(2), paid: balance.paid, left: balance.left };
}

export function createRemindersService(db: PrismaClient): RemindersService {
  return {
    async preview(invoiceId, seen, userId) {
      return renderReminder({ number: null, issuedOn: today(), content: await readContent(db, invoiceId, seen, userId) });
    },

    // Under the lock the payments of the invoice are written under: what it asks for is what is left
    issue: (invoiceId, seen, userId) => db.$transaction(async (tx) => {
      const orderId = await lockInvoice(tx, invoiceId);
      const content = await readContent(tx, invoiceId, seen, userId);
      const number = reminderNumber(content.invoiceNumber, content.level);
      const issuedOn = today();
      const pdf = await renderReminder({ number, issuedOn, content });
      const { id } = await tx.paymentReminder.create({
        data: {
          invoiceId, level: content.level, number, issuedOn: new Date(issuedOn), content: content as unknown as Prisma.InputJsonObject, pdf: new Uint8Array(pdf),
        },
        select: { id: true },
      });
      return { id, number, state: await readInvoices(tx, orderId) };
    }, { timeout: GIVE_TIMEOUT_MS }),

    async file(id) {
      const row = await db.paymentReminder.findUnique({ where: { id }, select: { number: true, pdf: true } });
      return row && { number: row.number, pdf: Buffer.from(row.pdf) };
    },
  };
}
