// competitor-a's records (the collection service's product record of the source; docs/integrations.md, «Конкуренти»)
// in the shared model. A record is one product page; its colours are separate articles of the site and become our
// variants. The record's price is the site's "all-in" price per piece without VAT: the product with the printing the page
// opens with (colour, technique, print colours, position), for the quantity the page opens with (250 on most pages).
// That price is every variant's primary price. The quantity scale with its discounts stays in the attributes as the
// service gives it. The service has no estimated prices since 2026-12-01; the prices of the other quantities
// (quantity_prices, the site's calculator for the same printing) are not imported (decision 2026-12-01).
import type { Checks } from "../suppliers/checks.js";
import { cleanText, parseMinQuantity, parseUrl } from "../suppliers/normalize.js";
import type { ModelInput, PriceInput, VariantInput } from "../suppliers/types.js";
import {
  catalogPrice, currencyOf, LANGUAGE, modelBase, pageAttributes, photosOf, propertiesOf, type Row, supplierAttributes,
  weightGrams,
} from "./normalize.js";
import type { ScrapedItem } from "./scraper-api.js";

const SIDES = ["Länge", "Breite", "Höhe"];

interface Colour {
  sku: string;
  name: string | null;
  thumbUrl: string | null;
}

// A colour's name is the product's name and the colour ("Kugelschreiber 'Ibiza' aus Kunststoff Schwarz"): the words
// all names share are the model's name, the rest of each is its colour. One name alone says nothing of where the
// colour starts, so a product of one colour keeps its whole name and no colour.
export function splitColours(names: (string | null)[]): { name: string | null; colours: (string | null)[] } {
  const words = names.map((name) => name?.split(" ") ?? null);
  if (words.length < 2 || words.some((each) => each === null)) return { name: null, colours: names.map(() => null) };
  const lists = words.filter((each) => each !== null);
  const shortest = Math.min(...lists.map((list) => list.length));
  let shared = 0;
  while (shared < shortest - 1 && lists.every((list) => list[shared] === lists[0]?.[shared])) shared += 1;
  if (!shared) return { name: null, colours: names.map(() => null) };
  return {
    name: lists[0]?.slice(0, shared).join(" ") ?? null,
    colours: lists.map((list) => list.slice(shared).join(" ") || null),
  };
}

function coloursOf(data: Row, checks: Checks, example: string): Colour[] {
  const colours = checks.records(data.colors, "colours", example).flatMap((colour) => {
    const sku = cleanText(colour.article_id);
    return sku ? [{ sku, name: cleanText(colour.name), thumbUrl: parseUrl(colour.image_url) }] : [];
  });
  // The article the page opens with is one of its colours on all but a few pages (5 of 6438, 2026-11-30)
  const opening = cleanText(data.article_number);
  if (opening && !colours.some((colour) => colour.sku === opening)) {
    checks.add("pages whose own article is not among its colours", example);
    colours.push({ sku: opening, name: null, thumbUrl: null });
  }
  return colours;
}

function priceOf(data: Row, checks: Checks, example: string): PriceInput | null {
  // 18 pages of 6438 offer no price at all (2026-11-30): the product is kept without one
  if (data.price === null || data.price === undefined) {
    checks.add("products without a price", example);
    return null;
  }
  const currency = currencyOf(data, checks, example);
  const quantity = checks.read("price quantities", data.price_quantity, parseMinQuantity, example);
  // A price is for a quantity: without one it is left out, and counted, blank or not
  if (quantity === null) checks.add("prices left out for want of their quantity", example);
  return currency === null || quantity === null ? null : catalogPrice(data.price, currency, quantity, true, checks, example);
}

function variantsOf(data: Row, checks: Checks, example: string): { name: string | null; variants: VariantInput[] } {
  const colours = coloursOf(data, checks, example);
  const split = splitColours(colours.map((colour) => colour.name));
  const price = priceOf(data, checks, example);
  const variants = colours.map((colour, index): VariantInput => {
    const name = split.colours[index] ?? null;
    return {
      sku: colour.sku, externalId: null, ean: null, color: name ? { [LANGUAGE]: name } : {}, colorCode: null,
      colorGroup: null, size: null, status: null, offer: null, printing: null,
      attributes: colour.thumbUrl ? { thumbUrl: colour.thumbUrl } : {}, prices: price ? [{ ...price }] : [], stock: null,
    };
  });
  return { name: split.name, variants };
}

export function competitorAModel(item: ScrapedItem, checks: Checks): ModelInput | null {
  const { data, externalId } = item;
  const pageName = cleanText(data.name);
  if (!pageName) {
    checks.add("products without a name", externalId);
    return null;
  }
  const { name, variants } = variantsOf(data, checks, externalId);
  if (!variants.length) {
    checks.add("products without an article", externalId);
    return null;
  }
  const properties = propertiesOf(data, checks, externalId);
  const sides = SIDES.flatMap((side) => properties.get(side) ?? []);
  const opening = cleanText(data.article_number);
  return {
    ...modelBase(item, data, checks),
    name: { [LANGUAGE]: name ?? pageName },
    material: {},
    brand: null,
    dimensions: sides.length ? sides.join(" x ") : null,
    specFields: { volume: null, texts: [] },
    weightGrams: weightGrams(properties.get("Gewicht"), checks, externalId),
    printing: { techniques: data.print_techniques, colorOptions: data.print_color_options, positions: data.print_positions },
    attributes: {
      ...pageAttributes(item, checks), title: cleanText(data.title),
      ...supplierAttributes("competitor-a", cleanText(data.sku), checks, externalId),
      availability: cleanText(data.availability), minQuantity: data.min_quantity, priceQuantity: data.price_quantity,
      quantitySteps: data.quantity_steps, handlingDays: [data.handling_days_min, data.handling_days_max],
      transitDays: [data.transit_days_min, data.transit_days_max], productionDays: data.production_days,
      properties: Object.fromEntries(properties),
    },
    photos: photosOf(data, opening ? [opening] : [], checks, externalId),
    variants,
  };
}
