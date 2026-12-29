// The answer of a search (stage 4): the fused models, best first, each with its supplier, category, the photos that
// matched (or its cover when only its text did) and its active variants with stock and the primary price. Prices are
// purchase prices in the supplier's currency (confidential: never in logs, git or dumps).
import { onlineDiscountOf, type OnlinePrice, withOnlinePrice } from "../competitors/online-discount.js";
import { type PriceTerms, priceTermsOf } from "../competitors/supplier-codes.js";
import type { TextLanguage } from "../catalog/shown-texts.js";
import { thumbUrl } from "../photos/thumbs.js";
import { supplierPageUrl } from "../suppliers/page-url.js";
import type { OfferKind, SourceKind } from "../suppliers/types.js";
import { type CardPhotos, type ColorVariant, colorVariants, type GroupVariant, groupVariants } from "./color-photos.js";
import { colorGroupsOf } from "./colors.js";
import type { CardConditions, ConditionKey, ConditionMatch } from "./conditions.js";
import { type Confidence, confidenceOf, type MeasuredQuery } from "./confidence.js";
import type { ColorGroup } from "./query-parse-contract.js";
import { type FusedModel, type ListName, PHOTOS_PER_RESULT } from "./rank.js";
import type { ModelRow, PhotoRow, PriceStep, VariantRow } from "./store.js";

export interface ResultPhoto {
  id: number | null;
  url: string;
  urlLarge: string | null;
  // The reduced copy on this server (src/photos/thumbs.ts), which the screen shows in place of url; null: none made yet
  thumbUrl: string | null;
  // null for the cover of a model found by its text only
  similarity: number | null;
  // The variants the photo shows
  skus: string[];
}

// A photo as the screen reads it: colorPhotos leaves out the SKUs, a photo of a colour of all sizes names tens of them
export type ShownPhoto = Pick<ResultPhoto, "id" | "url" | "urlLarge" | "thumbUrl">;

// A price as the screens show it
export interface ShownPrice {
  amount: string;
  currency: string;
  // From how many pieces the price holds, over 1 where the price list starts at a larger lot
  minQuantity: number;
  // Of a competitor that gives a discount on an order placed online: the price less it. Absent for any other
  online?: OnlinePrice;
}

export interface ResultVariant {
  sku: string;
  color: string | null;
  // The colour's plain groups by the rule the search reads a query's colour with (src/search/colors.ts): the screen
  // sorts by them
  colorGroups: ColorGroup[];
  size: string | null;
  // null: the supplier gave no stock for it
  inStock: number | null;
  nextArrival: { date: string | null; quantity: number | null } | null;
  price: ShownPrice | null;
  // The price's further steps from larger lots, ascending, in its currency; empty where it does not depend on the
  // quantity or there is no price. The screen picks the step of a run size (owner's decision 2026-12-07)
  priceSteps: (PriceStep & Pick<ShownPrice, "online">)[];
  // The supplier's promotion or sale mark; null: none or the supplier does not say
  offer: OfferKind | null;
  // The price without the supplier's promotion, from the price's lot and in its currency; null: none or no price. Blue
  // Collection gives it beside a current promotion; the screen shows it on a variant with a mark where it is above the
  // price shown (decision 2026-12-07)
  regularPrice: string | null;
}

export interface SearchResult {
  rank: number;
  score: number;
  lists: Partial<Record<ListName, { rank: number; similarity: number }>>;
  // The code the text named it by, as written; null: found by the lists alone
  matchedCode: string | null;
  // How many models of the results that code named, this one too: over 1 for a code several products share; null
  // without a code
  matchedCodeModels: number | null;
  // What the catalogue says of each condition of the query's product that found it (src/search/conditions.ts); null:
  // that product has no conditions, or only a code found it
  conditionMatch: ConditionMatch | null;
  // Of the conditions that fit, those whose number only comes near the one asked (src/search/conditions.ts,
  // nearConditions): a card says so
  nearConditions: ConditionKey[];
  // src/search/confidence.ts; null: nothing was measured for such a search
  confidence: Confidence | null;
  modelId: number;
  source: { code: string; name: string; kind: SourceKind };
  code: string;
  // The texts in German where the source gives it (src/catalog/shown-texts.ts); textLanguage is the name's and
  // categoryLanguage the path's, for the screen's lang attribute
  name: string | null;
  category: string[];
  textLanguage: TextLanguage;
  categoryLanguage: TextLanguage;
  // The model's page on its supplier's site (src/suppliers/page-url.ts), a competitor's own page; null: none can be named
  pageUrl: string | null;
  // A competitor's product: when the collection service last saw its page, ISO, and what its prices hold
  // (src/competitors/supplier-codes.ts); null for a supplier's
  collectedAt: string | null;
  priceTerms: PriceTerms | null;
  photos: ResultPhoto[];
  // For the screen's order «спершу <колір>» (colorFirstPhotos): of a colour group of the model, the photo its card puts
  // first; a group whose photo is first already, or has none, is absent
  colorPhotos: Partial<Record<ColorGroup, ShownPhoto>>;
  variants: ResultVariant[];
}

