// The invoices of an order and the payments of them (stage 10, steps 5 and 6, docs/integrations.md, «Рахунки й оплати»;
// owner's decisions 2027-01-01). One after the delivery, only with a delivery note of what is approved: where the client was
// asked for a part before (src/invoices/prepayment.ts), it takes off what was asked for, paid or not. An invoice given never
// changes and, for now, is never cancelled or replaced. The payments are written by hand, several an invoice, and more than
// it asks for too.
import { type Approved, checkOrder, giveDocument, isSameOrdered, MAX_GIVEN, type Ordered, readApproved, readyManager, type Tx } from "../documents/approved.js";
import { dayAfter, today } from "../documents/days.js";
import { DocumentConflict, DocumentNotFound } from "../documents/errors.js";
import type { GivingService, IssueService } from "../documents/issue-routes.js";
import { takeNumber } from "../documents/numbering.js";
import type { Sum } from "../documents/paper.js";
import { missingForInvoice } from "../documents/parties.js";
import { newestConfirmation } from "../delivery-notes/store.js";
import { Prisma, type PrismaClient } from "../generated/prisma/client.js";
import type { InvoiceKind } from "../generated/prisma/enums.js";
import { deductedOrder, deductionFault, type GivenPrepayment, invoiceContent, type PrepaymentContent } from "./content.js";
import { commonDraft, type CommonDraft, type MakeInvoice, readInvoiceDefaults } from "./making.js";
import { nextLevel } from "../reminders/content.js";
import { type Balance, balanceOf, isOverdue } from "./payments.js";
import { renderInvoice } from "./pdf.js";
import { makePrepayment, type PrepaymentDraft, prepaymentDraft } from "./prepayment.js";
import type { InvoiceTerms, PaymentBody, PaymentParams, PrepaymentTerms } from "./request.js";

const CENT_PLACES = 2;
// Of one invoice, all on screen; more than anyone writes
const MAX_PAYMENTS = 100;

export interface Payment extends PaymentBody {
  id: number;
  // When it was written or changed last: what a change of it is asked for with
  version: string;
}

// One given of an invoice not paid in time
export interface ReminderHead {
  id: number;
  // 1: «Zahlungserinnerung», 2: «Mahnung 1» and so on
  level: number;
  number: string;
  // YYYY-MM-DD
  issuedOn: string;
}

export interface InvoiceHead extends Balance {
  id: number;
  kind: InvoiceKind;
  number: string;
  // YYYY-MM-DD, both
  issuedOn: string;
  // The last day to pay it
  dueOn: string;
  // The one it names, of what it asks for
  confirmationNumber: string;
  // null: it was given before the delivery
  deliveryNoteNumber: string | null;
  // Of the sum of the order; null: it was given after the delivery
  percent: number | null;
  // The number of the one before the delivery it takes off; null: none
  prepaymentNumber: string | null;
  // What the client is to pay of this one, with VAT
  gross: string;
  // By the day, the newest last
  payments: Payment[];
  isOverdue: boolean;
  // The first one first
  reminders: ReminderHead[];
  // The level of the one that can be given now; null: none can
  nextReminder: number | null;
}

export interface OrderInvoices {
  // The newest first: one after the delivery and one before it at the most
  invoices: InvoiceHead[];
  // The newest is not of what is approved now
  isOutdated: boolean;
  // A delivery note of what is approved now is given and no invoice after the delivery yet, so it can be
  isReady: boolean;
  // A confirmation of what is approved now is given and no invoice of any kind yet, so the one before the delivery can be
  isPrepaymentReady: boolean;
}

// What the invoice after the delivery takes off, and how it is paid so far
export interface DraftPrepayment extends Balance {
  number: string;
  percent: number;
  sum: Sum;
}

// The invoice after the delivery, as it would go out now
export interface InvoiceDraft extends CommonDraft, InvoiceTerms {
  deliveryNoteNumber: string;
  // null: the client was asked for nothing before
  prepayment: DraftPrepayment | null;
  // What is to be paid of it: the sum, less the prepayment
  left: Sum;
}

// Of the invoice before the delivery. DocumentConflict: what is approved has no confirmation, the order has an invoice
// already, something is missing, or the approval is not of the version asked for; DocumentInputError: the percent asked for
// comes to nothing
export interface PrepaymentService extends GivingService<PrepaymentTerms, InvoiceHead> {
  draft(orderId: number, userId: number): Promise<PrepaymentDraft>;
}

