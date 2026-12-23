// What a user may ask of a collection of prices (docs/integrations.md, «Збір цін на запит»): the choices the card's form
// offers, out of what the last import knows of the product, and the request it sends back. Pure.
import { isRecord } from "../suppliers/normalize.js";
import { isQuantity } from "./price-grid.js";
import { isText } from "./scraper-api.js";

// The service's own bounds of an order
const MAX_QUANTITIES = 10;
const MAX_QUANTITY = 1_000_000;
const MAX_PRINT_OPTIONS = 30;
const MAX_OPTION_CHARS = 200;
// The service refuses a name with control characters
const PLAIN_NAME = "^[^\\u0000-\\u001f\\u007f]+$";

export class PriceRequestError extends Error {}

export interface PriceForm {
  // The site's scale, ascending; empty: the import has none (223 of 8027 products locally, 2026-12-23)
  quantitySteps: number[];
  minQuantity: number | null;
  // The kinds of printing by the site's names, the ones the grid has too; empty: none known, all are collected
  printOptions: string[];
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

export function priceForm(printing: unknown, attributes: unknown): PriceForm {
  const options = isRecord(printing) && Array.isArray(printing.colorOptions) ? printing.colorOptions : [];
  // [{ quantity, discount_percent }] as the service gives it (src/competitors/competitor-a.ts)
  const steps = isRecord(attributes) && Array.isArray(attributes.quantitySteps) ? attributes.quantitySteps : [];
  const quantities = steps.map((step: unknown) => (isRecord(step) ? step.quantity : null)).filter(isQuantity);
  const minimum = isRecord(attributes) ? attributes.minQuantity : null;
  return {
    quantitySteps: [...new Set(quantities)].sort((left, right) => left - right),
    minQuantity: isQuantity(minimum) ? minimum : null,
    printOptions: [...new Set(options.filter(isText).filter((name) => name !== "" && name.length <= MAX_OPTION_CHARS))],
  };
}

// Every kind of printing the form offers is the same as none named, and the service then has nothing to narrow: its
// snapshot serves any later order of the product
export function priceRequest(body: PriceRequestBody, form: PriceForm): PriceRequest {
  const { quantities, isSiteQuantities, printOptions, isRenewed = false } = body;
  if (!isSiteQuantities && !quantities.length) throw new PriceRequestError("no quantity is chosen");
  const isEvery = form.printOptions.length > 0 && form.printOptions.every((name) => printOptions.includes(name));
  return {
    quantities: [...quantities].sort((left, right) => left - right),
    isSiteQuantities,
    printOptions: isEvery ? [] : printOptions,
    isRenewed,
  };
}
