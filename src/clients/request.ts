// The input of the clients API (docs/integrations.md, «Документи»): the JSON schemas of src/clients/routes.ts, then what
// they cannot check. The text to look for comes in a body, never in a URL: it is a name, an email or a phone.
import { ClientKind, Salutation } from "../generated/prisma/enums.js";
import { ClientInputError } from "./errors.js";

const MAX_ID = 2_147_483_647;
const MAX_TEXT_CHARS = 200;
const MAX_SEARCH_CHARS = 100;
const MAX_WORDS = 5;
const MAX_PAGE = 1_000;
// Postgres text cannot hold it: the write would fail with a 500
const NO_NUL = "^[^\\u0000]*$";
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// The fields typed as text; an empty one is stored as none
export const CLIENT_TEXTS = [
  "companyName", "firstName", "lastName", "street", "postalCode", "city", "country", "phone", "email", "website",
] as const;
export type ClientText = (typeof CLIENT_TEXTS)[number];

export interface ClientFields extends Record<ClientText, string | null> {
  kind: ClientKind;
  // Of the person, or of the organisation's contact
  salutation: Salutation | null;
}

export interface ClientChange {
  // Those the body names; the rest stay as they are
  fields: Partial<ClientFields>;
  isArchived?: boolean;
}

const FIELDS = {
  kind: { type: "string", enum: Object.values(ClientKind) },
  salutation: { type: ["string", "null"], enum: [...Object.values(Salutation), null] },
  ...Object.fromEntries(CLIENT_TEXTS.map((key) => [key, { type: ["string", "null"], maxLength: MAX_TEXT_CHARS, pattern: NO_NUL }])),
};

export const newClientBodySchema = {
  type: "object", additionalProperties: false, required: ["kind"], properties: FIELDS,
};

// The fields to change, at least one; the rest stay as they are
export const changeClientBodySchema = {
  type: "object", additionalProperties: false, minProperties: 1,
  // enum without type: null is refused, not made false, which would take the client out of the archive
  properties: { ...FIELDS, isArchived: { enum: [true, false] } },
};

export type ClientBody = Partial<ClientFields> & { isArchived?: boolean };

export const clientParamsSchema = {
  type: "object", required: ["clientId"], properties: { clientId: { type: "integer", minimum: 1, maximum: MAX_ID } },
} as const;

export interface ClientParams {
  clientId: number;
}

export const clientsPageBodySchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    text: { type: "string", maxLength: MAX_SEARCH_CHARS, pattern: NO_NUL },
    isArchivedShown: { type: "boolean" },
    page: { type: "integer", minimum: 1, maximum: MAX_PAGE },
  },
} as const;

export interface ClientsPageBody {
  text?: string;
  isArchivedShown?: boolean;
  page?: number;
}

export interface ClientsQuery {
  // Each is in one of the client's texts or in its number, whatever the case
  words: string[];
  isArchivedShown: boolean;
  page: number;
}

export function parseClientsQuery(body: ClientsPageBody): ClientsQuery {
  const words = [...new Set((body.text ?? "").toLowerCase().split(/\s+/).filter(Boolean))];
  if (words.length > MAX_WORDS) throw new ClientInputError(`at most ${MAX_WORDS} words, got ${words.length}`);
  return { words, isArchivedShown: body.isArchivedShown ?? false, page: body.page ?? 1 };
}

// What a body sets, its texts tidied; an absent key stays absent
export function parseClientChange(body: ClientBody): ClientChange {
  const { isArchived, ...fields } = body;
  for (const key of CLIENT_TEXTS) {
    const text = fields[key];
    if (text !== undefined) fields[key] = text?.replaceAll(/\s+/g, " ").trim() || null;
  }
  if (fields.email && !EMAIL.test(fields.email)) throw new ClientInputError("the email is not an email address");
  return { fields, ...(isArchived === undefined ? {} : { isArchived }) };
}

const NO_FIELDS: Omit<ClientFields, "kind"> = {
  salutation: null, companyName: null, firstName: null, lastName: null, street: null, postalCode: null, city: null,
  country: null, phone: null, email: null, website: null,
};

// The client as it will be stored, a change put over what it was (nothing for a new one). A document is made out to the
// organisation's name or the person's last name, so one of them is there; a person has no organisation's name.
export function clientFieldsOf(was: ClientFields | null, change: Partial<ClientFields>): ClientFields {
  const kind = change.kind ?? was?.kind;
  if (!kind) throw new ClientInputError("say whether the client is a person or an organisation");
  const merged = { ...NO_FIELDS, ...was, ...change, kind };
  if (kind === "person") {
    // From a form opened before the client became a person: dropped here, it would be lost with a 200
    if (change.companyName) throw new ClientInputError("a private person has no organisation's name");
    merged.companyName = null;
  }
  if (kind === "organisation" && !merged.companyName) throw new ClientInputError("give the organisation a name");
  if (kind === "person" && !merged.lastName) throw new ClientInputError("give the person a last name");
  return merged;
}