// DocumentConflict: what is approved has no delivery note, the order has its invoice, what was asked for before cannot be
// taken off, something is missing, or the approval is not of the version asked for
export interface InvoicesService extends IssueService<InvoiceTerms, InvoiceHead> {
  given(orderId: number): Promise<OrderInvoices>;
  draft(orderId: number, userId: number): Promise<InvoiceDraft>;
  prepayment: PrepaymentService;
  // Each of the three, DocumentNotFound: no such invoice, or no such payment of it. They answer with the invoices of the
  // order after the change. paid: what is paid already as the user has seen it, version: of the payment seen;
  // DocumentConflict: it is not so now, or the invoice has no room for another payment
  addPayment(invoiceId: number, payment: PaymentBody, paid: string): Promise<{ paymentId: number; state: OrderInvoices }>;
  changePayment(at: PaymentParams, payment: PaymentBody, version: string): Promise<OrderInvoices>;
  removePayment(at: PaymentParams, version: string): Promise<OrderInvoices>;
}

interface NoteRow extends Ordered {
  id: number;
  number: string;
  issuedOn: string;
  confirmationNumber: string;
}

// The delivery note that holds, with what its confirmation says was ordered; undefined: none is given
async function newestDeliveryNote(db: Tx, orderId: number): Promise<NoteRow | undefined> {
  const [row] = await db.$queryRaw<NoteRow[]>`
    SELECT n.id, n.number, to_char(n.issued_on, 'YYYY-MM-DD') AS "issuedOn", c.number AS "confirmationNumber", c.offer_id AS "offerId",
      jsonb_path_query_array(c.content, '$.products[*].quantity') AS quantities
    FROM delivery_note n JOIN order_confirmation c ON c.id = n.confirmation_id
    WHERE n.order_id = ${orderId} ORDER BY n.id DESC LIMIT 1`;
  return row;
}

interface InvoiceRow extends Ordered, Omit<InvoiceHead, keyof Balance | "payments" | "isOverdue" | "reminders" | "nextReminder"> {}

const dayOf = (date: Date): string => date.toISOString().slice(0, 10);

export async function readInvoices(db: Tx, orderId: number): Promise<OrderInvoices> {
  const approval = await db.offerApproval.findUnique({ where: { orderId }, select: { offerId: true, quantities: true } });
  const confirmation = await newestConfirmation(db, orderId);
  const note = await newestDeliveryNote(db, orderId);
  // The confirmation: its own before the delivery, that of the delivery note after it. Its number is the one the invoice
  // names, which those given before step 6 do not keep
  const rows = await db.$queryRaw<InvoiceRow[]>`
    SELECT i.id, i.kind::text AS kind, i.number, to_char(i.issued_on, 'YYYY-MM-DD') AS "issuedOn", to_char(i.due_on, 'YYYY-MM-DD') AS "dueOn",
      i.gross::text AS gross, COALESCE(i.content ->> 'confirmationNumber', c.number) AS "confirmationNumber", n.number AS "deliveryNoteNumber",
      (i.content ->> 'percent')::integer AS percent, i.content #>> '{prepayment,number}' AS "prepaymentNumber", c.offer_id AS "offerId", jsonb_path_query_array(c.content, '$.products[*].quantity') AS quantities
    FROM invoice i LEFT JOIN delivery_note n ON n.id = i.delivery_note_id JOIN order_confirmation c ON c.id = COALESCE(i.confirmation_id, n.confirmation_id)
    WHERE i.order_id = ${orderId} ORDER BY i.id DESC LIMIT ${MAX_GIVEN}`;
  const payments = await db.invoicePayment.findMany({
    where: { invoice: { orderId } }, orderBy: [{ paidOn: "asc" }, { id: "asc" }],
    select: { id: true, invoiceId: true, amount: true, paidOn: true, note: true, updatedAt: true },
  });
  const reminders = await db.paymentReminder.findMany({
    where: { invoice: { orderId } }, orderBy: { level: "asc" }, select: { id: true, invoiceId: true, level: true, number: true, issuedOn: true },
  });
  const day = today();
  const [newest] = rows;
  const isGivenAfterDelivery = rows.some(({ kind }) => kind !== "prepayment");
  return {
    invoices: rows.map(({ id, kind, number, issuedOn, dueOn, confirmationNumber, deliveryNoteNumber, percent, prepaymentNumber, gross }) => {
      const own = payments.filter(({ invoiceId }) => invoiceId === id);
      const balance = balanceOf(new Prisma.Decimal(gross), own.map(({ amount }) => amount));
      const isLate = isOverdue(balance, new Date(dueOn), day);
      const given = reminders.filter(({ invoiceId }) => invoiceId === id);
      return {
        id, kind, number, issuedOn, dueOn, confirmationNumber, deliveryNoteNumber, percent, prepaymentNumber, gross,
        ...balance, isOverdue: isLate, nextReminder: nextLevel(given.length, isLate),
        reminders: given.map((reminder) => ({ id: reminder.id, level: reminder.level, number: reminder.number, issuedOn: dayOf(reminder.issuedOn) })),
        payments: own.map((payment) => ({
          id: payment.id, version: payment.updatedAt.toISOString(), amount: payment.amount.toFixed(CENT_PLACES), paidOn: dayOf(payment.paidOn), note: payment.note,
        })),
      };
    }),
    isOutdated: Boolean(newest && approval && !isSameOrdered(newest, approval)),
    isReady: Boolean(!isGivenAfterDelivery && note && approval && isSameOrdered(note, approval)),
    isPrepaymentReady: Boolean(!newest && confirmation && approval && isSameOrdered(confirmation, approval)),
  };
}

