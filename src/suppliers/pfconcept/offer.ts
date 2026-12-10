// Prices, offer and stock of a PF Concept variant (docs/integrations.md, «PF Concept XML»). Owner's decisions 2026-12-10:
// nettPrice of each scale (priceBar) is the net price, the smallest scale's primary, without a discount of ours;
// industryCol beside it as the catalogue price. Clearance C is a sale and a current promotion a promotion, whose
// standardPrice of each scale goes beside as the regular price; every clearance of 2026-12-10 also has a promotion to
// 2049, and the clearance mark is the more telling one, so it wins. Stock is stockDirect of whichever warehouse, with
// the warehouse (stockLocation) in the variant's attributes; the next purchase order is its arrival. Pure.
import { arrivalsInOrder, type Checks } from "../checks.js";
import { cleanText, isBlank, parseDate, parseInteger, parseMinQuantity } from "../normalize.js";
import type { ArrivalInput, OfferKind, PriceInput, StockInput } from "../types.js";
import type { PriceItem, PriceScale, PromotionRecord, StockItem } from "./records.js";

const CURRENCY_CODE = /^[A-Z]{3}$/;
// Every price of 2026-12-10 is in EUR: the account decides the currency (as Axpol's did, 2026-12-09), so another one is
// kept as it is and counted
const EXPECTED_CURRENCY = "EUR";
// Every scale of 2026-12-10 is of type N; another type means a price whose meaning is not known
const NET_TYPE = "N";
const CLEARANCE = "C";

interface PfconceptOffer {
  prices: PriceInput[];
  offer: OfferKind | null;
  // A current promotion's dates for the variant's attributes
  promotion: { startDate: string | null; endDate: string | null } | null;
}

interface Scale {
  minQuantity: number;
  net: string | null;
  catalog: string | null;
}

function scalesOf(item: PriceItem, checks: Checks): Scale[] {
  const scales: Scale[] = [];
  for (const scale of item.scales) {
    if (cleanText(scale.type) !== NET_TYPE) {
      checks.add("price scales of a type other than N", `${item.code} ${scale.type}`);
      continue;
    }
    if (isBlank(scale.quantity)) checks.add("price scales without a quantity", item.code);
    const minQuantity = checks.read("price scale quantities", scale.quantity, parseMinQuantity, item.code);
    if (minQuantity === null) continue;
    if (scales.some((each) => each.minQuantity === minQuantity)) {
      checks.add("price scales with a repeated quantity, the first taken", item.code);
      continue;
    }
    scales.push(scaleOf(scale, minQuantity, item.code, checks));
  }
  return scales.sort((left, right) => left.minQuantity - right.minQuantity);
}

function scaleOf(scale: PriceScale, minQuantity: number, sku: string, checks: Checks): Scale {
  return { minQuantity, net: checks.amount("prices", scale.net, sku), catalog: checks.amount("catalogue prices", scale.catalog, sku) };
}

// Within its dates on the day of reading; a date that does not read is counted and leaves that side open. An element
// without dates and scales (an empty or nil one) is no promotion.
function currentPromotion(promotion: PromotionRecord, today: string, sku: string, checks: Checks): { startDate: string | null; endDate: string | null } | null {
  if (!promotion.scales.length && isBlank(promotion.startDate) && isBlank(promotion.endDate)) {
    checks.add("empty promotions, not read", sku);
    return null;
  }
  const startDate = checks.read("promotion dates", promotion.startDate, parseDate, sku);
  const endDate = checks.read("promotion dates", promotion.endDate, parseDate, sku);
  if ((startDate !== null && startDate > today) || (endDate !== null && endDate < today)) {
    checks.add("promotions outside their dates, not read", sku);
    return null;
  }
  return { startDate, endDate };
}

// The standardPrice of each scale of a current promotion: the price without it
function regularPrices(promotion: PromotionRecord, currency: string, net: PriceInput[], sku: string, checks: Checks): PriceInput[] {
  const prices: PriceInput[] = [];
  for (const scale of promotion.scales) {
    const minQuantity = checks.read("promotion scale quantities", scale.quantity, parseMinQuantity, sku);
    const amount = checks.amount("regular prices", scale.regular, sku);
    if (minQuantity === null || amount === null) {
      checks.add("promotion scales without a quantity or a standard price", sku);
      continue;
    }
    if (prices.some((price) => price.minQuantity === minQuantity)) {
      checks.add("promotion scales with a repeated quantity, the first taken", sku);
      continue;
    }
    const offered = net.find((price) => price.minQuantity === minQuantity);
    if (offered && Number(amount) <= Number(offered.amount)) checks.add("regular prices not above the net price", sku);
    prices.push({ kind: "regular", currency, minQuantity, amount, isPrimary: false, validUntil: null });
  }
  return prices;
}

