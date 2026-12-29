// competitor-d's records (the collection service's product record of the source; docs/integrations.md, «Конкуренти») in
// the shared model. A record is one product page; each article (body, ink and trim colours together) is our variant. All
// articles cost the same: the site's scale per piece with the printing already in it, without VAT, the smallest order
// primary; the setup is paid once on top and stays in the attributes. The few products without printing say so in their
// price terms. Articles the shop keeps for other countries (unoffered_articles) stay in the raw record only.
import type { Checks } from "../suppliers/checks.js";
import { cleanText, isRecord, parseDecimal } from "../suppliers/normalize.js";
import type { ModelInput, VariantInput } from "../suppliers/types.js";
import { pricesOf } from "./competitor-b.js";
import { LANGUAGE, modelBase, pageAttributes, photosOf, propertiesOf, type Row, weightGrams } from "./normalize.js";
import type { ScrapedItem } from "./scraper-api.js";
import { partnerRef, type PriceTerms } from "./supplier-codes.js";

// The option that is the colour of the thing itself, the surest first; the others are the ink, the clip or the trim. A
// part of the pages is not translated, so each comes in English too
const COLOUR_LABELS = ["Produkt Farbe", "Product Color", "Gehäusefarbe", "Barrel Color"];
// An article that is an assortment ("order a mix of colours", "all options"), not a colour
const ASSORTMENTS = new Set(["Farbmix bestellen", "Alle Optionen", "Assorted"]);
const COUNTRY_CODE = /^[A-Z]{2}$/;
// The shop's other spellings of two countries (186 products, 2026-12-28)
const COUNTRY_SPELLINGS: Partial<Record<string, string>> = { PRC: "CN", CHN: "CN", IND: "IN" };

interface Option {
  label: string;
  value: string;
}

// The first of the names a property goes by
function propertyOf(properties: Map<string, string>, names: string[]): string | null {
  return names.flatMap((name) => properties.get(name) ?? [])[0] ?? null;
}

// competitor-c's and competitor-g's articles too
export function optionsOf(article: Row, checks: Checks, example: string): Option[] {
  return checks.records(article.options, "article options", example).flatMap((option) => {
    const label = cleanText(option.label);
    const value = cleanText(option.value);
    return label && value ? [{ label, value }] : [];
  });
}

// The colour of the article itself; where the articles differ only by their ink or trim, the page names it among the
// properties, one for all. A list there is of every colour sold, not of the article's
function colourOf(options: Option[], properties: Map<string, string>, sku: string, checks: Checks): string | null {
  const named = propertyOf(properties, COLOUR_LABELS);
  const colour = COLOUR_LABELS.flatMap((label) => options.find((option) => option.label === label)?.value ?? [])[0]
    ?? (named?.includes(",") ? null : named);
  if (!colour) checks.add("articles without a colour", sku);
  return colour && !ASSORTMENTS.has(colour) ? colour : null;
}

// The supplier's article, for the matching (src/competitors/match.ts), read by its form
function partnerAttributes(article: Row, sku: string, checks: Checks): Record<string, unknown> {
  const partnerNumber = cleanText(article.partner_number);
  if (!partnerNumber) {
    checks.add("articles without a supplier's number", sku);
    return {};
  }
  const ref = partnerRef(partnerNumber);
  if (!ref) checks.add("supplier's numbers of suppliers we do not import", partnerNumber);
  return { partnerNumber, ...(ref ? { supplierRef: ref } : {}) };
}