interface Asked extends GivenPrepayment {
  balance: Balance;
}

// The invoice before the delivery; null: none is given
async function readPrepayment(db: Tx, orderId: number): Promise<Asked | null> {
  const row = await db.invoice.findFirst({
    where: { orderId, kind: "prepayment" }, orderBy: { id: "desc" },
    select: { number: true, issuedOn: true, gross: true, content: true, payments: { select: { amount: true } } },
  });
  return row && {
    number: row.number, issuedOn: dayOf(row.issuedOn), balance: balanceOf(row.gross, row.payments.map(({ amount }) => amount)),
    // Written by the app alone, in this shape
    content: row.content as unknown as PrepaymentContent,
  };
}

interface Source {
  approved: Approved;
  note: NoteRow;
  confirmationNumber: string;
  prepayment: Asked | null;
}

async function readSource(db: Tx, orderId: number, userId: number): Promise<Source> {
  const approved = await readApproved(db, orderId, userId);
  if (await db.invoice.count({ where: { orderId, kind: { not: "prepayment" } } })) throw new DocumentConflict("invoiced", "the order has its invoice");
  const note = await newestDeliveryNote(db, orderId);
  if (!note || !isSameOrdered(note, approved)) throw new DocumentConflict("not-delivered", "give a delivery note of what is approved first");
  const prepayment = await readPrepayment(db, orderId);
  const fault = prepayment && deductionFault(approved.offer, prepayment);
  if (fault) throw new DocumentConflict(fault, "what was asked for before cannot be taken off");
  // The note may be of a confirmation replaced since by one of the same goods: the client is told of the one that counts
  const confirmation = await newestConfirmation(db, orderId);
  const confirmationNumber = confirmation && isSameOrdered(confirmation, approved) ? confirmation.number : note.confirmationNumber;
  return { approved, note, confirmationNumber, prepayment };
}

async function invoiceDraft(db: Tx, orderId: number, userId: number): Promise<InvoiceDraft> {
  const { approved, note, prepayment } = await readSource(db, orderId, userId);
  const { paymentDays } = await readInvoiceDefaults(db);
  const { left } = deductedOrder(approved.offer, prepayment);
  return {
    ...commonDraft(orderId, approved), deliveryNoteNumber: note.number, deliveredOn: note.issuedOn, paymentDays, left,
    prepayment: prepayment && { number: prepayment.number, percent: prepayment.content.percent, sum: prepayment.content.sum, ...prepayment.balance },
  };
}

const makeInvoice: MakeInvoice<InvoiceTerms> = async (db, orderId, terms, version, userId) => {
  const { approved, note, confirmationNumber, prepayment } = await readSource(db, orderId, userId);
  const { offer, seller, manager } = approved;
  const content = invoiceContent({
    confirmationNumber, deliveryNoteNumber: note.number, offer, prepayment, seller,
    manager: readyManager(approved, missingForInvoice(seller, manager), version), terms,
  });
  return {
    kind: prepayment ? "final" : "delivery", source: { deliveryNoteId: note.id }, content, gross: content.left.gross,
    render: (head) => renderInvoice({ ...head, content }),
  };
};