// today: the day of reading as YYYY-MM-DD
export function pfconceptPrices(item: PriceItem | undefined, today: string, checks: Checks): PfconceptOffer {
  if (!item) return { prices: [], offer: null, promotion: null };
  const currency = cleanText(item.currency)?.toUpperCase();
  if (!currency || !CURRENCY_CODE.test(currency)) {
    checks.add("prices without an ISO currency", item.code);
    return { prices: [], offer: null, promotion: null };
  }
  if (currency !== EXPECTED_CURRENCY) checks.add("prices in a currency other than EUR", `${item.code} ${currency}`);
  const net: PriceInput[] = [];
  const catalog: PriceInput[] = [];
  const scales = scalesOf(item, checks);
  // The next scale then is primary: a price for more pieces than a buyer of one would pay
  if (scales[0] && scales[0].net === null && scales.some((scale) => scale.net !== null)) {
    checks.add("variants whose smallest scale has no net price", item.code);
  }
  for (const scale of scales) {
    const base = { currency, minQuantity: scale.minQuantity, validUntil: null };
    if (scale.net !== null) net.push({ ...base, kind: "net", amount: scale.net, isPrimary: !net.length });
    if (scale.catalog !== null) catalog.push({ ...base, kind: "catalog", amount: scale.catalog, isPrimary: false });
  }
  const clearance = cleanText(item.clearance);
  if (clearance !== null && clearance !== CLEARANCE) checks.add("clearance marks other than C", `${item.code} ${clearance}`);
  const promotion = item.promotion ? currentPromotion(item.promotion, today, item.code, checks) : null;
  const regular = item.promotion && promotion ? regularPrices(item.promotion, currency, net, item.code, checks) : [];
  const offer = clearance === CLEARANCE ? "sale" : promotion ? "promotion" : null;
  return { prices: [...net, ...regular, ...catalog], offer, promotion };
}

interface PfconceptStock {
  stock: StockInput | null;
  // stockLocation (PL, UK) and a StockFuture other than 0, whose meaning PF Concept has not explained
  attributes: Record<string, unknown>;
}

// sourceUpdatedAt: the stock feed's last-modified; its creationDateTime has no zone
export function pfconceptStock(item: StockItem | undefined, sourceUpdatedAt: string | null, checks: Checks): PfconceptStock {
  if (!item) return { stock: null, attributes: {} };
  const location = cleanText(item.location);
  const future = checks.read("future stock quantities", item.future, parseInteger, item.code);
  const attributes = { ...(location ? { stockLocation: location } : {}), ...(future ? { stockFuture: future } : {}) };
  const inStock = checks.read("stock quantities", item.direct, parseInteger, item.code);
  if (inStock === null || inStock < 0) {
    checks.add(inStock === null ? "variants left without stock: the quantity does not read" : "negative stock quantities", item.code);
    return { stock: null, attributes };
  }
  const read = checks.read("arrival quantities", item.nextPo, parseInteger, item.code);
  if (read !== null && read < 0) checks.add("negative arrival quantities", item.code);
  const quantity = read !== null && read >= 0 ? read : null;
  // xsi:nil is an empty element: no date
  const date = isBlank(item.nextPoDate) ? null : checks.read("arrival dates", item.nextPoDate, parseDate, item.code);
  const ordered: ArrivalInput[] = (quantity !== null && quantity > 0) || date !== null ? [{ date, quantity: quantity || null }] : [];
  const arrivals = arrivalsInOrder(ordered, checks, item.code);
  return {
    stock: {
      inStock, reserved: null, onOrder: null, nextArrivalQuantity: arrivals[0]?.quantity ?? null,
      nextArrivalDate: arrivals[0]?.date ?? null, leadTime: null, arrivals, sourceUpdatedAt,
    },
    attributes,
  };
}
