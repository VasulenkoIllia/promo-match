// A database in memory with one order, 12, its offers and every document made of the one approved, for the tests of their
// stores: the services write into it one after another, as they do in Postgres
import { createConfirmationsService } from "../confirmations/store.js";
import type { DeliveryTerms } from "../confirmations/request.js";
import { Prisma, type PrismaClient } from "../generated/prisma/client.js";
import type { InvoiceKind } from "../generated/prisma/enums.js";
import { CLIENT, contentOf, orderRow, quantity, SELLER } from "../offers/offer-fixture.js";

const net = (price: string) => ({ markupPercent: null, netPrice: new Prisma.Decimal(price) });
export const NO_TERMS: DeliveryTerms = { deliveryTime: null, deliveryAddress: null, comment: null };
// 1 offers a product for 100 pieces or 250, 2 for 250 alone at another price, 3 is made out to a person with no address, 4 to
// another client, 5 with another VAT, 6 costs a cent
const OFFERS = [
  { id: 1, number: "AN-1000", content: contentOf(orderRow([quantity(5, 100, net("2")), quantity(6, 250, net("1.8"))])) },
  { id: 2, number: "AN-1001", content: contentOf(orderRow([quantity(6, 250, net("1.7"))])) },
  { id: 3, number: "AN-1002", content: contentOf(orderRow([quantity(5, 100, net("2"))], { ...CLIENT, kind: "person", companyName: null, street: null })) },
  { id: 4, number: "AN-1003", content: contentOf(orderRow([quantity(5, 250, net("2"))], { ...CLIENT, number: "1001", companyName: "Andere GmbH" })) },
  { id: 5, number: "AN-1004", content: contentOf({ ...orderRow([quantity(5, 250, net("2"))]), vatPercent: new Prisma.Decimal("7") }) },
  { id: 6, number: "AN-1005", content: contentOf(orderRow([quantity(5, 1, net("0.01"))])) },
];

interface Row {
  id: number;
  number: string;
  content: Record<string, unknown>;
  pdf: Uint8Array;
}

interface ConfirmationRow extends Row {
  offerId: number;
}

interface NoteRow extends Row {
  confirmationId: number;
}

interface InvoiceRow extends Row {
  kind: InvoiceKind;
  // One of the two
  deliveryNoteId?: number;
  confirmationId?: number;
  issuedOn: Date;
  dueOn: Date;
  gross: string;
}

interface PaymentRow {
  id: number;
  invoiceId: number;
  amount: Prisma.Decimal;
  paidOn: Date;
  note: string | null;
  updatedAt: Date;
}

interface ReminderRow extends Row {
  invoiceId: number;
  level: number;
  issuedOn: Date;
}

const NOTE_DAY = "2027-01-05";
const day = (date: Date): string => date.toISOString().slice(0, 10);

