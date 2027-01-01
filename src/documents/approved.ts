// What every document after an offer is made of (docs/integrations.md, «Документи»): the offer of an order its client has
// agreed to, with our details as the settings have them now and the name of the user who gives it. Each is asked for with
// the version of the approval the user has seen, and giving one moves the version on.
import type { ApprovedOffer } from "../confirmations/content.js";
import type { Prisma, PrismaClient } from "../generated/prisma/client.js";
import type { OfferContent } from "../offers/content.js";
import { OrderNotFound } from "../orders/errors.js";
import { DocumentConflict } from "./errors.js";
import { type MissingParty, type Seller, SELLER_SELECT } from "./parties.js";

export type Tx = Prisma.TransactionClient;

const SETTINGS_ID = 1;
// The PDF is drawn inside it, 50 products at the most
export const GIVE_TIMEOUT_MS = 30_000;
// Of one order on screen; more than anyone gives
export const MAX_GIVEN = 100;

// What the client is to get: which offer, and how many of each of its products
export interface Ordered {
  offerId: number;
  quantities: number[];
}

export const isSameOrdered = (left: Ordered, right: Ordered): boolean =>
  left.offerId === right.offerId && left.quantities.join() === right.quantities.join();

export interface Approved extends Ordered {
  offer: ApprovedOffer;
  // When the approval changed or a document of it was given last
  version: string;
  // As the settings have it now: where to pay and whom to call may have changed since the offer
  seller: Seller;
  // null: the user has not given a name in «Мій акаунт»
  manager: string | null;
}

export async function checkOrder(db: Tx, orderId: number): Promise<void> {
  if (!await db.clientOrder.count({ where: { id: orderId } })) throw new OrderNotFound("no such order");
}

// One approval or document of an order at a time. Not marked changed (src/orders/store.ts, holdOrder): neither changes
// what its next offer says
export async function lockOrder(tx: Tx, orderId: number): Promise<void> {
  const rows = await tx.$queryRaw<unknown[]>`SELECT id FROM client_order WHERE id = ${orderId} FOR UPDATE`;
  if (!rows.length) throw new OrderNotFound("no such order");
}

// DocumentConflict: nothing is approved
export async function readApproved(db: Tx, orderId: number, userId: number): Promise<Approved> {
  const approval = await db.offerApproval.findUnique({
    where: { orderId }, select: { offerId: true, quantities: true, updatedAt: true, offer: { select: { number: true, content: true } } },
  });
  if (!approval) {
    await checkOrder(db, orderId);
    throw new DocumentConflict("not-approved", "approve an offer first");
  }
  const { offerId, offer, quantities, updatedAt } = approval;
  // One after another: a transaction has one connection
  const seller = await db.documentSettings.findUniqueOrThrow({ where: { id: SETTINGS_ID }, select: SELLER_SELECT });
  const profile = await db.userProfile.findUnique({ where: { userId }, select: { name: true } });
  return {
    offerId, quantities, version: updatedAt.toISOString(), seller, manager: profile?.name ?? null,
    // Written by the app alone, in this shape
    offer: { number: offer.number, content: offer.content as unknown as OfferContent, quantities },
  };
}

// Who gives the document, where nothing stops it
export function readyManager({ version: current, manager }: Approved, missing: MissingParty[], version: string): string {
  // Something missing first: the user has to see to it whatever the version
  if (missing.length || manager === null) throw new DocumentConflict("missing", missing.join(", "));
  if (Date.parse(current) !== Date.parse(version)) throw new DocumentConflict("changed", "read the approval again");
  return manager;
}

// Gives a document of the order: work reads what it is made of, takes its number and writes it, all in one transaction, so
// that a failure leaves no gap in the numbers. The same request sent twice has an old version the second time, and gives no
// second one
export function giveDocument<Head>(db: PrismaClient, orderId: number, work: (tx: Tx) => Promise<Head>): Promise<Head> {
  return db.$transaction(async (tx) => {
    await lockOrder(tx, orderId);
    const head = await work(tx);
    await tx.offerApproval.update({ where: { orderId }, data: { updatedAt: new Date() }, select: { orderId: true } });
    return head;
  }, { timeout: GIVE_TIMEOUT_MS });
}