// The preview and the giving of a kind of invoice
function givingOf<Terms extends { paymentDays: number }>(db: PrismaClient, make: MakeInvoice<Terms>): Pick<GivingService<Terms, InvoiceHead>, "preview" | "issue"> {
  return {
    async preview(orderId, terms, version, userId) {
      const { render } = await make(db, orderId, terms, version, userId);
      const issuedOn = today();
      return render({ number: null, issuedOn, dueOn: dayAfter(issuedOn, terms.paymentDays) });
    },

    issue: (orderId, terms, version, userId) => giveDocument(db, orderId, async (tx) => {
      const { kind, source, content, gross, render } = await make(tx, orderId, terms, version, userId);
      const number = await takeNumber(tx, "invoice");
      const issuedOn = today();
      const dueOn = dayAfter(issuedOn, terms.paymentDays);
      const pdf = await render({ number, issuedOn, dueOn });
      const { id } = await tx.invoice.create({
        data: {
          orderId, kind, ...source, number, issuedOn: new Date(issuedOn), dueOn: new Date(dueOn), gross,
          content: content as unknown as Prisma.InputJsonObject, pdf: new Uint8Array(pdf),
        },
        select: { id: true },
      });
      const head = (await readInvoices(tx, orderId)).invoices.find((each) => each.id === id);
      if (!head) throw new Error(`invoice ${id} is not among those of its order`);
      return head;
    }),
  };
}

// One change of the payments or reminders of an invoice at a time; gives its order
export async function lockInvoice(tx: Tx, invoiceId: number): Promise<number> {
  const [row] = await tx.$queryRaw<{ orderId: number }[]>`SELECT order_id AS "orderId" FROM invoice WHERE id = ${invoiceId} FOR UPDATE`;
  if (!row) throw new DocumentNotFound("no such invoice");
  return row.orderId;
}

// Under the lock of its invoice: a colleague's correction is never written over, nor removed, unseen
async function checkPayment(tx: Tx, { invoiceId, paymentId }: PaymentParams, version: string): Promise<void> {
  const row = await tx.invoicePayment.findFirst({ where: { id: paymentId, invoiceId }, select: { updatedAt: true } });
  if (!row) throw new DocumentNotFound("no such payment of the invoice");
  if (row.updatedAt.getTime() !== Date.parse(version)) throw new DocumentConflict("changed", "read the payments again");
}

const paymentData = ({ amount, paidOn, note }: PaymentBody) => ({ amount, paidOn: new Date(paidOn), note });

export function createInvoicesService(db: PrismaClient): InvoicesService {
  return {
    async given(orderId) {
      await checkOrder(db, orderId);
      return readInvoices(db, orderId);
    },

    draft: (orderId, userId) => invoiceDraft(db, orderId, userId),
    ...givingOf(db, makeInvoice),
    prepayment: { draft: (orderId, userId) => prepaymentDraft(db, orderId, userId), ...givingOf(db, makePrepayment) },

    async file(id) {
      const row = await db.invoice.findUnique({ where: { id }, select: { number: true, pdf: true } });
      return row && { number: row.number, pdf: Buffer.from(row.pdf) };
    },

    addPayment: (invoiceId, payment, paid) => db.$transaction(async (tx) => {
      const orderId = await lockInvoice(tx, invoiceId);
      const { _sum: { amount }, _count: written } = await tx.invoicePayment.aggregate({ where: { invoiceId }, _sum: { amount: true }, _count: true });
      // The same payment sent twice, or written by a colleague meanwhile, is one payment
      if (!new Prisma.Decimal(paid).equals(amount ?? 0)) throw new DocumentConflict("changed", "read the payments again");
      if (written >= MAX_PAYMENTS) throw new DocumentConflict("full", `at most ${MAX_PAYMENTS} payments`);
      const { id } = await tx.invoicePayment.create({ data: { invoiceId, ...paymentData(payment) }, select: { id: true } });
      return { paymentId: id, state: await readInvoices(tx, orderId) };
    }),

    changePayment: (at, payment, version) => db.$transaction(async (tx) => {
      const orderId = await lockInvoice(tx, at.invoiceId);
      await checkPayment(tx, at, version);
      await tx.invoicePayment.update({ where: { id: at.paymentId }, data: paymentData(payment), select: { id: true } });
      return readInvoices(tx, orderId);
    }),

    removePayment: (at, version) => db.$transaction(async (tx) => {
      const orderId = await lockInvoice(tx, at.invoiceId);
      await checkPayment(tx, at, version);
      await tx.invoicePayment.delete({ where: { id: at.paymentId }, select: { id: true } });
      return readInvoices(tx, orderId);
    }),
  };
}
