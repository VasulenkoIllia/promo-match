// The photo of the colour a query names on a result's card (stage 5, feedback item 4, owner's decision 2026-11-24): a
// photo of a red mug with the word "green" finds the model by the red photo, and the card showed it red. When the model
// has a variant of a colour the query names and its matched photos show none, the card shows first the photo of such a
// variant. It moves no model: the order is the search's. Knows no source; the colour of a variant is read by the rule the
// search reads a query's colour with (src/search/colors.ts).
import { jsonParam } from "../import/write.js";
import type { PrismaClient } from "../generated/prisma/client.js";
import { colorGroupsOf } from "./colors.js";
import type { ColorGroup } from "./query-parse-contract.js";
import type { PhotoRow, VariantRow } from "./store.js";

export interface ColorVariant {
  modelId: number;
  sku: string;
}

// The variants of a colour asked, by model and SKU
export function colorVariants(variants: VariantRow[], asked: ColorGroup[]): ColorVariant[] {
  if (!asked.length) return [];
  return variants.filter((row) => row.color !== null && colorGroupsOf(row.color).some((group) => asked.includes(group)))
    .map(({ modelId, sku }) => ({ modelId, sku }));
}

// Of each model, the first active photo of those variants, in the order the supplier gives them; bounded by the
// results' variants
export async function readColorPhotos(db: PrismaClient, variants: ColorVariant[]): Promise<Map<number, PhotoRow>> {
  if (!variants.length) return new Map();
  const rows = await db.$queryRaw<(PhotoRow & { modelId: number })[]>`
    SELECT DISTINCT ON (v.model_id) v.model_id AS "modelId", p.id, p.url, p.url_large AS "urlLarge", p.thumb_sha256 AS "thumbSha256",
      array(SELECT shown.sku FROM photo_variant spv JOIN variant shown ON shown.id = spv.variant_id
        WHERE spv.photo_id = p.id AND shown.is_active ORDER BY shown.sku) AS skus
    FROM jsonb_to_recordset(${jsonParam(variants)}::jsonb) AS asked("modelId" integer, sku text)
    JOIN variant v ON v.model_id = asked."modelId" AND v.sku = asked.sku AND v.is_active
    JOIN photo_variant pv ON pv.variant_id = v.id
    JOIN photo p ON p.id = pv.photo_id AND p.is_active
    ORDER BY v.model_id, pv.position, p.position, p.id`;
  return new Map(rows.map(({ modelId, ...photo }) => [modelId, photo]));
}