// The variant whose SKU a code is, whatever the case; none for a model's code
function namedVariant(rows: VariantRow[], matchedCode: string | undefined): VariantRow | undefined {
  const sku = matchedCode?.toLowerCase();
  return sku === undefined ? undefined : rows.find((row) => row.sku.toLowerCase() === sku);
}

// The variant a code named, or one in stock: Axpol takes a variant that ran out off its site
export function pagedVariant(rows: VariantRow[], matchedCode: string | undefined): VariantRow | undefined {
  return namedVariant(rows, matchedCode) ?? rows.find((row) => row.inStock) ?? rows[0];
}

// The variants whose photo a card shows first (withColorFirst): the one a code named, whose colour the card says, else
// those of the colour the query names
export function firstShownVariants(rows: VariantRow[], matchedCode: string | undefined, colors: ColorGroup[]): ColorVariant[] {
  const named = namedVariant(rows, matchedCode);
  return named ? [{ id: named.id, modelId: named.modelId, sku: named.sku }] : colorVariants(rows, colors);
}

function variantsByModel(variants: VariantRow[]): Map<number, VariantRow[]> {
  const byModel = new Map<number, VariantRow[]>();
  for (const row of variants) {
    const list = byModel.get(row.modelId) ?? [];
    list.push(row);
    byModel.set(row.modelId, list);
  }
  return byModel;
}

// Of each model found, the variants whose photo its card shows first, for one read of their photos
// (src/search/color-photos.ts, readCardPhotos)
export function cardFirstVariants(fused: FusedModel[], variants: VariantRow[], colors: ColorGroup[]): ColorVariant[] {
  const byModel = variantsByModel(variants);
  return fused.flatMap((entry) => firstShownVariants(byModel.get(entry.modelId) ?? [], entry.matchedCode, colors));
}

// Of each model found, its variants by colour group, for the photo of each group (colorFirstPhotos); none of a model a
// code named a variant of: its card keeps that variant first whatever colour the screen puts first (owner's choice
// 2026-12-06), as it does with a colour in the text
export function cardGroupVariants(fused: FusedModel[], variants: VariantRow[]): GroupVariant[] {
  const byModel = variantsByModel(variants);
  return fused.flatMap((entry) => {
    const rows = byModel.get(entry.modelId) ?? [];
    return namedVariant(rows, entry.matchedCode) ? [] : groupVariants(rows);
  });
}

// onlinePercent: the discount of the variant's source on an order placed online (onlineDiscountOf); null: none
export function variantOf(row: VariantRow, onlinePercent: number | null): ResultVariant {
  const hasArrival = row.nextArrivalDate !== null || row.nextArrivalQuantity !== null;
  const price = row.price !== null && row.currency !== null && row.priceMinQuantity !== null
    ? withOnlinePrice({ amount: row.price, currency: row.currency, minQuantity: row.priceMinQuantity }, onlinePercent)
    : null;
  return {
    sku: row.sku,
    color: row.color,
    colorGroups: row.groupColor ? colorGroupsOf(row.groupColor) : [],
    size: row.size,
    inStock: row.inStock,
    nextArrival: hasArrival ? { date: row.nextArrivalDate, quantity: row.nextArrivalQuantity } : null,
    price,
    priceSteps: price ? row.priceSteps.map((step) => withOnlinePrice(step, onlinePercent)) : [],
    offer: row.offer,
    regularPrice: price ? row.regularPrice : null,
  };
}

export function resultPhoto(photo: PhotoRow, similarity: number | null): ResultPhoto {
  return {
    id: photo.id, url: photo.url, urlLarge: photo.urlLarge, thumbUrl: thumbUrl(photo.thumbSha256), similarity, skus: photo.skus,
  };
}

// The colour a query names, for the cards (src/search/color-photos.ts): its groups, each model's photo of it or of the
// variant a code named (firstShownVariants), and of each colour group of the model (colorFirstPhotos)
export interface ColorCards {
  colors: ColorGroup[];
  photos: CardPhotos;
}

const NO_COLOR_CARDS: ColorCards = { colors: [], photos: { first: new Map(), byGroup: new Map() } };

// A card's photos with one of the colour asked first: a matched photo of a variant of it, else that variant's own photo;
// as they were when the first already shows it or the model has none of it. The cover (no id, no SKUs) may be that
// very photo, and is left out then: a model a code found showed it twice.
export function withColorFirst(photos: ResultPhoto[], colored: Pick<ColorVariant, "sku">[],
  colorPhoto: ResultPhoto | undefined): ResultPhoto[] {
  const skus = new Set(colored.map(({ sku }) => sku));
  const shows = (photo: ResultPhoto) => photo.skus.some((sku) => skus.has(sku));
  if (!skus.size || (photos[0] && shows(photos[0]))) return photos;
  const first = photos.find(shows) ?? colorPhoto;
  if (!first) return photos;
  return [first, ...photos.filter((photo) => photo.url !== first.url)].slice(0, PHOTOS_PER_RESULT);
}

