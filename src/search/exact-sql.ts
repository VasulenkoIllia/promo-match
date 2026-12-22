// The exact conditions as SQL on product_model m: what src/search/conditions.ts, exactMatch, calls "fits" and nothing
// else, so a card never says that a model passing the filter does not fit. Every value is a parameter.
import { Prisma } from "../generated/prisma/client.js";
import { isKindOf, MATERIAL_CODES, type MaterialCode } from "../suppliers/materials.js";
import { type ConditionKey, exactSize, isAnySide, sideRanges } from "./conditions.js";
import type { ExactFilter } from "./exact.js";
import type { Conditions, SizeRange, ValueRange } from "./query-parse-contract.js";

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

// Whether the catalogue confirms one condition; null where it does not say, which passes no filter
export function confirmedSql(key: ConditionKey, conditions: Conditions): Prisma.Sql {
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
  }
}

export function exactSql({ conditions, keys }: ExactFilter): Prisma.Sql {
  return Prisma.sql`(${Prisma.join(keys.map((key) => Prisma.sql`(${confirmedSql(key, conditions)})`), " AND ")})`;
}