function variantsOf(data: Row, properties: Map<string, string>, checks: Checks, example: string): VariantInput[] {
  const articles = checks.records(data.articles, "articles", example);
  const prices = pricesOf(data, checks, example);
  return articles.flatMap((article): VariantInput[] => {
    const sku = cleanText(article.article_number);
    if (!sku) {
      checks.add("articles without a number", example);
      return [];
    }
    const options = optionsOf(article, checks, example);
    const colour = colourOf(options, properties, sku, checks);
    return [{
      sku, externalId: null, ean: null, color: colour ? { [LANGUAGE]: colour } : {}, colorCode: null, colorGroup: null,
      size: null, status: null, offer: null, printing: null,
      // Two articles of one product may be two of a supplier's models, so each names its own (src/competitors/match.ts)
      attributes: { options, ...partnerAttributes(article, sku, checks) },
      prices: prices.map((price) => ({ ...price })), stock: null,
    }];
  });
}

// One weight or country for all articles, or none that is true of the product. competitor-g's weights too
export function onlyOne(value: unknown): unknown {
  return Array.isArray(value) && value.length === 1 ? value[0] : null;
}

// The scale holds the printing where the product has one; the setup is a sum of its own, 0 on a quarter of the products
function scaleTermsOf(data: Row, checks: Checks, example: string): PriceTerms {
  if (data.printing === null) {
    checks.add("products without printing", example);
    return "unprinted-net";
  }
  if (!isRecord(data.printing)) {
    checks.add("products that do not say whether their price holds the printing", example);
    return "print-unknown-net";
  }
  const setup = checks.read("setup charges", data.setup_charge, parseDecimal, example);
  if (setup === null) return "printed-net";
  return Number(setup) === 0 ? "printed-no-setup" : "printed-plus-setup";
}

function countryOf(data: Row, checks: Checks, example: string): string | null {
  const written = cleanText(onlyOne(data.countries_of_origin));
  if (!written) return null;
  const country = COUNTRY_SPELLINGS[written] ?? written;
  if (COUNTRY_CODE.test(country)) return country;
  checks.add("unreadable countries of origin", example);
  return null;
}

export function competitorDModel(item: ScrapedItem, checks: Checks): ModelInput | null {
  const { data, externalId } = item;
  const name = cleanText(data.name);
  if (!name) {
    checks.add("products without a name", externalId);
    return null;
  }
  const properties = propertiesOf(data, checks, externalId);
  if (!Array.isArray(data.articles)) {
    checks.add("products without a list of articles", externalId);
    return null;
  }
  const variants = variantsOf(data, properties, checks, externalId);
  if (!variants.length) {
    checks.add("products closed for this country, without an article", externalId);
    return null;
  }
  const material = propertyOf(properties, ["Material", "Product Material"]);
  const grams = cleanText(onlyOne(data.weights_g));
  const opening = variants.filter((variant) => variant.sku === cleanText(data.article_number));
  if (!opening.length) checks.add("photos tied to no article", externalId);
  // The number the page shows a buyer, which a manager searches by; the id of the address is the external id
  const code = cleanText(data.sku);
  if (!code) checks.add("products without the shop's number", externalId);
  return {
    ...modelBase(item, data, checks),
    code: code ?? externalId,
    externalId,
    name: { [LANGUAGE]: name },
    material: material ? { [LANGUAGE]: material } : {},
    brand: cleanText(data.brand),
    dimensions: propertyOf(properties, ["Produktgröße", "Product Size"]),
    specFields: { volume: propertyOf(properties, ["Fassungsvermögen", "Capacity"]), texts: [] },
    weightGrams: weightGrams(grams ? `${grams} g` : undefined, checks, externalId),
    // ISO codes here, unlike the German words of the other sites
    countryOfOrigin: countryOf(data, checks, externalId),
    printing: data.printing,
    attributes: {
      ...pageAttributes(item, checks), priceTerms: scaleTermsOf(data, checks, externalId), setupCharge: data.setup_charge, logoCharge: data.logo_charge,
      isAnyQuantity: data.accepts_any_quantity, productionDays: data.production_days, availability: data.availability,
      properties: Object.fromEntries(properties),
    },
    photos: photosOf(data, opening.map((variant) => variant.sku), checks, externalId),
    variants,
  };
}
