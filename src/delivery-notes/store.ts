// The delivery notes of an order (stage 10, step 5, docs/integrations.md, «Накладні»; owner's decisions 2027-01-01). One is
// for all that was ordered, and only after a confirmation of it. One given is a row that never changes, its PDF in it; a
// wrong one is replaced by the next, and the newest one holds.
import { type Approved, checkOrder, giveDocument, isSameOrdered, MAX_GIVEN, type Ordered, readApproved, readyManager, type Tx } from "../documents/approved.js";
import { today } from "../documents/days.js";
import { DocumentConflict } from "../documents/errors.js";
import { addressLines } from "../documents/german.js";
import type { IssueService } from "../documents/issue-routes.js";
import { takeNumber } from "../documents/numbering.js";
import { isAddressMissing, type MissingParty, missingParties } from "../documents/parties.js";
import type { ListedProduct } from "../documents/product-table.js";
import type { Prisma, PrismaClient } from "../generated/prisma/client.js";
import { deliveredProducts, type DeliveryNoteContent, deliveryNoteContent } from "./content.js";
import { renderDeliveryNote } from "./pdf.js";
import type { DeliveryNoteTerms } from "./request.js";

export interface DeliveryNoteHead {
  id: number;
  number: string;
  issuedOn: string;
  confirmationNumber: string;
  // A newer one holds in its place
  isReplaced: boolean;
}

export interface OrderDeliveryNotes {
  // The newest first
  deliveryNotes: DeliveryNoteHead[];
  // The newest is not of what is approved now: another one is to be given
  isOutdated: boolean;
  // A confirmation of what is approved now is given, so the next one can be
  isReady: boolean;
}

// The next delivery note of an order, as it would go out now
export interface DeliveryNoteDraft extends DeliveryNoteTerms {
  orderId: number;
  // When the approval changed or a document of it was given last: what the preview and the note are asked for with
  version: string;
  // YYYY-MM-DD
  issuedOn: string;
  confirmationNumber: string;
  // The client as the offer has it, a line each
  client: string[];
  // The offer has no street or no city of the client, so the note has no address of theirs either
  isAddressMissing: boolean;
  products: ListedProduct[];
  manager: string | null;
  // What there is no delivery note without
  missing: MissingParty[];
  // The number of the one that holds now; null: this is the first
  replaces: string | null;
  // The number of the invoice after the delivery given already, which goes on naming the note it was made of; null: none
  invoice: string | null;
}

// DocumentConflict: what is approved has no confirmation, something is missing, or the approval is not of the version asked
// for
export interface DeliveryNotesService extends IssueService<DeliveryNoteTerms, DeliveryNoteHead> {
  given(orderId: number): Promise<OrderDeliveryNotes>;
  draft(orderId: number, userId: number): Promise<DeliveryNoteDraft>;
}

interface ConfirmationRow extends Ordered {
  id: number;
  number: string;
  deliveryAddress: string | null;
}

// The confirmation that holds; undefined: none is given
export async function newestConfirmation(db: Tx, orderId: number): Promise<ConfirmationRow | undefined> {
  const [row] = await db.$queryRaw<ConfirmationRow[]>`
    SELECT id, number, content ->> 'deliveryAddress' AS "deliveryAddress", offer_id AS "offerId",
      jsonb_path_query_array(content, '$.products[*].quantity') AS quantities
    FROM order_confirmation WHERE order_id = ${orderId} ORDER BY id DESC LIMIT 1`;
  return row;
}

interface NoteRow extends Ordered, Omit<DeliveryNoteHead, "isReplaced"> {}

