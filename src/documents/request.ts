// What the requests for the documents of an order share (docs/integrations.md, «Документи»): the parts of their JSON
// schemas, then what a schema cannot check.
import { tidiedText } from "../own-products/request.js";
import { DocumentInputError } from "./errors.js";

const MAX_ADDRESS_CHARS = 500;
// More is no address, and would push the rest off the page
const MAX_ADDRESS_LINES = 8;
// Postgres text cannot hold it: the write would fail with a 500
const NO_NUL = "^[^\\u0000]*$";

export const textSchema = (maxLength: number) => ({ type: ["string", "null"], maxLength, pattern: NO_NUL });
export const addressSchema = textSchema(MAX_ADDRESS_CHARS);
// Of the draft: a document is of what the user has seen
export const versionSchema = { type: "string", format: "date-time" };

// A line each; null: the client's own
export function parseAddress(text: string | null): string | null {
  const address = tidiedText(text ?? "");
  if (address && address.split("\n").length > MAX_ADDRESS_LINES) throw new DocumentInputError(`deliveryAddress: at most ${MAX_ADDRESS_LINES} lines`);
  return address;
}
