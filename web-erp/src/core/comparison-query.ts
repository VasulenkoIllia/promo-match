// What a price comparison on screen is set to: the quantity and the card of the address, the quantities as typed and the
// competitors chosen. Pure.
import type { ComparisonOffer, ComparisonRow, ComparisonTable } from "./comparisons-api";
import { wholeIn } from "./catalog-query";
import { ownQuantities } from "./price-choice";

const KEYS = { quantity: "quantity", model: "model" } as const;
const MAX_ID = 2_147_483_647;
// The API's bounds (src/price-comparisons/request.ts)
export const MAX_COMPARISON_NAME_CHARS = 120;
export const MAX_COMPARISON_QUANTITIES = 5;
// As the server's MAX_ITEMS (src/price-comparisons/store.ts)
export const MAX_COMPARISON_ITEMS = 25;
const MAX_QUANTITY = 1_000_000;
// The quantity nearly every page of competitor-a opens with, the only one its daily price is of
const FIRST_SHOWN_QUANTITY = 250;

export interface ComparisonView {
  // One of the comparison's quantities
  quantity: number;
  // The product whose card is open
  modelId: number | null;
}

// quantities: at least one, as the server holds
export function comparisonViewOf(params: URLSearchParams, quantities: number[]): ComparisonView {
  const asked = wholeIn(params.get(KEYS.quantity), 1, MAX_QUANTITY);
  const quantity = asked !== null && quantities.includes(asked) ? asked
    : quantities.includes(FIRST_SHOWN_QUANTITY) ? FIRST_SHOWN_QUANTITY : quantities[0];
  return { quantity, modelId: wholeIn(params.get(KEYS.model), 1, MAX_ID) };
}

export function comparisonParamsOf({ quantity, modelId }: ComparisonView): URLSearchParams {
  const params = new URLSearchParams({ [KEYS.quantity]: String(quantity) });
  if (modelId !== null) params.set(KEYS.model, String(modelId));
  return params;
}

export function comparisonIdOf(text: string | undefined): number | null {
  return wholeIn(text ?? null, 1, MAX_ID);
}

export type QuantitiesIssue = "none" | "notNumbers" | "tooMany";

// As typed, "100, 250, 500": the quantities ascending, or what is wrong with them
export function typedQuantities(text: string): number[] | QuantitiesIssue {
  const quantities = ownQuantities(text);
  if (quantities === null) return "notNumbers";
  if (!quantities.length) return "none";
  return quantities.length > MAX_COMPARISON_QUANTITIES ? "tooMany" : quantities.sort((left, right) => left - right);
}

type Choice = Pick<ComparisonTable, "competitors" | "sources">;

// The competitors chosen, by the catalogue's codes; an empty choice is every one
export function chosenCompetitors({ competitors, sources }: Choice): string[] {
  const codes = sources.map((source) => source.code);
  const chosen = codes.filter((code) => competitors.includes(code));
  return chosen.length ? chosen : codes;
}

// The choice after a press on one of them, as the server keeps it; null: it is the last one chosen and stays
export function toggledCompetitor(choice: Choice, code: string): string[] | null {
  const chosen = chosenCompetitors(choice);
  const next = choice.sources.map((source) => source.code)
    .filter((each) => (each === code ? !chosen.includes(code) : chosen.includes(each)));
  if (!next.length) return null;
  return next.length === choice.sources.length ? [] : next;
}

// Every page of one competitor that sells the row's product
export function offersOf(row: Pick<ComparisonRow, "offers">, code: string): ComparisonOffer[] {
  return row.offers.filter((offer) => offer.source.code === code);
}

// Whether a product of the competitor was taken off the row in this comparison
export function isTakenOff(row: Pick<ComparisonRow, "removed">, code: string): boolean {
  return row.removed.some((model) => model.source.code === code);
}

interface Source {
  code: string;
  name: string;
}

// The columns of the table: the competitors chosen that sell one of the products at least, and the rest by name
export function competitorColumns(table: Pick<ComparisonTable, "competitors" | "sources" | "rows">): { shown: Source[]; without: Source[] } {
  const chosen = chosenCompetitors(table);
  const selling = new Set(table.rows.flatMap((row) => row.offers.map((offer) => offer.source.code)));
  const sources = table.sources.filter((source) => chosen.includes(source.code));
  return { shown: sources.filter((source) => selling.has(source.code)), without: sources.filter((source) => !selling.has(source.code)) };
}
