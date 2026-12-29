// competitor-f's records (the collection service's product record of the source; docs/integrations.md, «Конкуренти») in
// the shared model. The site is a print works: promotional articles beside flyers, books and flags. A record is one
// product page, and its prices are of the choice the page opens with (priced_order), so that one is our only variant and
// the other colours are names in the attributes. Prices: the site's scale is the sum of a whole run without VAT, divided
// here by its quantity; what the sum holds differs from product to product (scaleTermsOf).
import type { Checks } from "../suppliers/checks.js";
import { cleanText, isBlank, isRecord, parseAmount, parseDecimal, parseMinQuantity } from "../suppliers/normalize.js";
import type { ModelInput, VariantInput } from "../suppliers/types.js";
import { pricesOf } from "./competitor-b.js";
import { countMissing, LANGUAGE, modelBase, pageAttributes, photosOf, propertiesOf, type Row, weightGrams } from "./normalize.js";
import type { ScrapedItem } from "./scraper-api.js";
import { type PriceTerms, shopNumberRef } from "./supplier-codes.js";

// The decimal places price.amount keeps
const AMOUNT_PLACES = 4;
// The choices that are the colour of the thing itself; others are the thread, the case or the lid
const COLOUR_CHOICES = new Set(["productColor", "color"]);
// The choice of a thing sold without printing: a display's frame, a part of one, a box of paper samples
const UNPRINTED_CHOICES = new Set(["system", "systempiece", "productSample"]);
// The surcharges that are a side to print, by their key or by the option that leaves it blank
const PRINT_SIDES = new Set(["front", "back"]);
const NO_PRINT = /^ohne (?:Druck|Stick)$/;
// Lines of the details that say nothing of the product, on hundreds of pages each: how a screen shows colours, and the
// shop's climate programme
const SHOP_LINES = /^(?:Bitte beachten Sie, dass die dargestellten Farben|Für Druckprodukte auf Recyclingpapier leisten wir) /;
// "Vorderseite einfarbig bedruckt, Rückseite unbedruckt (1/0)": the most a product can be printed, not what the price holds
const PRINTED_SIDES_LINE = /^(?:Vorder|Außenseite|einseitig).*\(\d+\/\d+\)$/;
// "B 38 x H 42 cm": the shared parser (src/suppliers/specs.ts) reads bare sides
const SIDE_LABEL = /\b[BHLT]\s+(?=\d)/g;
// The service gives these always, null or empty where the site has nothing (every record of the feed, 2026-12-29)
const LIST_FIELDS = ["highlights", "details", "properties", "images", "color_images", "choices", "surcharges", "price_tiers"];
const PRODUCT_FIELDS = [...LIST_FIELDS, "description", "free_quantity", "priced_order", "sample_price", "stock"];
const NESTED_FIELDS: Record<string, string[]> = {
  choices: ["key", "name", "options"], surcharges: ["key", "options"], priced_order: ["picks", "delivery", "surcharges_total"],
  free_quantity: ["step"], stock: ["is_available", "max_quantity"],
};
const PICK_FIELDS = ["name", "option"];

// The price of one piece of a run, half up to the last place, on the digits, so no float rounding creeps in. Also of a
// run ordered online (src/competitors/online-discount.ts), to the cent
export function perPiece(total: string, quantity: number, places = AMOUNT_PLACES): string {
  const [whole = "", fraction = ""] = total.split(".");
  const sum = BigInt(`${whole}${fraction}`) * 10n ** BigInt(places);
  const pieces = BigInt(quantity) * 10n ** BigInt(fraction.length);
  const digits = ((2n * sum + pieces) / (2n * pieces)).toString().padStart(places + 1, "0");
  const rest = digits.slice(-places).replace(/0+$/, "");
  return `${digits.slice(0, -places)}${rest ? `.${rest}` : ""}`;
}

// The scale per piece, for pricesOf, which counts a step whose quantity cannot be read
function pieceTiers(data: Row, checks: Checks, example: string): Row[] {
  return checks.records(data.price_tiers, "price tiers", example).map((tier) => {
    const quantity = parseMinQuantity(tier.quantity);
    // As text: a number may come in a form perPiece has no digits of ("1e-7")
    const total = checks.read("price totals", tier.total, (value) => parseAmount(cleanText(value)), example);
    if (isBlank(tier.total)) checks.add("price tiers without a total", example);
    return { quantity: tier.quantity, price: quantity !== null && total !== null ? perPiece(total, quantity) : null };
  });
}

