// The errors of the price comparisons, each answered with a status of its own (src/price-comparisons/routes.ts). Kept
// apart from the module that reads the database, so the routes do not load it.

// A request that cannot be taken, with a message safe to show the client
export class ComparisonInputError extends Error {
  override name = "ComparisonInputError";
}

// The comparison or the product to add is not in the database
export class ComparisonNotFound extends Error {
  override name = "ComparisonNotFound";
}

// The comparison holds as many products as it may
export class ComparisonFull extends Error {
  override name = "ComparisonFull";
}
