// competitor-e's records (the collection service's product record of the source; docs/integrations.md, «Конкуренти») in
// the shared model. A record is one product page with all its colours, but the price and the stock are only of the choice
// the page opens with (priced_choice), so that one is our only variant and the other colours are names in the
// attributes. Prices: the site's scale per piece with printing, setup and delivery in it, without VAT; the smallest
// order the shop takes is primary, and the steps below it, which it shows and refuses, are left out.
import type { Checks } from "../suppliers/checks.js";
import { cleanText, isRecord, parseMinQuantity } from "../suppliers/normalize.js";
import type { ModelInput, VariantInput } from "../suppliers/types.js";
import { pricesOf, stockOf } from "./competitor-b.js";
import { LANGUAGE, modelBase, pageAttributes, photosOf, propertiesOf, type Row, weightGrams } from "./normalize.js";
import type { ScrapedItem } from "./scraper-api.js";

const SIDES = ["length_mm", "width_mm", "height_mm"];
const TRAILING_ZEROS = /\.0+$/;

// The steps the shop takes an order for; none without its smallest order, as the first step could be one it refuses
function orderedSteps(data: Row, checks: Checks, example: string): unknown[] {
  const minimum = checks.read("minimum quantities", data.min_quantity, parseMinQuantity, example);
  if (minimum === null) {
    checks.add("products without a minimum quantity", example);
    return [];
  }
  return checks.records(data.price_tiers, "price tiers", example)
    .filter((tier) => (parseMinQuantity(tier.quantity) ?? minimum) >= minimum);
}

// "380 x 65 x 420 mm"; the sides the page leaves out are left out here too
function dimensionsOf(data: Row): string | null {
  const sides = SIDES.flatMap((side) => cleanText(data[side])?.replace(TRAILING_ZEROS, "") ?? []);
  return sides.length ? `${sides.join(" x ")} mm` : null;
}

export function competitorEModel(item: ScrapedItem, checks: Checks): ModelInput | null {
  const { data, externalId } = item;
  const name = cleanText(data.name);
  if (!name) {
    checks.add("products without a name", externalId);
    return null;
  }
  const properties = propertiesOf(data, checks, externalId);
  const choice = isRecord(data.priced_choice) ? data.priced_choice : {};
  const stock = isRecord(data.stock) ? data.stock : {};
  const deliveryTime = cleanText(stock.delivery_time);
  const colour = cleanText(choice.color);
  if (!colour) checks.add("products without the colour of their price", externalId);
  if (stock.is_available === false) checks.add("products the shop takes no order of now", externalId);
  const counted = stockOf({ stock_quantity: stock.quantity }, checks, externalId);
  const material = cleanText(data.material);
  const kilograms = cleanText(data.weight_kg);
  const variant: VariantInput = {
    // The page's number: the shop's article repeats on 52 products (2026-12-28)
    sku: externalId, externalId: null, ean: null, color: colour ? { [LANGUAGE]: colour } : {}, colorCode: null, colorGroup: null,
    size: null, status: null, offer: null, printing: null, attributes: {},
    prices: pricesOf({ ...data, price_tiers: orderedSteps(data, checks, externalId) }, checks, externalId),
    stock: counted && { ...counted, leadTime: deliveryTime },
  };
  return {
    ...modelBase(item, data, checks),
    name: { [LANGUAGE]: name },
    material: material ? { [LANGUAGE]: material } : {},
    // The record's brand is the wholesaler, whom the attributes keep
    brand: properties.get("Marke") ?? null,
    dimensions: dimensionsOf(data),
    specFields: { volume: properties.get("Fassungsvermögen") ?? null, texts: [] },
    weightGrams: weightGrams(kilograms ? `${kilograms} kg` : undefined, checks, externalId),
    printing: { options: data.print_options, positions: data.print_positions },
    attributes: {
      ...pageAttributes(item, checks), articleNumber: cleanText(data.article_number), wholesaler: cleanText(data.brand),
      subtitle: cleanText(data.subtitle), highlights: data.highlights, minQuantity: data.min_quantity,
      // null: only the quantities of the scale can be ordered
      quantityStep: data.quantity_step, pricedChoice: choice, isAvailable: stock.is_available,
      // In German words, unlike the ISO code of a model
      deliveryTime, countryOfOrigin: cleanText(data.country_of_origin),
      colours: checks.records(data.colors, "colours", externalId).flatMap((each) => cleanText(each.name) ?? []),
      properties: Object.fromEntries(properties),
    },
    photos: photosOf(data, [variant.sku], checks, externalId),
    variants: [variant],
  };
}
