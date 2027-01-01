// The fields of an order as typed and as shown (pages/OrderPage.tsx), and the list's address. Pure: no sum is computed
// here, all of them come from the server.
import { typedEach } from "./price-choice";
import { wholeIn } from "./catalog-query";
import { ORDER_STATUSES, type OrdersQuery, type OrderStatus } from "./orders-api";
import { isOneOf } from "./text";

// The API's bounds (src/orders/request.ts, store.ts)
export const MAX_ORDER_SEARCH_CHARS = 100;
export const MAX_ORDER_SEARCH_WORDS = 5;
export const MAX_ORDER_QUANTITIES = 10;
export const MAX_ORDER_ITEMS = 50;
const MAX_ID = 2_147_483_647;
const MAX_PAGE = 1_000;
const MAX_QUANTITY = 1_000_000;
const MAX_INTEGER_DIGITS = 8;
export const MAX_DISCOUNT_PERCENT = 100;
export const MAX_MARKUP_PERCENT = 1_000;
export const COST_DECIMALS = 4;
export const CENT_DECIMALS = 2;

export const orderIdOf = (value: string | undefined): number | null => wholeIn(value ?? null, 1, MAX_ID);

// The state and the page live in the list's address, so «Назад» from an order comes back to them; the text does not: it is
// a client's name as often as not
export function ordersQueryOf(params: URLSearchParams): Pick<OrdersQuery, "status" | "page"> {
  const status = params.get("status") ?? "";
  return { ...(isOneOf(ORDER_STATUSES, status) ? { status } : {}), page: wholeIn(params.get("page"), 1, MAX_PAGE) ?? 1 };
}

export function ordersParamsOf({ status, page }: { status?: OrderStatus; page?: number }): URLSearchParams {
  return new URLSearchParams({ ...(status ? { status } : {}), ...(page && page > 1 ? { page: String(page) } : {}) });
}

// A field's text as the API takes it: a comma reads as the decimal point, spaces between digits go. null: empty;
// undefined: no such number, or past the bounds
export function typedDecimal(text: string, decimals: number, maximum = Infinity): string | null | undefined {
  // Zeros in front go too: the API counts the digits
  const tidy = text.replaceAll(/\s/g, "").replace(",", ".").replace(/^0+(?=\d)/, "");
  if (!tidy) return null;
  if (!new RegExp(`^\\d{1,${MAX_INTEGER_DIGITS}}(\\.\\d{1,${decimals}})?$`).test(tidy)) return undefined;
  return Number(tidy) <= maximum ? tidy : undefined;
}

export function typedQuantity(text: string): number | undefined {
  return wholeIn(text.replaceAll(/\s/g, ""), 1, MAX_QUANTITY) ?? undefined;
}

export type OrderQuantitiesIssue = "none" | "notNumbers" | "twice" | "tooMany";

// As typed, "100, 250, 500": the quantities ascending, or what is wrong with them
export function typedOrderQuantities(text: string): number[] | OrderQuantitiesIssue {
  const quantities = typedEach(text);
  if (quantities === null) return "notNumbers";
  if (!quantities.length) return "none";
  // Said rather than taken as one: a slip for another quantity reads the same
  if (new Set(quantities).size < quantities.length) return "twice";
  return quantities.length > MAX_ORDER_QUANTITIES ? "tooMany" : quantities.sort((left, right) => left - right);
}

// The server's decimal in a field, with the language's own point: the zeros it pads with go, down to minDecimals
export function decimalFieldText(value: string | null, minDecimals: number, locale: string): string {
  if (value === null) return "";
  const [whole = "", padded = ""] = value.split(".");
  const decimals = padded.replace(/0+$/, "").padEnd(minDecimals, "0");
  const point = new Intl.NumberFormat(locale).formatToParts(1.5).find((part) => part.type === "decimal")?.value ?? ".";
  return decimals ? `${whole}${point}${decimals}` : whole;
}
