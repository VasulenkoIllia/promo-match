// The errors of the documents of an order and of their settings, each answered with a status of its own. Apart from the
// modules that read the database, so the routes do not load them.

// A setting that cannot be saved, with a message safe to show (src/documents/settings-routes.ts)
export class DocumentSettingsError extends Error {
  override name = "DocumentSettingsError";
}

// A request that cannot be taken, with a message safe to show: it names the field, never what was typed in it
export class DocumentInputError extends Error {
  override name = "DocumentInputError";
}

// The document, or what it is asked for with, is not in the database
export class DocumentNotFound extends Error {
  override name = "DocumentNotFound";
}

// Why an order gives no document after its offer as it is. not-approved: no offer of the order is approved; confirmed: a
// confirmation is given, so the approval may only be replaced; not-confirmed: no confirmation of what is approved is given;
// not-delivered: no delivery note of it; invoiced: the order has its invoice after the delivery; prepaid: it has the one
// before it; prepayment-differs, prepayment-exceeds: that one cannot be taken off what is approved now
// (src/invoices/content.ts, DeductionFault); missing: something the document needs is not there (src/documents/parties.ts,
// MissingParty); changed: the approval or the payments are not as the user saw them, or a document was given since; full:
// the invoice has all the payments it may have; not-overdue: it has nothing to be reminded of
export type DocumentConflictReason = "not-approved" | "confirmed" | "not-confirmed" | "not-delivered" | "invoiced" | "prepaid"
  | "prepayment-differs" | "prepayment-exceeds" | "missing" | "changed" | "full" | "not-overdue";

// The message starts with the reason: the screen has its own words for each
export class DocumentConflict extends Error {
  override name = "DocumentConflict";

  constructor(readonly reason: DocumentConflictReason, detail: string) {
    super(`${reason}: ${detail}`);
  }
}
