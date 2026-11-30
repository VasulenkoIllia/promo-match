// competitor-b's records (the collection service's product record of the source; docs/integrations.md, «Конкуренти»)
// in the shared model. A record is one product page; the page gives the code, EAN and stock only of the variant it opens with, so that one is
// our only variant and the other colours are names in the attributes. Prices: the site's scale without printing and
// without VAT, the smallest quantity primary; the prices with VAT stay in the raw record.
import type { Checks } from "../suppliers/checks.js";
import { cleanText, parseInteger, parseMinQuantity } from "../suppliers/normalize.js";
import type { ModelInput, PriceInput, StockInput, VariantInput } from "../suppliers/types.js";
import {
  catalogPrice, currencyOf, LANGUAGE, modelBase, pageAttributes, photosOf, propertiesOf, type Row, supplierAttributes,
  weightGrams,
} from "./normalize.js";
import type { ScrapedItem } from "./scraper-api.js";

// The site writes "empty" for a product without a brand (the collection service's description of the source)
const NO_BRAND = "empty";
const COLOUR_OPTION = "color";

function pricesOf(data: Row, checks: Checks, example: string): PriceInput[] {
  const currency = currencyOf(data, checks, example);
  if (currency === null) return [];
  const tiers = checks.records(data.price_tiers, "price tiers", example).flatMap((tier) => {
    const quantity = checks.read("price tier quantities", tier.quantity, parseMinQuantity, example);
    if (quantity === null) checks.add("price tiers left out for want of their quantity", example);
    return quantity === null ? [] : [{ quantity, amount: tier.price }];
  }).sort((left, right) => left.quantity - right.quantity);
  const prices: PriceInput[] = [];
  for (const tier of tiers) {
    if (prices.some((price) => price.minQuantity === tier.quantity)) {
      checks.add("price tiers with a repeated quantity, the first taken", example);
      continue;
    }
    const price = catalogPrice(tier.amount, currency, tier.quantity, !prices.length, checks, example);
    if (price) prices.push(price);
  }
  if (!prices.length) checks.add("products without a price", example);
  return prices;
}

// The stock of the variant the page opens with; none where the site does not count it
function stockOf(data: Row, checks: Checks, example: string): StockInput | null {
  const inStock = checks.read("stock quantities", data.stock_quantity, parseInteger, example);
  if (inStock === null) checks.add("products without a stock quantity", example);
  return inStock === null ? null : {
    inStock, reserved: null, onOrder: null, nextArrivalQuantity: null, nextArrivalDate: null, leadTime: null, arrivals: [],
    sourceUpdatedAt: null,
  };
}

function colourNames(data: Row, checks: Checks, example: string): string[] {
  const options = checks.records(data.variant_options, "variant options", example);
  const colour = options.find((option) => option.code === COLOUR_OPTION);
  return colour ? checks.records(colour.values, "colour values", example).flatMap((value) => cleanText(value.name) ?? []) : [];
}

function variantOf(data: Row, sku: string, properties: Map<string, string>, checks: Checks, example: string): VariantInput {
  const colour = properties.get("Farbe");
  return {
    sku, externalId: null, ean: cleanText(data.ean), color: colour ? { [LANGUAGE]: colour } : {}, colorCode: null,
    colorGroup: null, size: null, status: null, offer: null, printing: null, attributes: {},
    prices: pricesOf(data, checks, example), stock: stockOf(data, checks, example),
  };
}

export function competitorBModel(item: ScrapedItem, checks: Checks): ModelInput | null {
  const { data, externalId } = item;
  const name = cleanText(data.name);
  const sku = cleanText(data.article_number);
  if (!name || !sku) {
    checks.add("products without a name or an article", externalId);
    return null;
  }
  const properties = propertiesOf(data, checks, externalId);
  const material = properties.get("Material");
  const brand = properties.get("Marke");
  return {
    ...modelBase(item, data, checks),
    name: { [LANGUAGE]: name },
    material: material ? { [LANGUAGE]: material } : {},
    brand: brand && brand !== NO_BRAND ? brand : null,
    dimensions: properties.get("Abmessungen") ?? null,
    specFields: { volume: properties.get("Kapazität") ?? null, texts: [] },
    weightGrams: weightGrams(properties.get("Gewicht"), checks, externalId),
    printing: { options: data.print_options, positions: data.print_positions },
    attributes: {
      ...pageAttributes(item, checks), ...supplierAttributes("competitor-b", cleanText(data.sku), checks, externalId),
      availability: cleanText(data.availability), minQuantity: data.min_quantity, samplePrice: data.sample_price,
      deliveryDays: { printed: data.delivery_days_printed, unprinted: data.delivery_days_unprinted },
      colours: colourNames(data, checks, externalId), properties: Object.fromEntries(properties),
    },
    photos: photosOf(data, [sku], checks, externalId),
    variants: [variantOf(data, sku, properties, checks, externalId)],
  };
}
