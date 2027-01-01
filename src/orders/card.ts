// An order as the screen shows it (docs/integrations.md, «Замовлення»): what the database keeps with every sum computed
// (src/orders/pricing.ts). Money and percents go out as text. Pure.
import type { ClientEntry } from "../clients/store.js";
import { type ApprovedOffer, confirmedOrder } from "../confirmations/content.js";
import type { Prisma } from "../generated/prisma/client.js";
import type { ClientOrderStatus, InvoiceKind } from "../generated/prisma/enums.js";
import { balanceOf, isOverdue, type PaymentState } from "../invoices/payments.js";
import { thumbUrl } from "../photos/thumbs.js";
import { ORDER_CURRENCY, orderSums, type PricingTerms, quantityAmounts } from "./pricing.js";

type Decimal = Prisma.Decimal;

export interface QuantityRow {
  id: number;
  quantity: number;
  listPrice: Decimal | null;
  listCurrency: string | null;
  listMinimum: number | null;
  listReadAt: Date | null;
  purchasePrice: Decimal | null;
  printCost: Decimal;
  otherCost: Decimal;
  markupPercent: Decimal | null;
  netPrice: Decimal | null;
}

export interface ItemRow {
  id: number;
  ownProductId: number | null;
  name: string;
  code: string | null;
  supplierName: string | null;
  sku: string | null;
  color: string | null;
  size: string | null;
  photoUrl: string | null;
  thumbSha256: string | null;
  discountPercent: Decimal;
  variant: { modelId: number } | null;
  // Ascending
  quantities: QuantityRow[];
}

export interface OrderRow {
  id: number;
  status: ClientOrderStatus;
  vatPercent: Decimal;
  createdAt: Date;
  updatedAt: Date;
  client: ClientEntry;
  // In the order added
  items: ItemRow[];
}

export interface OrderQuantity {
  id: number;
  quantity: number;
  // The supplier's price list for this quantity when it was read; null: the product has no supplier
  list: {
    // null: it has none for the quantity
    price: { amount: string; currency: string } | null;
    // It starts at so many pieces, more than the quantity
    minimum: number | null;
    // ISO
    readAt: string;
  } | null;
  // Per piece, in EUR: the one typed, else the list's when that is in EUR
  purchasePrice: string | null;
  isPurchaseTyped: boolean;
  printCost: string;
  otherCost: string;
  unitCost: string | null;
  runCost: string | null;
  // Which of the two below the user set; null: neither
  pricedBy: "markup" | "net" | null;
  markupPercent: string | null;
  netPrice: string | null;
  // As the client's document prints it: net for an organisation, with VAT for a person
  unitPrice: string | null;
  subtotal: string | null;
  discountAmount: string | null;
  total: string | null;
}

export interface OrderItem {
  id: number;
  ownProductId: number | null;
  // The supplier's model, for its card; null: ours with no supplier
  modelId: number | null;
  name: string;
  code: string | null;
  supplierName: string | null;
  sku: string | null;
  color: string | null;
  size: string | null;
  photo: { url: string; thumbUrl: string | null } | null;
  discountPercent: string;
  quantities: OrderQuantity[];
}

// Why the order has no sum: a product is offered for several quantities, so the client has not chosen, or lacks a price
export type NoSum = "no-items" | "several-quantities" | "no-price";

export type OrderSum = { sum: { net: string; vat: string; gross: string }; noSum: null } | { sum: null; noSum: NoSum };

interface OrderHead {
  // The order's number too
  id: number;
  status: ClientOrderStatus;
  // ISO
  createdAt: string;
  client: ClientEntry;
}

export type OrderCard = OrderHead & OrderSum & {
  vatPercent: string;
  updatedAt: string;
  items: OrderItem[];
};

export type OrderSummary = OrderHead & OrderSum & {
  // The first few, by name
  products: string[];
  productsTotal: number;
  // The numbers of the offer approved and of the documents made of it that hold (src/documents/approved.ts); null: none
  approvedOffer: string | null;
  // Of what is approved, where the order has no sum for its several quantities; null: it has one, or nothing is approved
  approvedSum: { net: string; vat: string; gross: string } | null;
  confirmation: string | null;
  deliveryNote: string | null;
  // The one before the delivery first, then the one after it, whichever are given
  invoices: { number: string; kind: InvoiceKind; state: PaymentState; isOverdue: boolean }[];
};

const COST_PLACES = 4;
const CENT_PLACES = 2;
const costText = (value: Decimal | null): string | null => value?.toFixed(COST_PLACES) ?? null;
const centText = (value: Decimal | null): string | null => value?.toFixed(CENT_PLACES) ?? null;

const termsOf = ({ client, vatPercent }: Pick<OrderRow, "client" | "vatPercent">): PricingTerms =>
  ({ isPerson: client.kind === "person", vatPercent });

// The user's word before the price list's, which counts only in the currency of the orders
function purchasePriceOf({ purchasePrice, listPrice, listCurrency }: Pick<QuantityRow, "purchasePrice" | "listPrice" | "listCurrency">): Decimal | null {
  return purchasePrice ?? (listCurrency === ORDER_CURRENCY ? listPrice : null);
}

