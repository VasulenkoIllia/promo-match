// The errors of a pair put or taken off by hand, each answered with a status of its own (src/catalog/routes.ts). Kept
// apart from the module that reads the database, so the routes do not load it.

// The two are not a competitor's product and a supplier's model
export class MatchInputError extends Error {
  override name = "MatchInputError";
}

// One of the two is not in the catalogue, or is off sale and cannot be paired
export class MatchNotFound extends Error {
  override name = "MatchNotFound";
}

// One of the two has as many pairs as its card shows
export class MatchesFull extends Error {
  override name = "MatchesFull";
}