// Of each colour group of a model, the photo its card puts first when the screen orders that colour first, chosen as
// withColorFirst chooses for the colour a query names, from the card's photos as they are; the screen puts it first and
// drops the photo of the same address after it, three at most. A group whose photo shows first already, or that has
// none to show, is left out.
export function colorFirstPhotos(kind: SourceKind, photos: ResultPhoto[], rows: VariantRow[],
  groupPhotos: Map<ColorGroup, PhotoRow> | undefined): Partial<Record<ColorGroup, ShownPhoto>> {
  const firsts: Partial<Record<ColorGroup, ShownPhoto>> = {};
  for (const [group, photo] of groupPhotos ?? []) {
    const [first] = withColorFirst(photos, colorVariants(rows, [group]), resultPhoto(photo, null));
    const [shown] = first && first.url !== photos[0]?.url ? shownPhotos(kind, [first]) : [];
    if (shown) firsts[group] = { id: shown.id, url: shown.url, urlLarge: shown.urlLarge, thumbUrl: shown.thumbUrl };
  }
  return firsts;
}

// A competitor's photo only as the reduced copy on this server, its address in place of the site's, so no screen loads
// it from the competitor's site (decision 2026-11-30); one with no copy yet is left out
export function shownPhotos(kind: SourceKind, photos: ResultPhoto[]): ResultPhoto[] {
  if (kind === "supplier") return photos;
  return photos.flatMap((photo) => (photo.thumbUrl === null ? [] : [{ ...photo, url: photo.thumbUrl, urlLarge: null }]));
}

export function categoryOf(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((name): name is string => typeof name === "string") : [];
}

// A supplier's page by its variant; a competitor's own, as its collection service gives it
function pageOf(model: ModelRow, paged: VariantRow | undefined): Pick<SearchResult, "pageUrl" | "collectedAt" | "priceTerms"> {
  if (model.sourceKind === "competitor") {
    return {
      pageUrl: model.ownPageUrl, collectedAt: model.seenAt,
      priceTerms: priceTermsOf(model.sourceCode, model.ownPriceTerms),
    };
  }
  return { pageUrl: paged ? supplierPageUrl(model.sourceCode, model, paged) : null, collectedAt: null, priceTerms: null };
}

// A model an import deactivated between the reads is left out (src/search/store.ts, readModels)
export function assembleResults(fused: FusedModel[], models: ModelRow[], variants: VariantRow[], photos: PhotoRow[],
  matches: Map<number, CardConditions>, query: MeasuredQuery, colorCards = NO_COLOR_CARDS): SearchResult[] {
  const modelById = new Map(models.map((model) => [model.id, model]));
  const photoById = new Map(photos.map((photo) => [photo.id, photo]));
  const rowsByModel = variantsByModel(variants);
  const results: SearchResult[] = [];
  for (const entry of fused) {
    const model = modelById.get(entry.modelId);
    if (!model) continue;
    const matched = entry.photos.flatMap((match): ResultPhoto[] => {
      const photo = photoById.get(match.photoId);
      return photo ? [resultPhoto(photo, match.similarity)] : [];
    });
    const cover: ResultPhoto[] = model.coverPhotoUrl ? [{
      id: null, url: model.coverPhotoUrl, urlLarge: null, thumbUrl: thumbUrl(model.coverThumbSha256), similarity: null, skus: [],
    }] : [];
    const rows = rowsByModel.get(model.id) ?? [];
    const onlinePercent = onlineDiscountOf(model.sourceCode, model.savedDiscount);
    const paged = pagedVariant(rows, entry.matchedCode);
    const colorPhoto = colorCards.photos.first.get(model.id);
    const cardPhotos = withColorFirst(matched.length ? matched : cover,
      firstShownVariants(rows, entry.matchedCode, colorCards.colors), colorPhoto && resultPhoto(colorPhoto, null));
    const found = {
      rank: results.length + 1, lists: entry.lists, matchedCode: entry.matchedCode ?? null,
      matchedCodeModels: entry.matchedCode === undefined ? null : entry.matchedCodeModels ?? 1, conditionMatch: matches.get(model.id)?.match ?? null,
    };
    results.push({
      ...found,
      nearConditions: matches.get(model.id)?.near ?? [],
      score: entry.score,
      // Measured on the suppliers' models only (src/search/confidence.ts): a competitor's found by the lists gets none, one
      // its own number or its supplier's code named is as sure as the code
      confidence: model.sourceKind === "competitor" && found.matchedCode === null ? null : confidenceOf(found, query),
      modelId: model.id,
      source: { code: model.sourceCode, name: model.sourceName, kind: model.sourceKind },
      code: model.code,
      name: model.name,
      category: categoryOf(model.category),
      textLanguage: model.textLanguage,
      categoryLanguage: model.categoryLanguage,
      ...pageOf(model, paged),
      photos: shownPhotos(model.sourceKind, cardPhotos),
      colorPhotos: colorFirstPhotos(model.sourceKind, cardPhotos, rows, colorCards.photos.byGroup.get(model.id)),
      variants: rows.map((row) => variantOf(row, onlinePercent)),
    });
  }
  return results;
}