// What the page opens with, the name of a choice or a surcharge -> the option; the choices come first
function picksOf(order: Row, checks: Checks, example: string): Map<string, string> {
  const picks = checks.records(order.picks, "picks", example);
  return propertiesOf({ properties: picks.map(({ name, option }) => ({ name, value: option })) }, checks, example);
}

interface Surcharge {
  key: string;
  // null: a price that is missing or cannot be read, counted
  options: { name: string; price: number | null }[];
}

function surchargesOf(data: Row, checks: Checks, example: string): Surcharge[] {
  return checks.records(data.surcharges, "surcharges", example).map((surcharge) => ({
    key: String(surcharge.key),
    options: checks.records(surcharge.options, "surcharge options", example).map((option) => {
      if (isBlank(option.price)) checks.add("surcharge options without a price", example);
      const price = checks.read("surcharge prices", option.price, parseDecimal, example);
      return { name: cleanText(option.name) ?? "", price: price === null ? null : Number(price) };
    }),
  }));
}

// A surcharge the buyer cannot do without: each of its options costs something (a book's cover, a ticket's numbering)
const isRequired = ({ options }: Surcharge): boolean => options.length > 0 && options.every(({ price }) => price !== null && price > 0);

// What a side to print costs nothing with: only leaving it blank, where the printing is paid on top; a second free
// option is a print the price holds
const freeOptions = ({ options }: Surcharge): string[] => options.filter(({ price }) => price === 0).map(({ name }) => name);
const isPrintOnTop = (side: Surcharge): boolean => side.options.length > 1 && freeOptions(side).length === 1;

// The sum of a run holds the printing and the standard delivery ("Inkl. MwSt. & Versand") and no setup is charged, but
// for the products told apart here by what their surcharges cost (docs/integrations.md). A caption that would be a guess
// is counted and says so
function scaleTermsOf(data: Row, choices: Row[], checks: Checks, example: string): PriceTerms {
  const terms = (name: string, value: PriceTerms): PriceTerms => {
    checks.add(name, example);
    return value;
  };
  const surcharges = surchargesOf(data, checks, example);
  if (!isRecord(data.priced_order)) {
    return Array.isArray(data.price_tiers) && data.price_tiers.length
      ? terms("products that do not say whether their price holds the printing", "print-unknown-net") : "print-unknown-net";
  }
  const sides = surcharges.filter(({ key, options }) => PRINT_SIDES.has(key) || options.some(({ name }) => NO_PRINT.test(name)));
  const isBlankPiece = sides.length > 0 && sides.every(isPrintOnTop);
  if (isBlankPiece && !sides.flatMap(freeOptions).every((name) => NO_PRINT.test(name))) {
    return terms("products whose sides to print are free with an unknown option", "print-unknown-net");
  }
  if (isBlankPiece || choices.some((choice) => UNPRINTED_CHOICES.has(String(choice.key)))) {
    return terms("products whose price is without printing", "unprinted-net");
  }
  if (surcharges.some(isRequired)) return terms("products with a required surcharge on top of the price", "printed-extra-required");
  // The scale is without the surcharges, so a page that opens with a paid one asks more than its scale says
  const extra = checks.read("surcharge totals", data.priced_order.surcharges_total, parseDecimal, example);
  if (extra === null || Number(extra) !== 0) return terms("products that open with a paid option their price leaves out", "print-unknown-net");
  const delivery = checks.read("delivery prices", data.priced_order.delivery, parseDecimal, example);
  return delivery !== null && Number(delivery) === 0 ? "all-in" : terms("products whose delivery is paid on top", "printed-no-setup");
}

// The first photo of each colour, then the second of each, and so on: the vectors take the first few of a product, and
// they are to be of different colours (decision 2026-12-28)
function coloursFirst(data: Row, checks: Checks, example: string): unknown[] {
  const colours = new Map(checks.records(data.color_images, "colour photos", example).map((image) => [image.url, image.color_code]));
  const shown = new Map<unknown, number>();
  const images: unknown[] = Array.isArray(data.images) ? data.images : [];
  return images.map((url) => {
    const colour = colours.get(url);
    const view = shown.get(colour) ?? 0;
    shown.set(colour, view + 1);
    return { url, view };
  }).toSorted((left, right) => left.view - right.view).map(({ url }) => url);
}

const linesOf = (value: unknown): string[] => (Array.isArray(value) ? value.flatMap((line) => cleanText(line) ?? []) : []);

// A line that is a property ("Material: Metall"); of a repeated name the first is the property, and the others are text
function isProperty(line: string, properties: Map<string, string>): boolean {
  const colon = line.indexOf(":");
  return colon > 0 && properties.get(line.slice(0, colon).trim()) === line.slice(colon + 1).trim();
}

