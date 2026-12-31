// The orders' errors, each answered with a status of its own (src/orders/routes.ts). Kept apart from the module that
// reads the database, so the routes do not load it.

// A request that cannot be taken, with a message safe to show: it names the field, never what was typed in it
export class OrderInputError extends Error {
  override name = "OrderInputError";
}

// The order, its product or quantity, the client or the product to add is not in the database
export class OrderNotFound extends Error {
  override name = "OrderNotFound";
}

// The order as it is now does not take the change: it is full, the quantity is there already or is the only one, or the
// price list has no price to take
export class OrderConflict extends Error {
  override name = "OrderConflict";
}
