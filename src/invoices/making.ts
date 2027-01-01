// What the kinds of invoice of an order share on the way to their PDF (docs/integrations.md, «Рахунки й оплати»): the draft
// a screen starts from, and what a kind hands over for its invoice to be previewed and given (src/invoices/store.ts).
import { confirmedOrder } from "../confirmations/content.js";
import type { Approved, Tx } from "../documents/approved.js";
import { today } from "../documents/days.js";
import { addressLines } from "../documents/german.js";
import type { Sum } from "../documents/paper.js";
import { type MissingParty, missingForInvoice } from "../documents/parties.js";
import type { PricedProduct } from "../documents/product-table.js";
import type { InvoiceKind } from "../generated/prisma/enums.js";
import type { InvoiceContent, PrepaymentContent } from "./content.js";
import type { PaperHead } from "./pdf.js";

const SETTINGS_ID = 1;

export interface CommonDraft {
  orderId: number;
  // When the approval changed or a document of it was given last: what the preview and the invoice are asked for with
  version: string;
  // YYYY-MM-DD
  issuedOn: string;
  // The client as the offer has it, a line each
  client: string[];
  // The offer has no street or no city of the client, which an invoice should name
  isAddressMissing: boolean;
  isPerson: boolean;
  vatPercent: string;
  products: PricedProduct[];
  // Of the whole order
  sum: Sum;
  manager: string | null;
  // What there is no invoice without
  missing: MissingParty[];
}

export function commonDraft(orderId: number, { offer, version, seller, manager }: Approved): CommonDraft {
  const { client, vatPercent } = offer.content;
  return {
    orderId, version, issuedOn: today(), client: addressLines(client), isAddressMissing: client.street === null || client.city === null,
    isPerson: client.kind === "person", vatPercent, ...confirmedOrder(offer), manager, missing: missingForInvoice(seller, manager),
  };
}

// What the screens of the invoices start with, until the user sets another
export function readInvoiceDefaults(db: Tx): Promise<{ paymentDays: number; prepaymentPercent: number }> {
  return db.documentSettings.findUniqueOrThrow({ where: { id: SETTINGS_ID }, select: { paymentDays: true, prepaymentPercent: true } });
}

// An invoice ready to be drawn, and to be written where it is given
export interface MadeInvoice {
  kind: InvoiceKind;
  // The document it is made of
  source: { deliveryNoteId: number } | { confirmationId: number };
  content: InvoiceContent | PrepaymentContent;
  // What is to be paid of it, with VAT
  gross: string;
  render: (head: PaperHead) => Promise<Buffer>;
}

// DocumentConflict, DocumentInputError: as it is, the order gives no such invoice. version: of the draft the user has seen
export type MakeInvoice<Terms> = (db: Tx, orderId: number, terms: Terms, version: string, userId: number) => Promise<MadeInvoice>;
