// What a user may ask of a collection of prices (docs/integrations.md, «Збір цін на запит»): the choices the card's form
// offers, out of what the last import knows of the product, and the request it sends back. Pure.
import { isRecord } from "../suppliers/normalize.js";
import { isQuantity } from "./price-grid.js";
import { PRICE_SITES, type PricePace } from "./price-sites.js";
import { isText } from "./scraper-api.js";
import type { CompetitorCode } from "./supplier-codes.js";

// The service's own bounds of an order
const MAX_QUANTITIES = 10;
const MAX_QUANTITY = 1_000_000;
const MAX_PRINT_OPTIONS = 30;
const MAX_OPTION_CHARS = 200;
// A longer scale is not offered step by step: a print shop's has up to 227 (770 of competitor-f's 2010 products are
// over 24, 2026-12-29), and the ticks of a part of it would pass for the whole
const MAX_FORM_STEPS = 30;
// The service refuses a name with control characters
const PLAIN_NAME = "^[^\\u0000-\\u001f\\u007f]+$";

export class PriceRequestError extends Error {}

export interface PriceForm {
  // The site's scale, ascending; empty: the import has none, or it is over MAX_FORM_STEPS
  quantitySteps: number[];
  minQuantity: number | null;
  // The kinds of printing by the site's names, the ones the grid has too; empty: none known, all are collected
  printOptions: string[];
  // How long a collection takes there
  pace: PricePace;
}

export interface PriceRequest {
  // The user's own quantities, or steps of the site's scale picked one by one
  quantities: number[];
  // The site's whole scale
  isSiteQuantities: boolean;
  // Empty: every kind of printing
  printOptions: string[];
  // «Зібрати знову»: a new collection whatever was collected a moment ago
  isRenewed: boolean;
}

export const priceRequestSchema = {
  type: "object", additionalProperties: false, required: ["quantities", "isSiteQuantities", "printOptions"],
  properties: {
    quantities: {
      type: "array", maxItems: MAX_QUANTITIES, uniqueItems: true, items: { type: "integer", minimum: 1, maximum: MAX_QUANTITY },
    },
    isSiteQuantities: { type: "boolean" },
    printOptions: {
      type: "array", maxItems: MAX_PRINT_OPTIONS, uniqueItems: true,
      items: { type: "string", minLength: 1, maxLength: MAX_OPTION_CHARS, pattern: PLAIN_NAME },
    },
    isRenewed: { type: "boolean" },
  },
} as const;

export type PriceRequestBody = Omit<PriceRequest, "isRenewed"> & { isRenewed?: boolean };

// What the last import has of a competitor's product
export interface FormSource {
  code: CompetitorCode;
  printing: unknown;
  attributes: unknown;
  // The quantities its prices start from, over every article: the scale of the sites whose record has the prices of it
  priceQuantities: number[];
}

export function priceForm({ code, printing, attributes, priceQuantities }: FormSource): PriceForm {
  const { pace, hasPrintChoice } = PRICE_SITES[code];
  const options = hasPrintChoice && isRecord(printing) && Array.isArray(printing.colorOptions) ? printing.colorOptions : [];
  // [{ quantity, discount_percent }] of competitor-a, whose record has one price only (src/competitors/competitor-a.ts)
  const steps = isRecord(attributes) && Array.isArray(attributes.quantitySteps) ? attributes.quantitySteps : null;
  const quantities = steps?.map((step: unknown) => (isRecord(step) ? step.quantity : null)).filter(isQuantity) ?? priceQuantities;
  const scale = [...new Set(quantities)].sort((left, right) => left - right);
  const minimum = isRecord(attributes) ? attributes.minQuantity : null;
  return {
    quantitySteps: scale.length > MAX_FORM_STEPS ? [] : scale,
    // competitor-a's scale may start above its smallest order, so there only the record's word counts
    minQuantity: isQuantity(minimum) ? minimum : steps ? null : scale[0] ?? null,
    printOptions: [...new Set(options.filter(isText).filter((name) => name !== "" && name.length <= MAX_OPTION_CHARS))],
    pace,
  };
}

// Every kind of printing the form offers is the same as none named, and the service then has nothing to narrow: its
// snapshot serves any later order of the product
export function priceRequest(body: PriceRequestBody, form: PriceForm, code: CompetitorCode): PriceRequest {
  const { quantities, isSiteQuantities, printOptions, isRenewed = false } = body;
  if (!isSiteQuantities && !quantities.length) throw new PriceRequestError("no quantity is chosen");
  // The service would refuse the whole order for it, or answer that the site has no such printing
  if (printOptions.length && !PRICE_SITES[code].hasPrintChoice) throw new PriceRequestError("this site's prices are collected for every printing");
  const isEvery = form.printOptions.length > 0 && form.printOptions.every((name) => printOptions.includes(name));
  return {
    quantities: [...quantities].sort((left, right) => left - right),
    isSiteQuantities,
    printOptions: isEvery ? [] : printOptions,
    isRenewed,
  };
}