const amountsOf = (row: QuantityRow, item: ItemRow, terms: PricingTerms) =>
  quantityAmounts({ ...row, purchasePrice: purchasePriceOf(row) }, item.discountPercent, terms);

function listOf({ listPrice, listCurrency, listMinimum, listReadAt }: QuantityRow): OrderQuantity["list"] {
  return listReadAt && {
    price: listPrice && listCurrency !== null ? { amount: listPrice.toFixed(COST_PLACES), currency: listCurrency } : null,
    minimum: listMinimum, readAt: listReadAt.toISOString(),
  };
}

function quantityOf(row: QuantityRow, item: ItemRow, terms: PricingTerms): OrderQuantity {
  const amounts = amountsOf(row, item, terms);
  return {
    id: row.id, quantity: row.quantity, list: listOf(row),
    purchasePrice: costText(purchasePriceOf(row)), isPurchaseTyped: row.purchasePrice !== null,
    printCost: row.printCost.toFixed(COST_PLACES), otherCost: row.otherCost.toFixed(CENT_PLACES),
    unitCost: costText(amounts.unitCost), runCost: centText(amounts.runCost),
    pricedBy: row.netPrice ? "net" : row.markupPercent ? "markup" : null,
    markupPercent: centText(amounts.markupPercent), netPrice: centText(amounts.netPrice), unitPrice: centText(amounts.unitPrice),
    subtotal: centText(amounts.subtotal), discountAmount: centText(amounts.discountAmount), total: centText(amounts.total),
  };
}

function itemOf(item: ItemRow, terms: PricingTerms): OrderItem {
  const { id, ownProductId, name, code, supplierName, sku, color, size, photoUrl, thumbSha256, variant } = item;
  return {
    id, ownProductId, modelId: variant?.modelId ?? null, name, code, supplierName, sku, color, size,
    photo: photoUrl === null ? null : { url: photoUrl, thumbUrl: thumbUrl(thumbSha256) },
    discountPercent: item.discountPercent.toFixed(CENT_PLACES),
    quantities: item.quantities.map((row) => quantityOf(row, item, terms)),
  };
}

// Only where every product has one quantity and its price (owner's decision 2026-12-31): a sum over several quantities of
// one product would be nobody's order
export function sumOf(order: Pick<OrderRow, "client" | "vatPercent" | "items">): OrderSum {
  const terms = termsOf(order);
  if (!order.items.length) return { sum: null, noSum: "no-items" };
  if (order.items.some((item) => item.quantities.length > 1)) return { sum: null, noSum: "several-quantities" };
  const totals = order.items.flatMap((item) => item.quantities.flatMap((row) => amountsOf(row, item, terms).total ?? []));
  if (totals.length < order.items.length) return { sum: null, noSum: "no-price" };
  const { net, vat, gross } = orderSums(totals, terms);
  return { sum: { net: net.toFixed(CENT_PLACES), vat: vat.toFixed(CENT_PLACES), gross: gross.toFixed(CENT_PLACES) }, noSum: null };
}

export function orderCard(order: OrderRow): OrderCard {
  const terms = termsOf(order);
  return {
    id: order.id, status: order.status, createdAt: order.createdAt.toISOString(), updatedAt: order.updatedAt.toISOString(),
    client: order.client, vatPercent: order.vatPercent.toFixed(CENT_PLACES), items: order.items.map((item) => itemOf(item, terms)),
    ...sumOf(order),
  };
}

const SHOWN_PRODUCTS = 3;

export interface SummaryRow extends Omit<OrderRow, "updatedAt"> {
  approval: ApprovedOffer | null;
  // The newest one alone, of each
  confirmations: { number: string }[];
  deliveryNotes: { number: string }[];
  // In the order given
  invoices: { number: string; kind: InvoiceKind; gross: Decimal; dueOn: Date; payments: { amount: Decimal }[] }[];
}

function invoiceSummary({ number, kind, gross, dueOn, payments }: SummaryRow["invoices"][number], day: string): OrderSummary["invoices"][number] {
  const { state } = balanceOf(gross, payments.map(({ amount }) => amount));
  return { number, kind, state, isOverdue: isOverdue({ state }, dueOn, day) };
}

// day: today, YYYY-MM-DD
export function orderSummary(order: SummaryRow, day: string): OrderSummary {
  const { approval } = order;
  const own = sumOf(order);
  return {
    id: order.id, status: order.status, createdAt: order.createdAt.toISOString(), client: order.client,
    products: order.items.slice(0, SHOWN_PRODUCTS).map((item) => item.name), productsTotal: order.items.length,
    approvedOffer: approval?.number ?? null, approvedSum: approval && own.noSum === "several-quantities" ? confirmedOrder(approval).sum : null,
    confirmation: order.confirmations[0]?.number ?? null,
    deliveryNote: order.deliveryNotes[0]?.number ?? null,
    invoices: order.invoices.map((invoice) => invoiceSummary(invoice, day)),
    ...own,
  };
}
