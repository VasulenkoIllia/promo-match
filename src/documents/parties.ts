// Who gives a document of an order and whom it is made out to (docs/integrations.md, «Документи»): the fields a document
// keeps of both, each named one by one. Pure.
import type { ClientKind, Salutation } from "../generated/prisma/enums.js";

// As document_settings has them
export const SELLER_FIELDS = [
  "name", "owner", "street", "postalCode", "city", "country", "phone", "email", "website", "vatId", "taxNumber", "bankName", "iban", "bic",
] as const;
export type Seller = Record<(typeof SELLER_FIELDS)[number], string | null>;
export const SELLER_SELECT = Object.fromEntries(SELLER_FIELDS.map((key) => [key, true])) as Record<(typeof SELLER_FIELDS)[number], true>;

// The client's phone, email and site are not printed, so they are not kept
export interface Recipient {
  kind: ClientKind;
  salutation: Salutation | null;
  companyName: string | null;
  firstName: string | null;
  lastName: string | null;
  street: string | null;
  postalCode: string | null;
  city: string | null;
  country: string | null;
}

// What no document goes out without: our name, and that of the user who gives it
export type MissingParty = "no-seller" | "no-manager";

export function missingParties(seller: Pick<Seller, "name">, manager: string | null): MissingParty[] {
  return [...(seller.name === null ? ["no-seller" as const] : []), ...(manager === null ? ["no-manager" as const] : [])];
}
