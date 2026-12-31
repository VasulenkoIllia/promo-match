// The clients' errors, each answered with a status of its own (src/clients/routes.ts). Kept apart from the module that
// reads the database, so the routes do not load it.

// A request that cannot be taken, with a message safe to show: it names the field, never what was typed in it
export class ClientInputError extends Error {
  override name = "ClientInputError";
}

export class ClientNotFound extends Error {
  override name = "ClientNotFound";
}
