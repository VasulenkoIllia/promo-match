// The offer of an order its client has agreed to, and the confirmations given of it (stage 10, step 4,
// docs/integrations.md, «Підтвердження»; owner's decisions 2027-01-01). One offer is approved at a time, with one quantity
// of each product; a confirmation given is a row that never changes, its PDF in it, and the newest one holds.
import { takeNumber } from "../documents/numbering.js";
import { addressLines } from "../documents/german.js";
import type { Sum } from "../documents/paper.js";
import { type MissingParty, missingParties, type Recipient, type Seller, SELLER_SELECT } from "../documents/parties.js";
import type { Prisma, PrismaClient } from "../generated/prisma/client.js";
import type { OfferContent, OfferProduct } from "../offers/content.js";
import { today } from "../offers/request.js";
import { OrderNotFound } from "../orders/errors.js";
import {
  type ApprovedOffer, chosenPrices, type ConfirmationContent, confirmationContent, type ConfirmedProduct, confirmedOrder, totalOf,
} from "./content.js";
import { ConfirmationConflict, ConfirmationInputError, ConfirmationNotFound } from "./errors.js";
import { renderConfirmation } from "./pdf.js";
import type { ApprovalBody, DeliveryTerms } from "./request.js";

type Tx = Prisma.TransactionClient;

const SETTINGS_ID = 1;
// Of one order on screen; more than anyone gives
const MAX_CONFIRMATIONS = 100;
// The PDF is drawn inside it, 50 products at the most
const ISSUE_TIMEOUT_MS = 30_000;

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
  products: ConfirmedProduct[];
  sum: Sum;
  manager: string | null;
  // What there is no confirmation without
  missing: MissingParty[];
  // The number of the one that holds now; null: this is the first
  replaces: string | null;
}

export interface ConfirmationFile {
  number: string;
  pdf: Buffer;
}

// Each below: OrderNotFound for the order
export interface ConfirmationsService {
  // ConfirmationNotFound for the offer
  choices(offerId: number): Promise<OfferChoices>;
  // In place of the one approved before. ConfirmationNotFound: the order has no such offer; ConfirmationInputError: the
  // quantities are not those of its products
  approve(orderId: number, approval: ApprovalBody): Promise<OrderConfirmations>;
  // ConfirmationConflict: a confirmation is given
  withdraw(orderId: number): Promise<OrderConfirmations>;
  confirmations(orderId: number): Promise<OrderConfirmations>;
  // Each of the three, ConfirmationConflict: nothing is approved; the last two also where something is missing, or the
  // approval is not of this version
  draft(orderId: number, userId: number): Promise<ConfirmationDraft>;
  preview(orderId: number, terms: DeliveryTerms, version: string, userId: number): Promise<Buffer>;
  issue(orderId: number, terms: DeliveryTerms, version: string, userId: number): Promise<ConfirmationHead>;
  file(confirmationId: number): Promise<ConfirmationFile | null>;
}

// Written by the app alone, in these shapes
const offerContentOf = (content: Prisma.JsonValue) => content as unknown as OfferContent;
const contentOf = (content: Prisma.JsonValue) => content as unknown as ConfirmationContent;

async function checkOrder(db: Tx, orderId: number): Promise<void> {
  if (!await db.clientOrder.count({ where: { id: orderId } })) throw new OrderNotFound("no such order");
}