export function fakeDocuments({ seller = {}, managerName = "Erika Beispiel" }: { seller?: Partial<typeof SELLER>; managerName?: string | null } = {}) {
  const state = {
    now: Date.parse("2027-01-02T10:00:00Z"), approval: null as { offerId: number; quantities: number[]; updatedAt: Date } | null,
    confirmations: [] as ConfirmationRow[], notes: [] as NoteRow[], invoices: [] as InvoiceRow[], payments: [] as PaymentRow[],
    reminders: [] as ReminderRow[], names: { manager: managerName },
    next: { order_confirmation: 1000, delivery_note: 1000, invoice: 1000 } as Record<string, number>,
  };
  // Each write of the approval has a later time of its own, as the database has
  const touched = () => new Date(state.now += 1);
  const orderedOf = ({ offerId, content }: ConfirmationRow) =>
    ({ offerId, quantities: (content.products as { quantity: number }[]).map((product) => product.quantity) });
  const confirmationOf = (id: number) => {
    const found = state.confirmations.find((row) => row.id === id);
    if (!found) throw new Error("no such confirmation");
    return found;
  };
  const noteOf = (id: number) => {
    const found = state.notes.find((row) => row.id === id);
    if (!found) throw new Error("no such note");
    return found;
  };
  const queries: [string, (id: number) => object[]][] = [
    ["FROM client_order WHERE", (id) => (id === 12 ? [{ id }] : [])],
    ["FROM order_confirmation WHERE", () => state.confirmations.map((row) => ({
      id: row.id, number: row.number, deliveryAddress: row.content.deliveryAddress, offerNumber: row.content.offerNumber, ...orderedOf(row),
    })).reverse()],
    ["FROM delivery_note n", () => state.notes.map((row) => {
      const confirmation = confirmationOf(row.confirmationId);
      return { id: row.id, number: row.number, issuedOn: NOTE_DAY, confirmationNumber: confirmation.number, ...orderedOf(confirmation) };
    }).reverse()],
    ["FROM invoice i", () => state.invoices.map((row) => {
      const note = row.deliveryNoteId === undefined ? null : noteOf(row.deliveryNoteId);
      const confirmation = confirmationOf(row.confirmationId ?? note?.confirmationId ?? 0);
      return {
        id: row.id, kind: row.kind, number: row.number, issuedOn: day(row.issuedOn), dueOn: day(row.dueOn), gross: row.gross,
        confirmationNumber: row.content.confirmationNumber ?? confirmation.number, deliveryNoteNumber: note?.number ?? null, percent: row.content.percent ?? null,
        prepaymentNumber: (row.content.prepayment as { number: string } | null | undefined)?.number ?? null, ...orderedOf(confirmation),
      };
    }).reverse()],
    ["FROM invoice WHERE", (id) => (state.invoices.some((row) => row.id === id) ? [{ orderId: 12 }] : [])],
  ];
  const table = <T extends Row>(rows: T[]) => ({
    count: () => Promise.resolve(rows.length),
    findFirst: () => Promise.resolve(rows.at(-1) ?? null),
    findUnique: ({ where }: { where: { id: number } }) => Promise.resolve(rows.find(({ id }) => id === where.id) ?? null),
    create: ({ data }: { data: Omit<T, "id"> }) => {
      const id = rows.length + 1;
      rows.push({ ...data, id } as T);
      return Promise.resolve({ id });
    },
  });
  type KindWhere = { where: { kind?: InvoiceKind | { not: InvoiceKind } } };
  const invoicesOf = ({ where: { kind } }: KindWhere) => state.invoices.filter((row) =>
    kind === undefined || (typeof kind === "string" ? row.kind === kind : row.kind !== kind.not));
  const db = {
    $transaction: (work: (tx: unknown) => Promise<unknown>) => work(db),
    $queryRaw: (strings: TemplateStringsArray, id: number) => {
      const text = strings.join("?");
      const query = queries.find(([from]) => text.includes(from));
      if (!query) throw new Error(`no such query: ${text}`);
      return Promise.resolve(query[1](id));
    },
    clientOrder: { count: ({ where }: { where: { id: number } }) => Promise.resolve(where.id === 12 ? 1 : 0) },
    documentSettings: { findUniqueOrThrow: () => Promise.resolve({ ...SELLER, ...seller, paymentDays: 14, prepaymentPercent: 60 }) },
    userProfile: { findUnique: () => Promise.resolve({ name: state.names.manager }) },
    offer: { findFirst: ({ where }: { where: { id: number } }) => Promise.resolve(OFFERS.find(({ id }) => id === where.id) ?? null) },
    offerApproval: {
      findUnique: () => Promise.resolve(state.approval && { ...state.approval, offer: OFFERS.find(({ id }) => id === state.approval?.offerId) }),
      upsert: ({ update }: { update: { offerId: number; quantities: number[] } }) => {
        state.approval = { ...update, updatedAt: touched() };
        return Promise.resolve({ orderId: 12 });
      },
      update: () => {
        if (state.approval) state.approval = { ...state.approval, updatedAt: touched() };
        return Promise.resolve({ orderId: 12 });
      },
    },
    orderConfirmation: table(state.confirmations), deliveryNote: table(state.notes),
    invoice: {
      ...table(state.invoices),
      count: (args: KindWhere) => Promise.resolve(invoicesOf(args).length),
      findUnique: ({ where }: { where: { id: number } }) => {
        const row = state.invoices.find(({ id }) => id === where.id);
        const own = ({ invoiceId }: { invoiceId: number }) => invoiceId === where.id;
        return Promise.resolve(row ? {
          ...row, gross: new Prisma.Decimal(row.gross), payments: state.payments.filter(own), _count: { reminders: state.reminders.filter(own).length },
        } : null);
      },
      findFirst: (args: KindWhere) => {
        const row = invoicesOf(args).at(-1);
        return Promise.resolve(row ? { ...row, gross: new Prisma.Decimal(row.gross), payments: state.payments.filter(({ invoiceId }) => invoiceId === row.id) } : null);
      },
    },
    paymentReminder: { ...table(state.reminders), findMany: () => Promise.resolve([...state.reminders]) },
    invoicePayment: {
      aggregate: ({ where }: { where: { invoiceId: number } }) => {
        const own = state.payments.filter(({ invoiceId }) => invoiceId === where.invoiceId);
        return Promise.resolve({ _count: own.length, _sum: { amount: own.length ? own.reduce((sum, { amount }) => sum.add(amount), new Prisma.Decimal(0)) : null } });
      },
      findMany: () => Promise.resolve([...state.payments]),
      findFirst: ({ where }: { where: { id: number; invoiceId: number } }) =>
        Promise.resolve(state.payments.find(({ id, invoiceId }) => id === where.id && invoiceId === where.invoiceId) ?? null),
      create: ({ data }: { data: Omit<PaymentRow, "id" | "amount" | "updatedAt"> & { amount: string } }) => {
        const id = state.payments.length + 1;
        state.payments.push({ ...data, id, amount: new Prisma.Decimal(data.amount), updatedAt: touched() });
        return Promise.resolve({ id });
      },
      update: ({ where, data }: { where: { id: number }; data: { amount: string; paidOn: Date; note: string | null } }) => {
        const row = state.payments.find(({ id }) => id === where.id);
        if (row) Object.assign(row, { ...data, amount: new Prisma.Decimal(data.amount), updatedAt: touched() });
        return Promise.resolve({ id: where.id });
      },
      delete: ({ where }: { where: { id: number } }) => {
        state.payments.splice(state.payments.findIndex(({ id }) => id === where.id), 1);
        return Promise.resolve({ id: where.id });
      },
    },
    numbering: {
      update: ({ where: { kind } }: { where: { kind: string } }) => {
        const nextNumber = (state.next[kind] ?? 0) + 1;
        state.next[kind] = nextNumber;
        return Promise.resolve({ prefix: { order_confirmation: "AB-", delivery_note: "LI-", invoice: "RE-" }[kind] ?? "", nextNumber });
      },
    },
  };
  const client = db as unknown as PrismaClient;
  const confirmations = createConfirmationsService(client);
  return {
    state, db: client,
    approve: (offerId: number, quantities: number[]) => confirmations.approve(12, { offerId, quantities }),
    confirm: async (terms: Partial<DeliveryTerms> = {}) => confirmations.issue(12, { ...NO_TERMS, ...terms }, (await confirmations.draft(12, 1)).version, 1),
  };
}
