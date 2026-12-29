// The competitors' discount on an order placed online (src/competitors/online-discount-routes.ts), on «Постачальники»
import { call, JSON_HEADERS } from "./api";

const TIMEOUT_MS = 10_000;
const PERCENT = /^\d{1,2}$/;

export interface OnlineDiscount {
  code: string;
  name: string;
  // 0: turned off, the prices show no second line
  percent: number;
  defaultPercent: number;
  updatedAt: string | null;
  updatedBy: string | null;
}

export interface OnlineDiscounts {
  competitors: OnlineDiscount[];
}

// The field as typed; null for anything but a whole percent from 0 to 99, which the API refuses
export function parsePercent(value: string): number | null {
  const trimmed = value.trim();
  return PERCENT.test(trimmed) ? Number(trimmed) : null;
}

export function fetchOnlineDiscounts(signal: AbortSignal): Promise<OnlineDiscounts> {
  return call<OnlineDiscounts>("/api/competitors/online-discounts", {}, TIMEOUT_MS, ["competitors"], signal);
}

export function saveOnlineDiscount(code: string, percent: number): Promise<OnlineDiscount> {
  return call<OnlineDiscount>(`/api/admin/competitors/${encodeURIComponent(code)}/online-discount`, {
    method: "PUT", headers: JSON_HEADERS, body: JSON.stringify({ percent }),
  }, TIMEOUT_MS, []);
}
