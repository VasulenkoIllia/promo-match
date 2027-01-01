// The invoice of an order after its delivery and the payments of it (stage 10, step 5, docs/integrations.md, «Рахунки й
// оплати»; owner's decisions 2027-01-01). Only after a delivery note of what is approved, and one an order: an invoice
// given never changes and, for now, is never cancelled or replaced. The payments are written by hand, several an invoice,
// and more than it asks for too.
import { confirmedOrder } from "../confirmations/content.js";
import { type Approved, checkOrder, giveDocument, isSameOrdered, MAX_GIVEN, type Ordered, readApproved, readyManager, type Tx } from "../documents/approved.js";
import { dayAfter, today } from "../documents/days.js";
import { DocumentConflict, DocumentNotFound } from "../documents/errors.js";
import { addressLines } from "../documents/german.js";
import type { IssueService } from "../documents/issue-routes.js";
import { takeNumber } from "../documents/numbering.js";
import type { Sum } from "../documents/paper.js";
import { type MissingParty, missingForInvoice } from "../documents/parties.js";
import type { PricedProduct } from "../documents/product-table.js";
import { Prisma, type PrismaClient } from "../generated/prisma/client.js";
import { type InvoiceContent, invoiceContent } from "./content.js";
import { type Balance, balanceOf } from "./payments.js";
import { renderInvoice } from "./pdf.js";
import type { InvoiceTerms, PaymentBody, PaymentParams } from "./request.js";

const SETTINGS_ID = 1;
const CENT_PLACES = 2;
// Of one invoice, all on screen; more than anyone writes
const MAX_PAYMENTS = 100;

export interface Payment extends PaymentBody {
  id: number;
  // When it was written or changed last: what a change of it is asked for with
  version: string;
}

export interface InvoiceHead extends Balance {
  id: number;
  number: string;
  // YYYY-MM-DD, both
  issuedOn: string;
  // The last day to pay it
  dueOn: string;
  deliveryNoteNumber: string;
  // What the client is to pay, with VAT
  gross: string;
  // By the day, the newest last
  payments: Payment[];
}

export interface OrderInvoices {
  // The newest first
  invoices: InvoiceHead[];
  // The newest is not of what is approved now
  isOutdated: boolean;
  // A delivery note of what is approved now is given and no invoice yet, so it can be
  isReady: boolean;
}

// The invoice of an order, as it would go out now
export interface InvoiceDraft extends InvoiceTerms {
  orderId: number;
  // When the approval changed or a document of it was given last: what the preview and the invoice are asked for with
  version: string;
  // YYYY-MM-DD
  issuedOn: string;
  deliveryNoteNumber: string;
  // The client as the offer has it, a line each
  client: string[];
  // The offer has no street or no city of the client, which an invoice should name
  isAddressMissing: boolean;
  isPerson: boolean;
  vatPercent: string;
  products: PricedProduct[];
  sum: Sum;
  manager: string | null;
  // What there is no invoice without
  missing: MissingParty[];
}

// DocumentConflict: what is approved has no delivery note, the order has its invoice, something is missing, or the approval
// is not of the version asked for
export interface InvoicesService extends IssueService<InvoiceTerms, InvoiceHead> {
  given(orderId: number): Promise<OrderInvoices>;
  draft(orderId: number, userId: number): Promise<InvoiceDraft>;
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
}

// The delivery note that holds, with what its confirmation says was ordered; undefined: none is given
async function newestDeliveryNote(db: Tx, orderId: number): Promise<NoteRow | undefined> {
  const [row] = await db.$queryRaw<NoteRow[]>`
    SELECT n.id, n.number, to_char(n.issued_on, 'YYYY-MM-DD') AS "issuedOn", c.offer_id AS "offerId",
      jsonb_path_query_array(c.content, '$.products[*].quantity') AS quantities
    FROM delivery_note n JOIN order_confirmation c ON c.id = n.confirmation_id
    WHERE n.order_id = ${orderId} ORDER BY n.id DESC LIMIT 1`;
  return row;
}

interface InvoiceRow extends Ordered {
  id: number;
  number: string;
  issuedOn: string;
  dueOn: string;
  gross: string;
  deliveryNoteNumber: string;
}

const dayOf = (date: Date): string => date.toISOString().slice(0, 10);

