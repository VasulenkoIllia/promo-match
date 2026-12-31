// The clients of the orders, stage 10 (src/clients/routes.ts, docs/integrations.md, «Документи»): the shapes copied from
// src/clients/request.ts and store.ts rather than imported. Personal data: what is looked for goes in a body, never in
// an address, the page's own included.
import { call, JSON_HEADERS } from "./api";

const CLIENTS_TIMEOUT_MS = 15_000;

export const CLIENT_KINDS = ["organisation", "person"] as const;
export type ClientKind = (typeof CLIENT_KINDS)[number];
export const SALUTATIONS = ["mr", "ms"] as const;
export type Salutation = (typeof SALUTATIONS)[number];

export const CLIENT_TEXTS = [
  "companyName", "firstName", "lastName", "street", "postalCode", "city", "country", "phone", "email", "website",
] as const;
export type ClientText = (typeof CLIENT_TEXTS)[number];

export interface ClientEntry extends Record<ClientText, string | null> {
  id: number;
  number: string;
  kind: ClientKind;
  // Of the person, or of the organisation's contact
  salutation: Salutation | null;
  isArchived: boolean;
}

export interface ClientsPage {
  total: number;
  page: number;
  pageSize: number;
  items: ClientEntry[];
}

export interface ClientsQuery {
  text?: string;
  isArchivedShown?: boolean;
  page?: number;
}

// The fields to change; null clears one. A new client needs its kind
export type ClientChange = Partial<Omit<ClientEntry, "id" | "number">>;

export function fetchClientsPage(query: ClientsQuery, signal: AbortSignal): Promise<ClientsPage> {
  return call<ClientsPage>("/api/clients/page", {
    method: "POST", headers: JSON_HEADERS, body: JSON.stringify(query),
  }, CLIENTS_TIMEOUT_MS, ["items"], signal);
}

export function createClient(fields: ClientChange): Promise<ClientEntry> {
  return call<ClientEntry>("/api/clients", {
    method: "POST", headers: JSON_HEADERS, body: JSON.stringify(fields),
  }, CLIENTS_TIMEOUT_MS, []);
}

export function changeClient(id: number, change: ClientChange): Promise<ClientEntry> {
  return call<ClientEntry>(`/api/clients/${id}`, {
    method: "PATCH", headers: JSON_HEADERS, body: JSON.stringify(change),
  }, CLIENTS_TIMEOUT_MS, []);
}
