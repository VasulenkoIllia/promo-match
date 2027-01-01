// The invoice of an order before its delivery (stage 10, step 6, docs/integrations.md, «Рахунки й оплати»; owner's decisions
// 2027-01-01): of a part of the sum or of all of it, one an order, and only after a confirmation of what is approved. The
// one after the delivery takes it off (src/invoices/store.ts).
import { readyManager, type Tx } from "../documents/approved.js";
import { DocumentConflict, DocumentInputError } from "../documents/errors.js";
import type { Sum } from "../documents/paper.js";
import { missingForInvoice } from "../documents/parties.js";
import { type Confirmed, readConfirmed } from "../delivery-notes/store.js";
import { prepaymentContent, prepaymentParts } from "./content.js";
import { commonDraft, type CommonDraft, type MakeInvoice, readInvoiceDefaults } from "./making.js";
import { renderPrepayment } from "./pdf.js";
import type { PrepaymentTerms } from "./request.js";

// The invoice before the delivery, as it would go out now
export interface PrepaymentDraft extends CommonDraft, Pick<PrepaymentTerms, "percent" | "paymentDays"> {
  confirmationNumber: string;
  // What each percent of the sum comes to, from 1 to 100
  parts: Sum[];
}

async function readSource(db: Tx, orderId: number, userId: number): Promise<Confirmed> {
  const given = await db.invoice.findFirst({ where: { orderId }, orderBy: { id: "desc" }, select: { kind: true } });
  if (given) throw new DocumentConflict(given.kind === "prepayment" ? "prepaid" : "invoiced", "the order has its invoice");
  return readConfirmed(db, orderId, userId);
}

export async function prepaymentDraft(db: Tx, orderId: number, userId: number): Promise<PrepaymentDraft> {
  const { approved, confirmation } = await readSource(db, orderId, userId);
  const { paymentDays, prepaymentPercent } = await readInvoiceDefaults(db);
  return {
    ...commonDraft(orderId, approved), confirmationNumber: confirmation.number, percent: prepaymentPercent, paymentDays, parts: prepaymentParts(approved.offer),
  };
}

export const makePrepayment: MakeInvoice<PrepaymentTerms> = async (db, orderId, terms, version, userId) => {
  const { approved, confirmation } = await readSource(db, orderId, userId);
  const { offer, seller, manager } = approved;
  const content = prepaymentContent({
    confirmationNumber: confirmation.number, offer, seller, manager: readyManager(approved, missingForInvoice(seller, manager), version), terms,
  });
  const { gross } = content.sum;
  if (Number(gross) === 0) throw new DocumentInputError("percent: it comes to nothing");
  return { kind: "prepayment", source: { confirmationId: confirmation.id }, content, gross, render: (head) => renderPrepayment({ ...head, content }) };
};
