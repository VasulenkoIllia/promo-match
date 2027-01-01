// The offer of an order its client has agreed to, and the confirmations given of it (stage 10, step 4,
// docs/integrations.md, «Підтвердження»; owner's decisions 2027-01-01). One offer is approved at a time, with one quantity
// of each product; a confirmation given is a row that never changes, its PDF in it, and the newest one holds.
import { type Approved, checkOrder, giveDocument, isSameOrdered, lockOrder, MAX_GIVEN, readApproved, readyManager, type Tx } from "../documents/approved.js";
import { today } from "../documents/days.js";
import { DocumentConflict, DocumentInputError, DocumentNotFound } from "../documents/errors.js";
import { addresseeOf, addressLines } from "../documents/german.js";
import type { IssueService } from "../documents/issue-routes.js";
import { takeNumber } from "../documents/numbering.js";
import type { Sum } from "../documents/paper.js";
import { type MissingParty, missingParties } from "../documents/parties.js";
import type { PricedProduct } from "../documents/product-table.js";
import type { Prisma, PrismaClient } from "../generated/prisma/client.js";
import type { OfferContent, OfferProduct } from "../offers/content.js";
import { chosenPrices, type ConfirmationContent, confirmationContent, confirmedOrder, totalOf } from "./content.js";
import { renderConfirmation } from "./pdf.js";
import type { ApprovalBody, DeliveryTerms } from "./request.js";

export interface ConfirmationHead {
  id: number;
  number: string;
  issuedOn: string;
  offerNumber: string;
  gross: string;
  // A newer one holds in its place
  isReplaced: boolean;
}

export interface OrderConfirmations {
  // null: no offer of the order is approved
  approved: { offerId: number; offerNumber: string; quantities: number[] } | null;
  // The newest first
  confirmations: ConfirmationHead[];
  // The newest is not of what is approved now: another one is to be given
  isOutdated: boolean;
}

// What the client may choose from: an offer names several quantities of a product as often as not
export interface OfferChoices {
  // The prices have VAT in them
  isPerson: boolean;
  // features and printNote tell one colour or size of a product from another; total: after the discount
  products: (Pick<OfferProduct, "title" | "features" | "printNote" | "discountPercent"> & {
    prices: { quantity: number; unitPrice: string; total: string }[];
  })[];
}

// The next confirmation of an order, as it would go out now
export interface ConfirmationDraft extends DeliveryTerms {
  orderId: number;
  // When the approval changed or a confirmation was given last: what the preview and the confirmation are asked for with
  version: string;
  // YYYY-MM-DD
  issuedOn: string;
  offerNumber: string;
  // The client as the offer has it, a line each
  client: string[];
  isPerson: boolean;
  vatPercent: string;
  products: PricedProduct[];
  sum: Sum;
  manager: string | null;
  // What there is no confirmation without
  missing: MissingParty[];
  // The number of the one that holds now; null: this is the first
  replaces: string | null;
}

// Each below: OrderNotFound for the order. DocumentConflict: no offer is approved, something is missing, or the approval is
// not of the version asked for
export interface ConfirmationsService extends IssueService<DeliveryTerms, ConfirmationHead> {
  // DocumentNotFound for the offer
  choices(offerId: number): Promise<OfferChoices>;
  // In place of the one approved before. DocumentNotFound: the order has no such offer; DocumentInputError: the quantities
  // are not those of its products
  approve(orderId: number, approval: ApprovalBody): Promise<OrderConfirmations>;
  // DocumentConflict: a confirmation is given
  withdraw(orderId: number): Promise<OrderConfirmations>;
  given(orderId: number): Promise<OrderConfirmations>;
  draft(orderId: number, userId: number): Promise<ConfirmationDraft>;
}

// Written by the app alone, in these shapes
const offerContentOf = (content: Prisma.JsonValue) => content as unknown as OfferContent;
const contentOf = (content: Prisma.JsonValue) => content as unknown as ConfirmationContent;

interface HeadRow extends Omit<ConfirmationHead, "isReplaced"> {
  offerId: number;
  quantities: number[];
}

async function readConfirmations(db: Tx, orderId: number): Promise<OrderConfirmations> {
  const approval = await db.offerApproval.findUnique({
    where: { orderId }, select: { offerId: true, quantities: true, offer: { select: { number: true } } },
  });
  const rows = await db.$queryRaw<HeadRow[]>`
    SELECT id, number, to_char(issued_on, 'YYYY-MM-DD') AS "issuedOn", content ->> 'offerNumber' AS "offerNumber", content #>> '{sum,gross}' AS gross,
      offer_id AS "offerId", jsonb_path_query_array(content, '$.products[*].quantity') AS quantities
    FROM order_confirmation WHERE order_id = ${orderId} ORDER BY id DESC LIMIT ${MAX_GIVEN}`;
  const [newest] = rows;
  return {
    approved: approval && { offerId: approval.offerId, offerNumber: approval.offer.number, quantities: approval.quantities },
    confirmations: rows.map(({ id, number, issuedOn, offerNumber, gross }, index) => ({ id, number, issuedOn, offerNumber, gross, isReplaced: index > 0 })),
    isOutdated: Boolean(newest && approval && !isSameOrdered(newest, approval)),
  };
}

