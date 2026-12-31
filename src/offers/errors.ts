// The offers' errors, each answered with a status of its own (src/offers/routes.ts). Kept apart from the module that
// reads the database, so the routes do not load it.

// A request that cannot be taken, with a message safe to show: it names the field, never what was typed in it
export class OfferInputError extends Error {
  override name = "OfferInputError";
}

// The product, the photo or the offer is not in the database
export class OfferNotFound extends Error {
  override name = "OfferNotFound";
}

// What stops the offer. missing: something it needs is not there (src/offers/content.ts, Missing); changed: the order is not
// as the user saw it; photo: a photo of the catalogue did not come; photos-full: the product has as many as it takes;
// size: the photos are too much for one file
export type OfferConflictReason = "missing" | "changed" | "photo" | "photos-full" | "size";

// The order as it is now gives no offer. The message starts with the reason: the screen has its own words for each
export class OfferConflict extends Error {
  override name = "OfferConflict";

  constructor(readonly reason: OfferConflictReason, detail: string) {
    super(`${reason}: ${detail}`);
  }
}
