// The errors of the approval and the confirmations, each answered with a status of its own (src/confirmations/routes.ts).
// Kept apart from the module that reads the database, so the routes do not load it.

// A request that cannot be taken, with a message safe to show: it names the field, never what was typed in it
export class ConfirmationInputError extends Error {
  override name = "ConfirmationInputError";
}

// The offer, or the offer of this order, is not in the database
export class ConfirmationNotFound extends Error {
  override name = "ConfirmationNotFound";
}

// not-approved: no offer of the order is approved; confirmed: a confirmation is given, so the approval may only be replaced;
// missing: something a confirmation needs is not there (src/documents/parties.ts, MissingParty); changed: the approval is not
// as the user saw it, or a confirmation was given since
export type ConfirmationConflictReason = "not-approved" | "confirmed" | "missing" | "changed";

// The message starts with the reason: the screen has its own words for each
export class ConfirmationConflict extends Error {
  override name = "ConfirmationConflict";

  constructor(readonly reason: ConfirmationConflictReason, detail: string) {
    super(`${reason}: ${detail}`);
  }
}
