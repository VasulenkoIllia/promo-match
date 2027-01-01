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

// Of an address on a document: no street or no city. An invoice and a delivery note go out all the same, and their page says so
export const isAddressMissing = ({ street, city }: Pick<Recipient, "street" | "city">): boolean => street === null || city === null;

// What a document does not go out without. Every one: our name, and that of the user who gives it. An invoice: our address
// and a tax number too, which the law asks of it (§ 14 UStG), and the IBAN its text sends the client to
export type MissingParty = "no-seller" | "no-manager" | "no-address" | "no-tax-number" | "no-iban";

export function missingParties(seller: Pick<Seller, "name">, manager: string | null): MissingParty[] {
  return [...(seller.name === null ? ["no-seller" as const] : []), ...(manager === null ? ["no-manager" as const] : [])];
}

export function missingForInvoice(seller: Seller, manager: string | null): MissingParty[] {
  const { street, postalCode, city, vatId, taxNumber, iban } = seller;
  return [
    ...missingParties(seller, manager),
    ...([street, postalCode, city].includes(null) ? ["no-address" as const] : []),
    ...(vatId === null && taxNumber === null ? ["no-tax-number" as const] : []),
    ...(iban === null ? ["no-iban" as const] : []),
  ];
}