async function readDeliveryNotes(db: Tx, orderId: number): Promise<OrderDeliveryNotes> {
  const approval = await db.offerApproval.findUnique({ where: { orderId }, select: { offerId: true, quantities: true } });
  const confirmation = await newestConfirmation(db, orderId);
  const rows = await db.$queryRaw<NoteRow[]>`
    SELECT n.id, n.number, to_char(n.issued_on, 'YYYY-MM-DD') AS "issuedOn", c.number AS "confirmationNumber", c.offer_id AS "offerId",
      jsonb_path_query_array(c.content, '$.products[*].quantity') AS quantities
    FROM delivery_note n JOIN order_confirmation c ON c.id = n.confirmation_id
    WHERE n.order_id = ${orderId} ORDER BY n.id DESC LIMIT ${MAX_GIVEN}`;
  const [newest] = rows;
  return {
    deliveryNotes: rows.map(({ id, number, issuedOn, confirmationNumber }, index) => ({ id, number, issuedOn, confirmationNumber, isReplaced: index > 0 })),
    isOutdated: Boolean(newest && approval && !isSameOrdered(newest, approval)),
    isReady: Boolean(confirmation && approval && isSameOrdered(confirmation, approval)),
  };
}

export interface Confirmed {
  approved: Approved;
  confirmation: ConfirmationRow;
}

// What is approved and the confirmation of it: what a delivery note and an invoice before the delivery are made of.
// DocumentConflict: there is none
export async function readConfirmed(db: Tx, orderId: number, userId: number): Promise<Confirmed> {
  const approved = await readApproved(db, orderId, userId);
  const confirmation = await newestConfirmation(db, orderId);
  if (!confirmation || !isSameOrdered(confirmation, approved)) throw new DocumentConflict("not-confirmed", "give a confirmation of what is approved first");
  return { approved, confirmation };
}

// The content of the delivery note, where nothing stops it
function readyContent({ approved, confirmation }: Confirmed, { deliveryAddress }: DeliveryNoteTerms, version: string): DeliveryNoteContent {
  const { offer, seller, manager } = approved;
  return deliveryNoteContent({
    confirmationNumber: confirmation.number, offer, seller, manager: readyManager(approved, missingParties(seller, manager), version), deliveryAddress,
  });
}

export function createDeliveryNotesService(db: PrismaClient): DeliveryNotesService {
  return {
    async given(orderId) {
      await checkOrder(db, orderId);
      return readDeliveryNotes(db, orderId);
    },

    async draft(orderId, userId) {
      const { approved: { offer, version, seller, manager }, confirmation } = await readConfirmed(db, orderId, userId);
      const last = await db.deliveryNote.findFirst({ where: { orderId }, orderBy: { id: "desc" }, select: { confirmationId: true, number: true, content: true } });
      const invoice = await db.invoice.findFirst({ where: { orderId, kind: { not: "prepayment" } }, orderBy: { id: "desc" }, select: { number: true } });
      // Written by the app alone, in this shape. A correction starts from the note it corrects, until a newer confirmation
      // names another address
      const corrected = last?.confirmationId === confirmation.id ? last.content as unknown as DeliveryNoteContent : null;
      return {
        orderId, version, issuedOn: today(), confirmationNumber: confirmation.number, client: addressLines(offer.content.client),
        isAddressMissing: isAddressMissing(offer.content.client),
        products: deliveredProducts(offer), manager, missing: missingParties(seller, manager), replaces: last?.number ?? null,
        invoice: invoice?.number ?? null,
        deliveryAddress: (corrected ?? confirmation).deliveryAddress,
      };
    },

    async preview(orderId, terms, version, userId) {
      const content = readyContent(await readConfirmed(db, orderId, userId), terms, version);
      return renderDeliveryNote({ number: null, issuedOn: today(), content });
    },

    issue: (orderId, terms, version, userId) => giveDocument(db, orderId, async (tx) => {
      const source = await readConfirmed(tx, orderId, userId);
      const content = readyContent(source, terms, version);
      const number = await takeNumber(tx, "delivery_note");
      const issuedOn = today();
      const pdf = await renderDeliveryNote({ number, issuedOn, content });
      const { id } = await tx.deliveryNote.create({
        data: {
          orderId, confirmationId: source.confirmation.id, number, issuedOn: new Date(issuedOn),
          content: content as unknown as Prisma.InputJsonObject, pdf: new Uint8Array(pdf),
        },
        select: { id: true },
      });
      return { id, number, issuedOn, confirmationNumber: content.confirmationNumber, isReplaced: false };
    }),

    async file(id) {
      const row = await db.deliveryNote.findUnique({ where: { id }, select: { number: true, pdf: true } });
      return row && { number: row.number, pdf: Buffer.from(row.pdf) };
    },
  };
}