// One approval or confirmation of an order at a time. Not marked changed (src/orders/store.ts, holdOrder): neither changes
// what its next offer says
async function lockOrder(tx: Tx, orderId: number): Promise<void> {
  const rows = await tx.$queryRaw<unknown[]>`SELECT id FROM client_order WHERE id = ${orderId} FOR UPDATE`;
  if (!rows.length) throw new OrderNotFound("no such order");
}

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
    FROM order_confirmation WHERE order_id = ${orderId} ORDER BY id DESC LIMIT ${MAX_CONFIRMATIONS}`;
  const [newest] = rows;
  return {
    approved: approval && { offerId: approval.offerId, offerNumber: approval.offer.number, quantities: approval.quantities },
    confirmations: rows.map(({ id, number, issuedOn, offerNumber, gross }, index) => ({ id, number, issuedOn, offerNumber, gross, isReplaced: index > 0 })),
    isOutdated: Boolean(newest && approval && (newest.offerId !== approval.offerId || newest.quantities.join() !== approval.quantities.join())),
  };
}

interface Source {
  offerId: number;
  offer: ApprovedOffer;
  version: string;
  seller: Seller;
  manager: string | null;
  // The one that holds now
  last: { offerId: number; number: string; content: ConfirmationContent } | null;
}

async function readSource(db: Tx, orderId: number, userId: number): Promise<Source> {
  const approval = await db.offerApproval.findUnique({
    where: { orderId }, select: { quantities: true, updatedAt: true, offer: { select: { id: true, number: true, content: true } } },
  });
  if (!approval) {
    await checkOrder(db, orderId);
    throw new ConfirmationConflict("not-approved", "approve an offer first");
  }
  const { offer, quantities, updatedAt } = approval;
  // One after another: a transaction has one connection
  const seller = await db.documentSettings.findUniqueOrThrow({ where: { id: SETTINGS_ID }, select: SELLER_SELECT });
  const profile = await db.userProfile.findUnique({ where: { userId }, select: { name: true } });
  const last = await db.orderConfirmation.findFirst({ where: { orderId }, orderBy: { id: "desc" }, select: { offerId: true, number: true, content: true } });
  return {
    offerId: offer.id, offer: { number: offer.number, content: offerContentOf(offer.content), quantities }, version: updatedAt.toISOString(), seller,
    manager: profile?.name ?? null, last: last && { ...last, content: contentOf(last.content) },
  };
}

// The firm, or the person: a street put right leaves the client the same
const addresseeOf = (recipient: Recipient): string | undefined => addressLines(recipient)[0];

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
function readyContent({ offer, version: current, seller, manager }: Source, terms: DeliveryTerms, version: string): ConfirmationContent {
  // Something missing first: the user has to see to it whatever the version
  if (seller.name === null || manager === null) throw new ConfirmationConflict("missing", missingParties(seller, manager).join(", "));
  if (Date.parse(current) !== Date.parse(version)) throw new ConfirmationConflict("changed", "read the approval again");
  return confirmationContent({ offer, seller, manager, terms });
}

export function createConfirmationsService(db: PrismaClient): ConfirmationsService {
  return {
    async choices(offerId) {
      const row = await db.offer.findUnique({ where: { id: offerId }, select: { content: true } });
      if (!row) throw new ConfirmationNotFound("no such offer");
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
      if (!offer) throw new ConfirmationNotFound("no such offer of the order");
      if (!chosenPrices(offerContentOf(offer.content).products, quantities)) {
        throw new ConfirmationInputError("quantities: one of those offered for each product");
      }
      await tx.offerApproval.upsert({
        where: { orderId }, create: { orderId, offerId, quantities }, update: { offerId, quantities }, select: { orderId: true },
      });
      return readConfirmations(tx, orderId);
    }),

    withdraw: (orderId) => db.$transaction(async (tx) => {
      await lockOrder(tx, orderId);
      // The client has a confirmation of it in hand: another offer may take its place, nothing may not
      if (await tx.orderConfirmation.count({ where: { orderId } })) throw new ConfirmationConflict("confirmed", "approve another offer instead");
      await tx.offerApproval.deleteMany({ where: { orderId } });
      return readConfirmations(tx, orderId);
    }),

    async confirmations(orderId) {
      await checkOrder(db, orderId);
      return readConfirmations(db, orderId);
    },

    draft: async (orderId, userId) => draftOf(orderId, await readSource(db, orderId, userId)),

    async preview(orderId, terms, version, userId) {
      const content = readyContent(await readSource(db, orderId, userId), terms, version);
      return renderConfirmation({ number: null, issuedOn: today(), content });
    },

    issue: (orderId, terms, version, userId) => db.$transaction(async (tx) => {
      await lockOrder(tx, orderId);
      const source = await readSource(tx, orderId, userId);
      const content = readyContent(source, terms, version);
      const number = await takeNumber(tx, "order_confirmation");
      const issuedOn = today();
      const pdf = await renderConfirmation({ number, issuedOn, content });
      const { id } = await tx.orderConfirmation.create({
        data: {
          orderId, offerId: source.offerId, number, issuedOn: new Date(issuedOn),
          content: content as unknown as Prisma.InputJsonObject, pdf: new Uint8Array(pdf),
        },
        select: { id: true },
      });
      // The same request sent twice has an old version the second time, and gives no second confirmation
      await tx.offerApproval.update({ where: { orderId }, data: { updatedAt: new Date() }, select: { orderId: true } });
      return { id, number, issuedOn, offerNumber: source.offer.number, gross: content.sum.gross, isReplaced: false };
    }, { timeout: ISSUE_TIMEOUT_MS }),

    async file(confirmationId) {
      const row = await db.orderConfirmation.findUnique({ where: { id: confirmationId }, select: { number: true, pdf: true } });
      return row && { number: row.number, pdf: Buffer.from(row.pdf) };
    },
  };
}
