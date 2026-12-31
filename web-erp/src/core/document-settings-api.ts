// The admin's «Налаштування документів» (src/documents/settings-routes.ts, docs/integrations.md, «Документи»): the shapes
// copied from src/documents/settings.ts rather than imported
import { call, JSON_HEADERS } from "./api";

const TIMEOUT_MS = 15_000;
const PATH = "/api/admin/document-settings";

export const SETTING_TEXTS = [
  "name", "owner", "street", "postalCode", "city", "country", "phone", "email", "website", "vatId", "taxNumber", "bankName",
  "iban", "bic", "productionTime",
] as const;
export type SettingText = (typeof SETTING_TEXTS)[number];
export const SETTING_NUMBERS = ["vatPercent", "markupPercent", "prepaymentPercent", "offerValidDays", "paymentDays"] as const;
export type SettingNumber = (typeof SETTING_NUMBERS)[number];
export const NUMBERED_KINDS = ["client", "offer", "order_confirmation", "delivery_note", "invoice"] as const;
export type NumberedKind = (typeof NUMBERED_KINDS)[number];

export interface Series {
  prefix: string;
  nextNumber: number;
}

export interface DocumentSettings {
  // null: a text or the markup not set yet
  settings: Record<SettingText, string | null> & Record<SettingNumber, number | null>;
  numbering: Record<NumberedKind, Series>;
}

// Those changed; the rest stay as they are
export interface DocumentSettingsChange {
  settings?: Partial<DocumentSettings["settings"]>;
  numbering?: Partial<Record<NumberedKind, Partial<Series>>>;
}

export function fetchDocumentSettings(signal: AbortSignal): Promise<DocumentSettings> {
  return call<DocumentSettings>(PATH, {}, TIMEOUT_MS, [], signal);
}

export function saveDocumentSettings(change: DocumentSettingsChange): Promise<DocumentSettings> {
  return call<DocumentSettings>(PATH, { method: "PATCH", headers: JSON_HEADERS, body: JSON.stringify(change) }, TIMEOUT_MS, []);
}
