// What an offer says (docs/integrations.md, «Пропозиції»): made of the order as it is, kept with the offer and never read
// from the order again. The PDF is drawn from this alone, and each field of it is named here one by one: a cost, a markup,
// a purchase price or the supplier's name has no field to come in by. Pure.
import { type MissingParty, missingParties, type Recipient, type Seller } from "../documents/parties.js";
import type { OrderCard, OrderItem, OrderQuantity } from "../orders/card.js";
import { orderSums } from "../orders/pricing.js";
import { Prisma } from "../generated/prisma/client.js";
import type { OfferText } from "./request.js";

const CENT_PLACES = 2;

// Money as text with a point, in EUR
export interface OfferPrice {
  quantity: number;
  // Of a piece: net for an organisation, with VAT for a person
  unitPrice: string;
  // Off the pieces at that price, "0.00" with no discount
  discountAmount: string;
  // After the discount
  net: string;
  gross: string;
}

export interface OfferProduct {
  title: string;
  // null: none
  description: string | null;
  features: string | null;
  printNote: string | null;
  link: string | null;
  discountPercent: string;
  prices: OfferPrice[];
}

export interface OfferContent {
  seller: Seller;
  // «Ihr Ansprechpartner»
  manager: string;
  client: Recipient;
  // «Kundennummer», which the offer does not print and its invoice does; the offers given before stage 10, step 5, lack it
  clientNumber?: string;
  vatPercent: string;
  productionTime: string | null;
  products: OfferProduct[];
  // Only where every product has one quantity (src/orders/card.ts, sumOf)
  sum: { net: string; vat: string; gross: string } | null;
}

export type ItemTexts = Record<OfferText, string | null>;

// What the catalogue has of the product now; null: ours with no supplier, but its own description
export interface CatalogueTexts {
  description: string | null;
  material: string | null;
  dimensions: string | null;
  volumeMl: number | null;
  weightGrams: Prisma.Decimal | null;
}

const WEIGHT = new Intl.NumberFormat("de-DE", { maximumFractionDigits: 1 });
// A supplier writes "-" for what it does not say
const HAS_MEANING = /[\p{L}\p{N}]/u;

function featuresOf({ color, size }: OrderItem, { material, dimensions, volumeMl, weightGrams }: CatalogueTexts): string | null {
  const lines: [string, string | null][] = [
    ["Material", material], ["Maße", dimensions], ["Farbe", color], ["Größe", size],
    ["Volumen", volumeMl === null ? null : `${volumeMl} ml`],
    ["Gewicht", weightGrams?.gt(0) ? `${WEIGHT.format(weightGrams.toNumber())} g` : null],
  ];
  return lines.flatMap(([label, value]) => (value !== null && HAS_MEANING.test(value) ? [`${label}: ${value.trim()}`] : [])).join("\n") || null;
}

// The texts of a product that nobody changed
export function defaultTexts(item: OrderItem, catalogue: CatalogueTexts): ItemTexts {
  return { title: item.name, description: catalogue.description?.trim() || null, features: featuresOf(item, catalogue), printNote: null, link: null };
}

// changed: null for a text left as it was, "" for one taken out
export function shownTexts(texts: ItemTexts, changed: ItemTexts | null): ItemTexts {
  if (!changed) return texts;
  const pick = (key: OfferText): string | null => (changed[key] === null ? texts[key] : changed[key] || null);
  return { title: pick("title"), description: pick("description"), features: pick("features"), printNote: pick("printNote"), link: pick("link") };
}

// What an offer cannot go out without
export type Missing = "no-items" | "no-price" | MissingParty;

export function missingOf(order: Pick<OrderCard, "items">, seller: Pick<Seller, "name">, manager: string | null): Missing[] {
  return [
    ...(order.items.length ? [] : ["no-items" as const]),
    ...(order.items.some((item) => item.quantities.some((quantity) => quantity.total === null)) ? ["no-price" as const] : []),
    ...missingParties(seller, manager),
  ];
}

type Terms = Pick<OrderCard, "vatPercent"> & { client: Pick<OrderCard["client"], "kind"> };

function priceOf({ quantity, unitPrice, discountAmount, total }: OrderQuantity, { client, vatPercent }: Terms): OfferPrice {
  // missingOf comes first; a price left out of an offer without a word would be worse than none
  if (unitPrice === null || discountAmount === null || total === null) throw new Error("a quantity without a price in an offer");
  const { net, gross } = orderSums([new Prisma.Decimal(total)], { isPerson: client.kind === "person", vatPercent: new Prisma.Decimal(vatPercent) });
  return { quantity, unitPrice, discountAmount, net: net.toFixed(CENT_PLACES), gross: gross.toFixed(CENT_PLACES) };
}

function productOf(item: OrderItem, { title, description, features, printNote, link }: ItemTexts, terms: Terms): OfferProduct {
  return {
    title: title ?? item.name, description, features, printNote, link, discountPercent: item.discountPercent,
    prices: item.quantities.map((quantity) => priceOf(quantity, terms)),
  };
}

function clientOf({ kind, salutation, companyName, firstName, lastName, street, postalCode, city, country }: OrderCard["client"]): Recipient {
  return { kind, salutation, companyName, firstName, lastName, street, postalCode, city, country };
}

export interface OfferParts {
  order: OrderCard;
  // By the id of the order's product
  texts: Map<number, ItemTexts>;
  seller: Seller;
  manager: string;
  productionTime: string | null;
}

export function offerContent({ order, texts, seller, manager, productionTime }: OfferParts): OfferContent {
  return {
    seller, manager, client: clientOf(order.client), clientNumber: order.client.number, vatPercent: order.vatPercent, productionTime,
    products: order.items.map((item) => {
      const shown = texts.get(item.id);
      if (!shown) throw new Error(`no texts for product ${item.id} of order ${order.id}`);
      return productOf(item, shown, order);
    }),
    sum: order.sum,
  };
}
