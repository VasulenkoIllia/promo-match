// The words of an order that take more than a key: money, where a purchase price is from, why there is no sum, and the
// errors of its calls. Pure: the words of the moment come in (core/words.ts).
import type { ApiFailure } from "./api";
import { amountOf } from "./format";
import type { OrderItem, OrderQuantity, OrderStatus } from "./orders-api";
import { amountText, defaultStatusText, type ErrorText, errorTextFor, isOneOf, statusErrorText } from "./text";
import type { StatusTone } from "@/lib/statuses";
import { momentText, type Words } from "./words";

export const ORDER_CURRENCY = "EUR";
const CENTS = { minimumFractionDigits: 2, maximumFractionDigits: 2 } as const;
const PERCENT_DIGITS = { maximumFractionDigits: 2 } as const;

// A cost, down to a hundredth of a cent
export function costText(words: Words, amount: string, currency = ORDER_CURRENCY): string {
  const value = amountOf(amount);
  return `${value === null ? amount : amountText(words, value)} ${currency}`;
}

// A price or a sum, in cents
export function moneyText({ format }: Words, amount: string): string {
  const value = amountOf(amount);
  return `${value === null ? amount : format.number(value, CENTS)} ${ORDER_CURRENCY}`;
}

export function percentText({ format }: Words, percent: string): string {
  const value = amountOf(percent);
  return `${value === null ? percent : format.number(value, PERCENT_DIGITS)} %`;
}

export const STATUS_TONES: Record<OrderStatus, StatusTone> = { open: "info", done: "success", cancelled: "neutral" };

// Where the purchase price is from, or why the user has to type it
export function purchaseNote(words: Words, { list, isPurchaseTyped }: Pick<OrderQuantity, "list" | "isPurchaseTyped">): string {
  const { t, format } = words;
  const price = list?.price ? costText(words, list.price.amount, list.price.currency) : null;
  if (isPurchaseTyped) return price === null ? t("orders.purchase.typed") : t("orders.purchase.typedOver", { price });
  if (list && price !== null) {
    return list.price?.currency === ORDER_CURRENCY
      ? t("orders.purchase.fromList", { at: momentText(words, list.readAt) }) : t("orders.purchase.foreign", { price });
  }
  if (list?.minimum != null) return t("orders.purchase.minimum", { formatted: format.number(list.minimum) });
  return t(list ? "orders.purchase.none" : "orders.purchase.noSupplier");
}

// "Supplier · code · SKU · colour, size", without what is not there
export function productLine({ supplierName, code, sku, color, size }: Pick<OrderItem, "supplierName" | "code" | "sku" | "color" | "size">): string {
  const look = [color, size].filter(Boolean).join(", ");
  return [supplierName, code, sku === code ? null : sku, look].filter(Boolean).join(" · ");
}

const ORDER_STATUS_CODES = [400, 403, 404, 409] as const;
export type OrderConflictWords = "itemsFull" | "quantityTwice" | "noListPrice" | "onlyQuantity";

// Another 409 of a quantity added, which «quantityTwice» does not name: a colleague has just added the last one it takes
// (src/orders/store.ts)
const PRODUCT_FULL = "a product has at most";

// conflict: what a 409 means for the call made
export function orderErrorOf(error: unknown, conflict?: OrderConflictWords): ErrorText {
  return errorTextFor(error, (failure: ApiFailure) => {
    if (conflict && failure.kind === "status" && failure.status === 409 && !failure.detail?.startsWith(PRODUCT_FULL)) return { message: ({ t }) => t(`orders.conflicts.${conflict}`), detail: null };
    return statusErrorText(failure, (status) => (isOneOf(ORDER_STATUS_CODES, status) ? ({ t }) => t(`orders.errors.${status}`) : defaultStatusText(status)));
  });
}
