// Prices and stock of a Stricker variant (docs/integrations.md, «Stricker Webservice»). Owner's decisions 2026-12-21:
// the price scale of the optionals (MinQt1..10, Price1..10) is the net price without a discount of ours, its smallest
// step primary; it is the price the client's account shows on the German site (92070 checked on 2026-12-21). YourPrice
// repeats the first price (349 of 349 on 2026-12-21) and is not written apart. Stock is the total of both warehouses
// (Portugal and the Czech Republic) with up to six arrivals. Pure.
import { arrivalsInOrder, type Checks } from "../checks.js";
import { isBlank, parseDate, parseDecimal, parseInteger, parseMinQuantity } from "../normalize.js";
import type { ArrivalInput, PriceInput, StockInput } from "../types.js";

// The files carry no currency; the account's market is in EUR (the German site says so for every price, 2026-12-21)
const CURRENCY = "EUR";
const PRICE_STEPS = 10;
const ARRIVALS = 6;

type Row = Record<string, unknown>;

// The steps of the scale by their quantity; a step without a quantity or a price is counted and left out
export function strickerPrices(row: Row, sku: string, checks: Checks): PriceInput[] {
  const prices: PriceInput[] = [];
  for (let step = 1; step <= PRICE_STEPS; step += 1) {
    const rawQuantity = row[`MinQt${step}`];
    const rawPrice = row[`Price${step}`];
    if (isBlank(rawQuantity) && isBlank(rawPrice)) continue;
    const minQuantity = checks.read("price scale quantities", rawQuantity, parseMinQuantity, sku);
    const amount = checks.amount("prices", rawPrice, sku);
    if (minQuantity === null || amount === null) {
      checks.add("price steps without a quantity or a price", sku);
      continue;
    }
    if (prices.some((price) => price.minQuantity === minQuantity)) {
      checks.add("price steps with a repeated quantity, the first taken", sku);
      continue;
    }
    prices.push({ kind: "net", currency: CURRENCY, minQuantity, amount, isPrimary: false, validUntil: null });
  }
  prices.sort((left, right) => left.minQuantity - right.minQuantity);
  const [first] = prices;
  if (first) first.isPrimary = true;
  const yourPrice = parseDecimal(row.YourPrice);
  if (yourPrice !== null && (!first || Number(yourPrice) !== Number(first.amount))) {
    checks.add("YourPrice other than the first price, not written", sku);
  }
  return prices;
}

function arrivalsOf(row: Row, sku: string, checks: Checks): ArrivalInput[] {
  const arrivals: ArrivalInput[] = [];
  for (let index = 1; index <= ARRIVALS; index += 1) {
    const rawQuantity = row[`NextQuantity${index}`];
    const rawDate = row[`NextDate${index}`];
    if (isBlank(rawQuantity) && isBlank(rawDate)) continue;
    const quantity = checks.read("arrival quantities", rawQuantity, parseInteger, sku);
    if (quantity !== null && quantity <= 0) checks.add("arrival quantities not above 0", sku);
    arrivals.push({
      quantity: quantity !== null && quantity > 0 ? quantity : null,
      date: checks.read("arrival dates", rawDate, parseDate, sku),
    });
  }
  return arrivalsInOrder(arrivals, checks, sku);
}

// sourceUpdatedAt: when the stock file was read; the file has no time of its own
export function strickerStock(row: Row | undefined, sku: string, sourceUpdatedAt: string | null, checks: Checks): StockInput | null {
  if (!row) return null;
  const inStock = checks.read("stock quantities", row.Quantity, parseInteger, sku);
  if (inStock === null || inStock < 0) {
    checks.add(inStock === null ? "variants left without stock: the quantity does not read" : "negative stock quantities", sku);
    return null;
  }
  const arrivals = arrivalsOf(row, sku, checks);
  return {
    inStock, reserved: null, onOrder: null, nextArrivalQuantity: arrivals[0]?.quantity ?? null,
    nextArrivalDate: arrivals[0]?.date ?? null, leadTime: null, arrivals, sourceUpdatedAt,
  };
}
