// The exact conditions as SQL on product_model m: what src/search/conditions.ts, exactMatch, calls "fits" and nothing
// else, so a card never says that a model passing the filter does not fit. Every value is a parameter.
import { Prisma } from "../generated/prisma/client.js";
import { isKindOf, MATERIAL_CODES, type MaterialCode } from "../suppliers/materials.js";
import { type ConditionKey, exactSize, isAnySide, sideRanges } from "./conditions.js";
import type { ExactFilter } from "./exact.js";
import type { Conditions, SizeRange, ValueRange } from "./query-parse-contract.js";
import { DEFAULT_SCOPE, scopeFilters, type SourceScope } from "./scope.js";

const NOTHING = Prisma.sql`false`;

// numeric: the bounds a query names are not whole ("1.5 cm"), the columns of numbers are
function inRange(value: Prisma.Sql, { min, max }: ValueRange): Prisma.Sql {
  const parts = [
    ...(min === null ? [] : [Prisma.sql`${value} >= ${min}::numeric`]),
    ...(max === null ? [] : [Prisma.sql`${value} <= ${max}::numeric`]),
  ];
  return parts.length ? Prisma.join(parts, " AND ") : NOTHING;
}

// The materials that confirm one of those asked: itself or a kind of it. The first material of a model is the one
// compared, or a supplier that lists a lid's plastic would pass as plastic.
export function confirmingMaterials(asked: MaterialCode[]): MaterialCode[] {
  return MATERIAL_CODES.filter((code) => asked.some((each) => isKindOf(code, each)));
}

// Side by side, or each side among all the model's in the order of length (src/search/conditions.ts, isAnySide). The
// aliases are places in the list of sides, at most three (query-parse-contract.ts), never a value of the query.
function sizeSql(asked: SizeRange): Prisma.Sql {
  const ranges = sideRanges(exactSize(asked));
  if (!isAnySide(ranges)) {
    return Prisma.join(ranges.map((range, index) => inRange(Prisma.sql`m.sizes_cm[${index + 1}::integer]`, range)), " AND ");
  }
  const side = (index: number) => Prisma.raw(`side_${index}`);
  const sides = ranges.map((_, index) => Prisma.sql`unnest(m.sizes_cm) WITH ORDINALITY AS ${side(index)}(cm, place)`);
  const places = ranges.slice(1).map((_, index) => Prisma.sql`${side(index + 1)}.place > ${side(index)}.place`);
  const within = ranges.map((range, index) => inRange(Prisma.sql`${side(index)}.cm`, range));
  return Prisma.sql`EXISTS (SELECT 1 FROM ${Prisma.join(sides, ", ")} WHERE ${Prisma.join([...places, ...within], " AND ")})`;
}

// Of variant v, its price pr as a card shows it, where that is in EUR
const SHOWN_EUR_PRICE = Prisma.sql`pr.variant_id = v.id AND pr.is_primary AND pr.is_active AND pr.currency = 'EUR'`;

// The price on the card of product_model m: the lowest of its active variants, as the orders by price take it
export const CARD_PRICE_EUR = Prisma.sql`(SELECT min(pr.amount)::float8 FROM variant v JOIN price pr ON ${SHOWN_EUR_PRICE}
  WHERE v.model_id = m.id AND v.is_active)`;

// The models of the scope whose card has the price asked. Read once a search and given to each of its queries as ids: as a
// condition inside them it took 350-720 ms in each, four to six of them a search, against 170-350 ms once (21 and 84
// thousand models, locally, 2027-01-01).
export function pricedModelsSql(asked: ValueRange, scope: SourceScope = DEFAULT_SCOPE): Prisma.Sql {
  return Prisma.sql`SELECT v.model_id AS id FROM variant v JOIN price pr ON ${SHOWN_EUR_PRICE} JOIN source s ON s.id = v.source_id
    WHERE ${Prisma.join([...scopeFilters(scope), Prisma.sql`v.is_active`], " AND ")}
    GROUP BY v.model_id HAVING ${inRange(Prisma.sql`min(pr.amount)`, asked)}`;
}

// Whether the catalogue confirms one condition; null where it does not say, which passes no filter. pricedModelIds: what
// pricedModelsSql found, for the price alone.
export function confirmedSql(key: ConditionKey, conditions: Conditions, pricedModelIds?: number[]): Prisma.Sql {
  switch (key) {
    case "volumeMl":
      return conditions.volumeMl ? inRange(Prisma.sql`m.volume_ml`, conditions.volumeMl) : NOTHING;
    case "sheets":
      return conditions.sheets ? inRange(Prisma.sql`m.sheets`, conditions.sheets) : NOTHING;
    case "gsm":
      return conditions.gsm ? inRange(Prisma.sql`m.gsm`, conditions.gsm) : NOTHING;
    case "materials":
      return Prisma.sql`m.materials[1] = ANY(${confirmingMaterials(conditions.materials)}::text[])`;
    case "sizeCm":
      return conditions.sizeCm ? sizeSql(conditions.sizeCm) : NOTHING;
    case "printTechniques":
      return Prisma.sql`m.print_techniques && ${conditions.printTechniques ?? []}::text[]`;
    case "priceEur":
      if (!pricedModelIds) throw new Error("a price is held to the models read for it");
      // + 0 keeps the ids out of the primary key's condition: an index list joins the models one by one, and each would go
      // through the whole list of ids, up to 83 thousand (1.9 s a list against 0.07 s, 2027-01-01). As a filter it is hashed once
      return Prisma.sql`(m.id + 0) = ANY(${pricedModelIds}::integer[])`;
  }
}

export function exactSql({ conditions, keys, pricedModelIds }: ExactFilter): Prisma.Sql {
  return Prisma.sql`(${Prisma.join(keys.map((key) => Prisma.sql`(${confirmedSql(key, conditions, pricedModelIds)})`), " AND ")})`;
}
