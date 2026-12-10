// The records of the PF Concept feeds out of their XML elements (./xml.ts) as plain data: texts as the feed writes
// them, lists as arrays, the whole record beside for raw_record. The product feed is one record per model with its
// items (variants); prices and stock likewise, joined by the item's code. Field names are those of the live files of
// 2026-12-10: the price feed writes modelcode and itemcode in lower case, the others modelCode and itemCode. Pure.
import { child, listOf, textOf } from "../anda/xml.js";
import { isRecord } from "../normalize.js";
import { leafTexts, plainOf, type XmlElement } from "./xml.js";

// Root first, the record's own element last
export const FEED_PATHS = {
  products: ["pfcProdfeed", "productfeed", "models", "model"],
  prices: ["PFCPriceFeed", "priceInfo", "models", "model"],
  stock: ["PFCStockFeed", "stockFeed", "models", "model"],
  printPrices: ["PFCPrintpricefeed", "decoCharges", "decoCharge"],
} as const;

export interface ColorRecord {
  code: string;
  name: string;
  base: string;
  hex: string;
  pms: string;
}

export interface ProductItem {
  code: string;
  // The item's elements of text only: size, gender, material, brand, eanCode, launchDate, isDiscontinued...
  fields: Record<string, string>;
  measurements: Record<string, string>;
  // decoDefault: the default print position
  decoration: Record<string, string>;
  packaging: Record<string, string>;
  // groupCode, groupDesc, catCode, catDesc
  category: Record<string, string>;
  colors: ColorRecord[];
  // imageData's fields in the feed's order, the blank ones too: [imageMain, 10016500.jpg]
  images: [string, string][];
  themes: string[];
  related: string[];
  raw: Record<string, unknown>;
}

export interface ProductModel {
  code: string;
  // description (the name), extDesc, keywords, productComments
  fields: Record<string, string>;
  // The pa_* attributes by code, as the feed writes them
  attributes: Record<string, string>;
  items: ProductItem[];
  // The model without its items, which are raw records of their own
  raw: Record<string, unknown>;
}

// What the German product feed gives the screen: the texts alone
interface GermanItem {
  code: string;
  material: string;
  category: Record<string, string>;
  colors: ColorRecord[];
}

export interface GermanModel {
  code: string;
  name: string;
  description: string;
  items: GermanItem[];
}

export interface PriceScale {
  quantity: string;
  net: string;
  catalog: string;
  type: string;
}

export interface PromotionRecord {
  startDate: string;
  endDate: string;
  // standardPrice per scale: the price without the promotion
  scales: { quantity: string; regular: string }[];
}

export interface PriceItem {
  code: string;
  currency: string;
  clearance: string;
  // The variant's print codes: "PAD04,GPE03,LAS03"
  decoCharge: string;
  minDecoQty: string;
  scales: PriceScale[];
  promotion: PromotionRecord | null;
  raw: Record<string, unknown>;
}

export interface StockItem {
  code: string;
  direct: string;
  nextPo: string;
  nextPoDate: string;
  future: string;
  location: string;
  raw: Record<string, unknown>;
}

export interface PrintCode {
  code: string;
  name: string;
  raw: Record<string, unknown>;
}

// A record element always has children or attributes, so plainOf gives an object; the fallback only satisfies the type
function rawOf(element: XmlElement, without?: string): Record<string, unknown> {
  const plain = plainOf(without ? { ...element, children: element.children.filter((each) => each.name !== without) } : element);
  return isRecord(plain) ? plain : { text: plain };
}

function texts(elements: XmlElement[]): string[] {
  return elements.map((each) => each.text);
}

function colorsOf(item: XmlElement): ColorRecord[] {
  return listOf(item, "colors", "color").map((color) => ({
    code: color.attributes.colorCode ?? "", name: textOf(color, "colorDesc"), base: textOf(color, "baseColor"),
    hex: textOf(color, "hexColor"), pms: textOf(color, "pmsColorReference"),
  }));
}

function itemOf(item: XmlElement): ProductItem {
  const decoration = child(item, "decorationSettings");
  return {
    code: item.attributes.itemCode ?? "",
    fields: leafTexts(item),
    measurements: leafTexts(child(item, "measurements")),
    decoration: leafTexts(decoration && child(decoration, "decoDefault")),
    packaging: leafTexts(decoration && child(decoration, "packaging")),
    category: leafTexts(child(item, "categoryData")),
    colors: colorsOf(item),
    images: child(item, "imageData")?.children.map((each): [string, string] => [each.name, each.text]) ?? [],
    themes: texts(listOf(item, "themes", "theme")),
    related: texts(listOf(item, "relatedItems", "related")),
    raw: rawOf(item),
  };
}

export function productOf(model: XmlElement): ProductModel {
  const attributes = new Map(listOf(model, "attributes", "attribute")
    .map((each) => [each.attributes.code ?? "", textOf(each, "attributeSetting")] as const));
  return {
    code: model.attributes.modelCode ?? "",
    fields: leafTexts(model),
    attributes: Object.fromEntries(attributes),
    items: listOf(model, "items", "item").map(itemOf),
    raw: rawOf(model, "items"),
  };
}

export function germanOf(model: XmlElement): GermanModel {
  return {
    code: model.attributes.modelCode ?? "",
    name: textOf(model, "description"),
    description: textOf(model, "extDesc"),
    items: listOf(model, "items", "item").map((item) => ({
      code: item.attributes.itemCode ?? "", material: textOf(item, "material"),
      category: leafTexts(child(item, "categoryData")), colors: colorsOf(item),
    })),
  };
}

function scalesOf(element: XmlElement): XmlElement[] {
  return listOf(element, "scales", "scale");
}

function priceItemOf(item: XmlElement): PriceItem {
  const promotion = child(item, "promotion");
  return {
    code: item.attributes.itemcode ?? "",
    currency: textOf(item, "currency"), clearance: textOf(item, "clearance"), decoCharge: textOf(item, "decoCharge"),
    minDecoQty: textOf(item, "minDecoQty"),
    scales: scalesOf(item).map((scale) => ({
      quantity: textOf(scale, "priceBar"), net: textOf(scale, "nettPrice"), catalog: textOf(scale, "industryCol"),
      type: textOf(scale, "type"),
    })),
    promotion: promotion ? {
      startDate: textOf(promotion, "startDate"), endDate: textOf(promotion, "endDate"),
      scales: scalesOf(promotion).map((scale) => ({ quantity: textOf(scale, "priceBar"), regular: textOf(scale, "standardPrice") })),
    } : null,
    raw: rawOf(item),
  };
}

// A model of the price feed is its items: they join the catalogue by their own code
export function pricesOf(model: XmlElement): PriceItem[] {
  return listOf(model, "items", "item").map(priceItemOf);
}

export function stockOf(model: XmlElement): StockItem[] {
  return listOf(model, "items", "item").map((item) => ({
    code: item.attributes.itemCode ?? "",
    direct: textOf(item, "stockDirect"), nextPo: textOf(item, "stockNextPo"), nextPoDate: textOf(item, "stockDateNextPo"),
    future: textOf(item, "StockFuture"), location: textOf(item, "stockLocation"), raw: rawOf(item),
  }));
}

export function printCodeOf(charge: XmlElement): PrintCode {
  return { code: textOf(charge, "printCode"), name: textOf(charge, "impMethod"), raw: rawOf(charge) };
}
