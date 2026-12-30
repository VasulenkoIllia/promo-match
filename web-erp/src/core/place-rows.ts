// The rows a product of a comparison has with a printing chosen, one for each size of a place of printing (docs/integrations.md,
// «Місця друку»; owner's decision 2026-12-30): the sites name one place each in its own words and write its size alike.
// Which rows stand open and which are folded. Pure.
import type { ComparisonOffer, GridNote, OfferPrice, PlacePrice } from "./comparisons-api";

export interface OfferPlaces {
  note: GridNote;
  places: PlacePrice[];
}

// The prices by place of one offer at one quantity; null: it has none, and its cell says why
export function offerPlaces(price: OfferPrice): OfferPlaces | null {
  if (price.kind === "collected") return price.places?.length ? { note: price, places: price.places } : null;
  if ((price.kind !== "print-unnamed" && price.kind !== "print-absent") || !price.near) return null;
  return { note: price.near, places: price.near.places };
}

export interface PlaceRow {
  id: string;
  // null: of the places the sites give no size for, which are not to be taken for one place
  areaMm: number[] | null;
  // By the offer's modelId
  prices: Map<number, PlacePrice[]>;
}

export interface PlaceRows {
  shown: PlaceRow[];
  folded: PlaceRow[];
}

const UNSIZED = "unsized";

function rowsBySize(offers: ComparisonOffer[], index: number): PlaceRow[] {
  const rows = new Map<string, PlaceRow>();
  for (const { modelId, prices } of offers) {
    for (const place of offerPlaces(prices[index])?.places ?? []) {
      const id = place.areaMm?.join("x") ?? UNSIZED;
      const row = rows.get(id) ?? { id, areaMm: place.areaMm, prices: new Map<number, PlacePrice[]>() };
      rows.set(id, row);
      row.prices.set(modelId, [...row.prices.get(modelId) ?? [], place]);
    }
  }
  return [...rows.values()];
}

// competitor-d writes its sizes rounded to the millimetre or so
const SAME_SIDE_MM = 1;

const isSameArea = (left: number[] | null, right: number[] | null): boolean => left !== null && right !== null
  && left.length === right.length && left.every((side, index) => Math.abs(side - right[index]) <= SAME_SIDE_MM);

// Rows of nearly one size are one, once the prices of exactly one size stand together: so none is drawn from its own size
// to a near one. A page that has both sizes says they are two places
function withNearSizes(rows: PlaceRow[]): PlaceRow[] {
  const joined: PlaceRow[] = [];
  for (const row of rows) {
    const twin = joined.find(({ areaMm, prices }) => isSameArea(areaMm, row.areaMm) && ![...row.prices.keys()].some((modelId) => prices.has(modelId)));
    if (twin) for (const [modelId, prices] of row.prices) twin.prices.set(modelId, prices);
    else joined.push(row);
  }
  return joined;
}

const lowestCost = ({ prices }: PlaceRow): number => Math.min(...[...prices.values()].flat().map(({ total }) => Number(total)));

function sitesOf(row: PlaceRow, offers: ComparisonOffer[]): number {
  if (row.areaMm === null) return 0;
  return new Set(offers.filter((offer) => row.prices.has(offer.modelId)).map((offer) => offer.source.code)).size;
}

// index: of the quantity among the comparison's. Open are the places two sites have at least, those of the most sites
// first; and for a page with none of them its cheapest, so no price of a site is hidden whole. A doubted price does not
// stand for the page where it has one of the printing asked for
export function placeRows(offers: ComparisonOffer[], index: number): PlaceRows {
  const rows = withNearSizes(rowsBySize(offers, index))
    .map((row) => ({ row, sites: sitesOf(row, offers) }))
    .sort((left, right) => right.sites - left.sites || lowestCost(left.row) - lowestCost(right.row));
  const open = new Set(rows.filter(({ sites }) => sites > 1).map(({ row }) => row));
  const shared = [...open];
  for (const { modelId } of offers) {
    const own = rows.flatMap(({ row }) => (row.prices.get(modelId) ?? []).map((price) => ({ row, price })));
    const sure = own.filter(({ price }) => !price.doubt);
    const wanted = sure.length ? sure : own;
    if (!wanted.length || wanted.some(({ row }) => shared.includes(row))) continue;
    open.add(wanted.reduce((left, right) => (Number(right.price.total) < Number(left.price.total) ? right : left)).row);
  }
  const sorted = rows.map(({ row }) => row);
  return { shown: sorted.filter((row) => open.has(row)), folded: sorted.filter((row) => !open.has(row)) };
}

// Why a competitor with prices by place has none in a row. absent: the site gives none for it; absentHere: some of its
// prices were not collected or not read; sizesUntold: the site gives a price with no size, which may be of this place;
// sizedOnly: the row is of prices with no size, and all of its own have one
export type MissingPlace = "absent" | "absentHere" | "sizesUntold" | "sizedOnly";

// offers: the competitor's, at least one with prices by place
export function missingPlace(row: PlaceRow, offers: ComparisonOffer[], index: number): MissingPlace {
  if (row.areaMm === null) return "sizedOnly";
  const read = offers.flatMap((offer) => offerPlaces(offer.prices[index]) ?? []);
  if (read.some(({ places }) => places.some(({ areaMm }) => areaMm === null))) return "sizesUntold";
  const isWhole = read.length === offers.length && read.every(({ note }) => note.isComplete && !note.isNarrow);
  return isWhole ? "absent" : "absentHere";
}