interface Source extends Approved {
  // The one that holds now
  last: { offerId: number; number: string; content: ConfirmationContent } | null;
}

async function readSource(db: Tx, orderId: number, userId: number): Promise<Source> {
  const approved = await readApproved(db, orderId, userId);
  const last = await db.orderConfirmation.findFirst({ where: { orderId }, orderBy: { id: "desc" }, select: { offerId: true, number: true, content: true } });
  return { ...approved, last: last && { ...last, content: contentOf(last.content) } };
}

function draftOf(orderId: number, { offerId, offer, version, seller, manager, last }: Source): ConfirmationDraft {
  const { client, vatPercent, productionTime } = offer.content;
  // The client of an order may be changed after a confirmation: what was written for one never goes out to another
  const written = last && addresseeOf(last.content.client) === addresseeOf(client) ? last.content : null;
  return {
    orderId, version, issuedOn: today(), offerNumber: offer.number, client: addressLines(client), isPerson: client.kind === "person", vatPercent,
    ...confirmedOrder(offer), manager, missing: missingParties(seller, manager), replaces: last?.number ?? null,
    // A correction starts from the one it corrects; the time it takes is the offer's own
    deliveryTime: last?.offerId === offerId ? last.content.deliveryTime : productionTime,
    deliveryAddress: written?.deliveryAddress ?? null, comment: written?.comment ?? null,
  };
}

// The content of the confirmation, where nothing stops it
function readyContent(approved: Approved, terms: DeliveryTerms, version: string): ConfirmationContent {
  const { offer, seller, manager } = approved;
  return confirmationContent({ offer, seller, manager: readyManager(approved, missingParties(seller, manager), version), terms });
}

export function createConfirmationsService(db: PrismaClient): ConfirmationsService {
  return {
    async choices(offerId) {
      const row = await db.offer.findUnique({ where: { id: offerId }, select: { content: true } });
      if (!row) throw new DocumentNotFound("no such offer");
      const { client, products } = offerContentOf(row.content);
      return {
        isPerson: client.kind === "person",
        products: products.map(({ title, features, printNote, discountPercent, prices }) => ({
          title, features, printNote, discountPercent, prices: prices.map((price) => ({ quantity: price.quantity, unitPrice: price.unitPrice, total: totalOf(price, client) })),
        })),
      };
    },

    approve: (orderId, { offerId, quantities }) => db.$transaction(async (tx) => {
      await lockOrder(tx, orderId);
      const offer = await tx.offer.findFirst({ where: { id: offerId, orderId }, select: { content: true } });
      if (!offer) throw new DocumentNotFound("no such offer of the order");
      if (!chosenPrices(offerContentOf(offer.content).products, quantities)) {
        throw new DocumentInputError("quantities: one of those offered for each product");
      }
      await tx.offerApproval.upsert({
        where: { orderId }, create: { orderId, offerId, quantities }, update: { offerId, quantities }, select: { orderId: true },
      });
      return readConfirmations(tx, orderId);
    }),

    withdraw: (orderId) => db.$transaction(async (tx) => {
      await lockOrder(tx, orderId);
      // The client has a confirmation of it in hand: another offer may take its place, nothing may not
      if (await tx.orderConfirmation.count({ where: { orderId } })) throw new DocumentConflict("confirmed", "approve another offer instead");
      await tx.offerApproval.deleteMany({ where: { orderId } });
      return readConfirmations(tx, orderId);
    }),

    async given(orderId) {
      await checkOrder(db, orderId);
      return readConfirmations(db, orderId);
    },

    draft: async (orderId, userId) => draftOf(orderId, await readSource(db, orderId, userId)),

    async preview(orderId, terms, version, userId) {
      const content = readyContent(await readApproved(db, orderId, userId), terms, version);
      return renderConfirmation({ number: null, issuedOn: today(), content });
    },

    issue: (orderId, terms, version, userId) => giveDocument(db, orderId, async (tx) => {
      const approved = await readApproved(tx, orderId, userId);
      const content = readyContent(approved, terms, version);
      const number = await takeNumber(tx, "order_confirmation");
      const issuedOn = today();
      const pdf = await renderConfirmation({ number, issuedOn, content });
      const { id } = await tx.orderConfirmation.create({
        data: {
          orderId, offerId: approved.offerId, number, issuedOn: new Date(issuedOn),
          content: content as unknown as Prisma.InputJsonObject, pdf: new Uint8Array(pdf),
        },
        select: { id: true },
      });
      return { id, number, issuedOn, offerNumber: content.offerNumber, gross: content.sum.gross, isReplaced: false };
    }),

    async file(id) {
      const row = await db.orderConfirmation.findUnique({ where: { id }, select: { number: true, pdf: true } });
      return row && { number: row.number, pdf: Buffer.from(row.pdf) };
    },
  };
}
