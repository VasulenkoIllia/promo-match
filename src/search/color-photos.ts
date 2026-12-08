// The photo of the colour a query names on a result's card (stage 5, feedback item 4, owner's decision 2026-11-24): a
// photo of a red mug with the word "green" finds the model by the red photo, and the card showed it red. When the model
// has a variant of a colour the query names and its matched photos show none, the card shows first the photo of such a
// variant. It moves no model: the order is the search's. Knows no source; the colour of a variant is read by the rule the
// search reads a query's colour with (src/search/colors.ts). A variant a code names (its SKU) goes first the same way,
// before the colour: "16225-02" showed the white of 16225-01 (feedback 2026-12-02 item 8, owner's decision 2026-12-06).
// The same photo of each colour group of a model goes to the screen too, for its order «спершу <колір>» with no colour in
// the text (feedback 2026-11-23 item 5 and 2026-12-02 item 6, owner's choice 2026-12-06).
import { jsonParam } from "../import/write.js";
import type { PrismaClient } from "../generated/prisma/client.js";
import { colorGroupsOf } from "./colors.js";
import { type ColorGroup, isColorGroup } from "./query-parse-contract.js";
import { FAILED_PHOTO_LAST, type PhotoRow, type VariantRow } from "./store.js";

export interface ColorVariant {
  // The variant's own id, for the read of its photo
  id: number;
  modelId: number;
  sku: string;
}

// A variant by one of its colour groups: a name of two colours ("black/white") is in both
export interface GroupVariant extends ColorVariant {
  group: ColorGroup;
}

export interface CardPhotos {
  // Of each model, the photo of the variants its card shows first (src/search/results.ts, firstShownVariants)
  first: Map<number, PhotoRow>;
  // Of each model, the photo of each colour group its variants have
  byGroup: Map<number, Map<ColorGroup, PhotoRow>>;
}

// The slot of the variants a card shows first; a group's slot is its name, never empty
const FIRST_SLOT = "";

// The variants of a colour asked, by model and SKU
export function colorVariants(variants: VariantRow[], asked: ColorGroup[]): ColorVariant[] {
  if (!asked.length) return [];
  return variants.filter((row) => row.groupColor !== null && colorGroupsOf(row.groupColor).some((group) => asked.includes(group)))
    .map(({ id, modelId, sku }) => ({ id, modelId, sku }));
}

// Every variant by each colour group of its name; a name the rule does not know gives none
export function groupVariants(variants: VariantRow[]): GroupVariant[] {
  return variants.flatMap(({ id, modelId, sku, groupColor }) => (groupColor === null ? []
    : colorGroupsOf(groupColor).map((group) => ({ id, modelId, sku, group }))));
}

// One read for both: of each model and slot, the first active photo of the slot's variants, in the order the supplier
// gives them (variant position, photo position, id); bounded by the results' variants. Each variant's first photo is read
// once by its key, whatever slots it is in, and the slot takes the first of its variants' firsts: the whole list joined
// and sorted took 250 ms on the 100 models with most variants (10 449, Makito, 2026-12-06), this 95 ms. A photo that
// failed (src/search/store.ts, FAILED_PHOTO_LAST) is left out, not put last: put first, it would take the place of the
// cover, which shows (10 Makito variants have none but such photos, 2026-12-06).
export async function readCardPhotos(db: PrismaClient, first: ColorVariant[], grouped: GroupVariant[]): Promise<CardPhotos> {
  const asked = [
    ...first.map(({ id }) => ({ variantId: id, slot: FIRST_SLOT })),
    ...grouped.map(({ id, group }) => ({ variantId: id, slot: group })),
  ];
  const photos: CardPhotos = { first: new Map(), byGroup: new Map() };
  if (!asked.length) return photos;
  const rows = await db.$queryRaw<(PhotoRow & { modelId: number; slot: string })[]>`
    WITH asked AS (
      SELECT * FROM jsonb_to_recordset(${jsonParam(asked)}::jsonb) AS asked("variantId" integer, slot text)
    ), best AS (
      SELECT variant_first."modelId", asked_variant."variantId", variant_first."photoId", variant_first."variantPosition",
        variant_first."photoPosition"
      FROM (SELECT DISTINCT "variantId" FROM asked) asked_variant
      CROSS JOIN LATERAL (
        SELECT v.model_id AS "modelId", pv.photo_id AS "photoId", pv.position AS "variantPosition", p.position AS "photoPosition"
        FROM variant v
        JOIN photo_variant pv ON pv.variant_id = v.id
        JOIN photo p ON p.id = pv.photo_id AND p.is_active AND NOT (${FAILED_PHOTO_LAST})
        WHERE v.id = asked_variant."variantId" AND v.is_active
        ORDER BY pv.position, p.position, p.id LIMIT 1
      ) variant_first
    ), chosen AS (
      SELECT DISTINCT ON (best."modelId", asked.slot) best."modelId", asked.slot, best."photoId"
      FROM asked JOIN best ON best."variantId" = asked."variantId"
      ORDER BY best."modelId", asked.slot, best."variantPosition", best."photoPosition", best."photoId"
    ), shown AS (
      SELECT p.id, p.url, p.url_large AS "urlLarge", p.thumb_sha256 AS "thumbSha256",
        array(SELECT v.sku FROM photo_variant pv JOIN variant v ON v.id = pv.variant_id
          WHERE pv.photo_id = p.id AND v.is_active ORDER BY v.sku) AS skus
      FROM photo p WHERE p.id IN (SELECT "photoId" FROM chosen)
    )
    SELECT chosen."modelId", chosen.slot, shown.id, shown.url, shown."urlLarge", shown."thumbSha256", shown.skus
    FROM chosen JOIN shown ON shown.id = chosen."photoId"`;
  for (const { modelId, slot, ...photo } of rows) {
    if (slot === FIRST_SLOT) {
      photos.first.set(modelId, photo);
    } else if (isColorGroup(slot)) {
      // Always a group: the slots are made above
      const groups = photos.byGroup.get(modelId) ?? new Map<ColorGroup, PhotoRow>();
      groups.set(slot, photo);
      photos.byGroup.set(modelId, groups);
    }
  }
  return photos;
}