async function readInvoices(db: Tx, orderId: number): Promise<OrderInvoices> {
  const approval = await db.offerApproval.findUnique({ where: { orderId }, select: { offerId: true, quantities: true } });
  const note = await newestDeliveryNote(db, orderId);
  const rows = await db.$queryRaw<InvoiceRow[]>`
    SELECT i.id, i.number, to_char(i.issued_on, 'YYYY-MM-DD') AS "issuedOn", to_char(i.due_on, 'YYYY-MM-DD') AS "dueOn", i.gross::text AS gross,
      n.number AS "deliveryNoteNumber", c.offer_id AS "offerId", jsonb_path_query_array(c.content, '$.products[*].quantity') AS quantities
    FROM invoice i JOIN delivery_note n ON n.id = i.delivery_note_id JOIN order_confirmation c ON c.id = n.confirmation_id
    WHERE i.order_id = ${orderId} ORDER BY i.id DESC LIMIT ${MAX_GIVEN}`;
  const payments = await db.invoicePayment.findMany({
    where: { invoice: { orderId } }, orderBy: [{ paidOn: "asc" }, { id: "asc" }],
    select: { id: true, invoiceId: true, amount: true, paidOn: true, note: true, updatedAt: true },
  });
  const [newest] = rows;
  return {
    invoices: rows.map(({ id, number, issuedOn, dueOn, gross, deliveryNoteNumber }) => {
      const own = payments.filter(({ invoiceId }) => invoiceId === id);
      return {
        id, number, issuedOn, dueOn, deliveryNoteNumber, gross, ...balanceOf(new Prisma.Decimal(gross), own.map(({ amount }) => amount)),
        payments: own.map((payment) => ({
          id: payment.id, version: payment.updatedAt.toISOString(), amount: payment.amount.toFixed(CENT_PLACES), paidOn: dayOf(payment.paidOn), note: payment.note,
        })),
      };
    }),
    isOutdated: Boolean(newest && approval && !isSameOrdered(newest, approval)),
    isReady: Boolean(!newest && note && approval && isSameOrdered(note, approval)),
  };
}

interface Source {
  approved: Approved;
  note: NoteRow;
}

async function readSource(db: Tx, orderId: number, userId: number): Promise<Source> {
  const approved = await readApproved(db, orderId, userId);
  if (await db.invoice.count({ where: { orderId } })) throw new DocumentConflict("invoiced", "the order has its invoice");
  const note = await newestDeliveryNote(db, orderId);
  if (!note || !isSameOrdered(note, approved)) throw new DocumentConflict("not-delivered", "give a delivery note of what is approved first");
  return { approved, note };
}

// The content of the invoice, where nothing stops it
function readyContent({ approved, note }: Source, terms: InvoiceTerms, version: string): InvoiceContent {
  const { offer, seller, manager } = approved;
  return invoiceContent({ deliveryNoteNumber: note.number, offer, seller, manager: readyManager(approved, missingForInvoice(seller, manager), version), terms });
}

// One change of the payments of an invoice at a time; gives its order
async function lockInvoice(tx: Tx, invoiceId: number): Promise<number> {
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

    async draft(orderId, userId) {
      const { approved: { offer, version, seller, manager }, note } = await readSource(db, orderId, userId);
      const { paymentDays } = await db.documentSettings.findUniqueOrThrow({ where: { id: SETTINGS_ID }, select: { paymentDays: true } });
      const { client, vatPercent } = offer.content;
      return {
        orderId, version, issuedOn: today(), deliveryNoteNumber: note.number, client: addressLines(client),
        isAddressMissing: client.street === null || client.city === null, isPerson: client.kind === "person", vatPercent, ...confirmedOrder(offer),
        manager, missing: missingForInvoice(seller, manager), deliveredOn: note.issuedOn, paymentDays,
      };
    },

    async preview(orderId, terms, version, userId) {
      const content = readyContent(await readSource(db, orderId, userId), terms, version);
      const issuedOn = today();
      return renderInvoice({ number: null, issuedOn, dueOn: dayAfter(issuedOn, terms.paymentDays), content });
    },

    issue: (orderId, terms, version, userId) => giveDocument(db, orderId, async (tx) => {
      const source = await readSource(tx, orderId, userId);
      const content = readyContent(source, terms, version);
      const number = await takeNumber(tx, "invoice");
      const issuedOn = today();
      const dueOn = dayAfter(issuedOn, terms.paymentDays);
      const pdf = await renderInvoice({ number, issuedOn, dueOn, content });
      const { gross } = content.sum;
      const { id } = await tx.invoice.create({
        data: {
          orderId, deliveryNoteId: source.note.id, number, issuedOn: new Date(issuedOn), dueOn: new Date(dueOn), gross,
          content: content as unknown as Prisma.InputJsonObject, pdf: new Uint8Array(pdf),
        },
        select: { id: true },
      });
      return { id, number, issuedOn, dueOn, deliveryNoteNumber: content.deliveryNoteNumber, gross, ...balanceOf(new Prisma.Decimal(gross), []), payments: [] };
    }),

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
