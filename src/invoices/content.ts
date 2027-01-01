// What the invoices of an order say (docs/integrations.md, «Рахунки й оплати»): made of the offer approved, as the
// confirmation and the delivery note they name, and never of the order, which may have changed since. No cost, markup,
// purchase price or supplier can come in: the offer has none (src/offers/content.ts). Each field is named one by one all
// the same. Pure.
import { type ApprovedOffer, confirmedOrder } from "../confirmations/content.js";
import { addresseeOf } from "../documents/german.js";
import type { Sum } from "../documents/paper.js";
import type { Recipient, Seller } from "../documents/parties.js";
import type { PricedProduct } from "../documents/product-table.js";
import { Prisma } from "../generated/prisma/client.js";
import { type OrderSums, prepaymentSums, sumsLeft } from "../orders/pricing.js";
import { MAX_PERCENT, type InvoiceTerms, type PrepaymentTerms } from "./request.js";

const CENT_PLACES = 2;

const sumsOf = ({ net, vat, gross }: Sum): OrderSums =>
  ({ net: new Prisma.Decimal(net), vat: new Prisma.Decimal(vat), gross: new Prisma.Decimal(gross) });
const sumText = ({ net, vat, gross }: OrderSums): Sum =>
  ({ net: net.toFixed(CENT_PLACES), vat: vat.toFixed(CENT_PLACES), gross: gross.toFixed(CENT_PLACES) });

// Who it is from and to, in every invoice
interface InvoiceParties {
  seller: Seller;
  // «Ihr Ansprechpartner»
  manager: string;
  client: Recipient;
  // null: the offer was given before it was kept
  clientNumber: string | null;
  vatPercent: string;
}

interface InvoiceParts<Terms> {
  // The one the client has of what is approved
  confirmationNumber: string;
  offer: ApprovedOffer;
  // As the settings have it now: where to pay may have changed since the offer
  seller: Seller;
  manager: string;
  terms: Terms;
}

function partiesOf({ offer, seller, manager }: InvoiceParts<unknown>): InvoiceParties {
  const { client, clientNumber, vatPercent } = offer.content;
  return { seller, manager, client, clientNumber: clientNumber ?? null, vatPercent };
}

// An invoice before the delivery, of a part of the sum or of all of it
export interface PrepaymentContent extends InvoiceParties, PrepaymentTerms {
  confirmationNumber: string;
  sum: Sum;
}

const partOf = ({ content: { client, vatPercent } }: ApprovedOffer, whole: OrderSums, percent: number): Sum =>
  sumText(prepaymentSums(whole, percent, { isPerson: client.kind === "person", vatPercent: new Prisma.Decimal(vatPercent) }));

// Each percent of the sum there may be, from 1 up, for the screen to show the one chosen
export function prepaymentParts(offer: ApprovedOffer): Sum[] {
  const whole = sumsOf(confirmedOrder(offer).sum);
  return Array.from({ length: MAX_PERCENT }, (_, index) => partOf(offer, whole, index + 1));
}

export function prepaymentContent(parts: InvoiceParts<PrepaymentTerms>): PrepaymentContent {
  const { confirmationNumber, offer, terms: { percent, deliveredOn, paymentDays } } = parts;
  return { ...partiesOf(parts), confirmationNumber, percent, deliveredOn, paymentDays, sum: partOf(offer, sumsOf(confirmedOrder(offer).sum), percent) };
}

// What was asked for before the delivery, as the client has it
export interface GivenPrepayment {
  number: string;
  // YYYY-MM-DD
  issuedOn: string;
  content: PrepaymentContent;
}

export interface InvoiceContent extends InvoiceParties, InvoiceTerms {
  confirmationNumber: string;
  deliveryNoteNumber: string;
  products: PricedProduct[];
  sum: Sum;
  // Taken off the sum; null: the client was asked for nothing before
  prepayment: (Pick<GivenPrepayment, "number" | "issuedOn"> & Pick<PrepaymentContent, "percent" | "sum">) | null;
  // What is to be paid of this invoice: the sum, less the prepayment
  left: Sum;
}

// Why what was asked for before cannot be taken off what is approved now (owner's decision 2027-01-01). prepayment-differs:
// it was asked of another client or with another VAT; prepayment-exceeds: it is more than all of it costs now
export type DeductionFault = "prepayment-differs" | "prepayment-exceeds";

function isSameClient(left: Pick<InvoiceParties, "client" | "clientNumber">, right: typeof left): boolean {
  // An offer given before the number was kept has the name alone
  return left.clientNumber !== null && right.clientNumber !== null
    ? left.clientNumber === right.clientNumber : addresseeOf(left.client) === addresseeOf(right.client);
}

// null: nothing stops it
export function deductionFault(offer: ApprovedOffer, { content: asked }: GivenPrepayment): DeductionFault | null {
  const { client, clientNumber, vatPercent } = offer.content;
  if (!isSameClient({ client, clientNumber: clientNumber ?? null }, asked)) return "prepayment-differs";
  if (!new Prisma.Decimal(vatPercent).equals(asked.vatPercent)) return "prepayment-differs";
  return sumsLeft(sumsOf(confirmedOrder(offer).sum), sumsOf(asked.sum)).gross.isNegative() ? "prepayment-exceeds" : null;
}

// The whole sum, what was asked for before, and what is left
export function deductedOrder(offer: ApprovedOffer, prepayment: GivenPrepayment | null): Pick<InvoiceContent, "products" | "sum" | "prepayment" | "left"> {
  const { products, sum } = confirmedOrder(offer);
  if (!prepayment) return { products, sum, prepayment: null, left: sum };
  const { number, issuedOn, content: { percent, sum: asked } } = prepayment;
  return { products, sum, prepayment: { number, issuedOn, percent, sum: asked }, left: sumText(sumsLeft(sumsOf(sum), sumsOf(asked))) };
}

export function invoiceContent(
  parts: InvoiceParts<InvoiceTerms> & { deliveryNoteNumber: string; prepayment: GivenPrepayment | null },
): InvoiceContent {
  const { confirmationNumber, deliveryNoteNumber, offer, prepayment, terms: { deliveredOn, paymentDays } } = parts;
  return { ...partiesOf(parts), confirmationNumber, deliveryNoteNumber, deliveredOn, paymentDays, ...deductedOrder(offer, prepayment) };
}
