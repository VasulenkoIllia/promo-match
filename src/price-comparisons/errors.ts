// The errors of the price comparisons, each answered with a status of its own (src/price-comparisons/routes.ts). Kept
// apart from the module that reads the database, so the routes do not load it.

// A request that cannot be taken, with a message safe to show the client
export class ComparisonInputError extends Error {
  override name = "ComparisonInputError";
}

// The comparison is not there, or a product is not in it, in the database or on sale
export class ComparisonNotFound extends Error {
  override name = "ComparisonNotFound";
}

// Every price of the comparison is there and recent, or no competitor's can be collected now
export class NothingToCollect extends Error {
  override name = "NothingToCollect";
}

// The comparison, or one row of it, holds as many products as it may
export class ComparisonFull extends Error {
  override name = "ComparisonFull";
}

// The supplier's model a row would stand for has a row already
export class AlreadyCompared extends Error {
  override name = "AlreadyCompared";
}