// The site keeps its texts in the lines of the details, most products have no description
function textsOf(data: Row, properties: Map<string, string>): { description: string | null; printedSides: string[] } {
  const details = linesOf(data.details).filter((line) => !SHOP_LINES.test(line) && !isProperty(line, properties));
  const texts = [
    cleanText(data.description), ...linesOf(data.highlights), ...details.filter((line) => !PRINTED_SIDES_LINE.test(line)),
  ].filter((line) => line !== null);
  return { description: texts.join("\n") || null, printedSides: details.filter((line) => PRINTED_SIDES_LINE.test(line)) };
}

const rowsOf = (value: unknown): Row[] => (Array.isArray(value) ? value : [value]).filter(isRecord);

// What the service renamed or gives in another form: the price terms and the photos would change without a word
function countChangedFields(data: Row, checks: Checks, example: string): void {
  countMissing(data, PRODUCT_FIELDS, "products", checks, example);
  for (const field of LIST_FIELDS) {
    if (data[field] !== undefined && !Array.isArray(data[field])) checks.add(`products whose field ${field} is no list`, example);
  }
  for (const [field, nested] of Object.entries(NESTED_FIELDS)) {
    for (const row of rowsOf(data[field])) countMissing(row, nested, field, checks, example);
  }
  for (const pick of rowsOf(data.priced_order).flatMap((order) => rowsOf(order.picks))) countMissing(pick, PICK_FIELDS, "picks", checks, example);
}

export function competitorFModel(item: ScrapedItem, checks: Checks): ModelInput | null {
  const { data, externalId } = item;
  const name = cleanText(data.name);
  if (!name) {
    checks.add("products without a name", externalId);
    return null;
  }
  countChangedFields(data, checks, externalId);
  const properties = propertiesOf(data, checks, externalId);
  const order = isRecord(data.priced_order) ? data.priced_order : {};
  const stock = isRecord(data.stock) ? data.stock : {};
  if (stock.is_available === false) checks.add("products the shop takes no order of now", externalId);
  const picks = picksOf(order, checks, externalId);
  const choices = checks.records(data.choices, "choices", externalId);
  const colourChoice = choices.find((choice) => COLOUR_CHOICES.has(String(choice.key)));
  const colour = picks.get(cleanText(colourChoice?.name) ?? "");
  const { description, printedSides } = textsOf(data, properties);
  const material = properties.get("Material") ?? picks.get("Material") ?? picks.get("Papier");
  const supplierRef = shopNumberRef(externalId);
  const variant: VariantInput = {
    // The page's number: the articles of the choices hold the quantity too
    sku: externalId, externalId: null, ean: null, color: colour ? { [LANGUAGE]: colour } : {}, colorCode: null, colorGroup: null,
    size: null, status: null, offer: null, printing: null, attributes: {},
    prices: pricesOf({ currency: data.currency, price_tiers: pieceTiers(data, checks, externalId) }, checks, externalId),
    // The shop names the largest order it takes, mostly a round number, and no stock
    stock: null,
  };
  return {
    ...modelBase(item, data, checks),
    name: { [LANGUAGE]: name },
    description: description ? { [LANGUAGE]: description } : {},
    material: material ? { [LANGUAGE]: material } : {},
    // The record's own brand is the shop where the product names none
    brand: properties.get("Produktmarke") ?? null,
    dimensions: properties.get("Größe")?.replace(SIDE_LABEL, "") ?? null,
    specFields: { volume: properties.get("Füllmenge") ?? null, texts: [], gsm: properties.get("Grammatur") ?? null },
    weightGrams: weightGrams(properties.get("Gewicht"), checks, externalId),
    printing: {
      techniques: [properties.get("Verarbeitung")].filter((value) => value !== undefined),
      positions: [properties.get("Druckstand"), properties.get("Gravurstand")].filter((value) => value !== undefined),
      sides: printedSides,
    },
    attributes: {
      ...pageAttributes(item, checks), ...(supplierRef ? { supplierRef } : {}), priceTerms: scaleTermsOf(data, choices, checks, externalId),
      pricedChoice: Object.fromEntries(picks), delivery: order.delivery, samplePrice: data.sample_price,
      // null: only the quantities of the scale can be ordered
      quantityStep: isRecord(data.free_quantity) ? data.free_quantity.step : null,
      isAvailable: stock.is_available, maxQuantity: stock.max_quantity,
      colours: checks.records(colourChoice?.options, "colours", externalId).flatMap((option) => cleanText(option.name) ?? []),
      properties: Object.fromEntries(properties),
    },
    photos: photosOf({ images: coloursFirst(data, checks, externalId) }, [variant.sku], checks, externalId),
    variants: [variant],
  };
}
