// The overview of the «Постачальники» screen and a supplier's card (src/suppliers/overview-routes.ts,
// settings-routes.ts; docs/integrations.md, «Постачальники»). The shapes are copied from src/suppliers/overview.ts,
// card.ts and settings.ts rather than imported.
import { call, JSON_HEADERS } from "./api";

const SUPPLIERS_TIMEOUT_MS = 30_000;
const SAVE_TIMEOUT_MS = 15_000;

export type RunStatus = "running" | "succeeded" | "failed";

export interface RunSummary {
  status: RunStatus;
  // ISO times
  startedAt: string;
  finishedAt: string | null;
}

export interface ImportSummary extends RunSummary {
  models: { created: number; changed: number; missing: number; reactivated: number } | null;
}

export interface PhotoTotals {
  inScope: number;
  ready: number;
  failed: number;
  pending: number;
}

export interface TextTotals {
  models: number;
  ready: number;
  stale: number;
  missing: number;
  withoutText: number;
}

export interface SupplierStatus {
  code: string;
  name: string;
  catalog: { models: number; variants: number; photos: number };
  lastImport: ImportSummary | null;
  lastSucceededAt: string | null;
  stock: { variants: number };
  vectors: { photos: PhotoTotals; texts: TextTotals; lastRun: RunSummary | null };
  categories: { paths: number; pathsWithout: number; modelsWithout: number };
  // When the import reads it; isSetUp false: the card has not been saved yet, the import leaves it out
  schedule: { isSetUp: boolean; isPaused: boolean; weekdays: number[]; importHour: number };
}

export interface SuppliersOverview {
  model: string;
  suppliers: SupplierStatus[];
}

// The card's settings (src/suppliers/settings.ts)
export interface SupplierSettings {
  isSetUp: boolean;
  isPaused: boolean;
  // ISO days, Monday 1
  weekdays: number[];
  // Kyiv's, 0 to 23: the import starts at :17 of it (IMPORT_MINUTE)
  importHour: number;
  // null for a supplier that takes no discount
  discountPercent: number | null;
  defaultDiscountPercent: number | null;
  notes: string | null;
  updatedAt: string | null;
  updatedBy: string | null;
}

export interface SettingsInput {
  isPaused: boolean;
  weekdays: number[];
  importHour: number;
  discountPercent: number | null;
  notes: string | null;
}

// A run of the import or the embeddings (src/suppliers/card.ts)
export interface RunView {
  id: number;
  kind: "catalog" | "embed";
  status: RunStatus;
  startedAt: string;
  finishedAt: string | null;
  models: ImportSummary["models"];
  discountPercent: number | null;
  embedded: { provider: string | null; photos: number; texts: number } | null;
  error: string | null;
}

export interface SupplierCard {
  model: string;
  supplier: SupplierStatus;
  settings: SupplierSettings;
  runs: RunView[];
  // The discount the prices in the database were made with; null: unknown or none
  lastImportDiscount: number | null;
}

export function fetchSuppliers(signal: AbortSignal): Promise<SuppliersOverview> {
  return call<SuppliersOverview>("/api/suppliers", {}, SUPPLIERS_TIMEOUT_MS, ["suppliers"], signal);
}

export function fetchSupplierCard(code: string, signal: AbortSignal): Promise<SupplierCard> {
  return call<SupplierCard>(`/api/suppliers/${encodeURIComponent(code)}`, {}, SUPPLIERS_TIMEOUT_MS, ["runs"], signal);
}

// Only the settings changed: what is left out stays as the server has it, another admin's change with it
export function saveSupplierSettings(code: string, change: Partial<SettingsInput>): Promise<SupplierSettings> {
  return call<SupplierSettings>(`/api/admin/suppliers/${encodeURIComponent(code)}/settings`, {
    method: "PUT",
    headers: JSON_HEADERS,
    body: JSON.stringify(change),
  }, SAVE_TIMEOUT_MS, ["weekdays"]);
}
