// «Опускати інші типи товару» (stage 5, feedback item 2, owner's decision 2026-11-24, docs/decisions.md): a text names
// the kind of product it asks for, and its reading names the shared category of that kind (sharedCategories,
// src/search/query-parse-contract.ts). A model the shared categories map to another category sinks by the factor a
// ruled-out model does (src/search/tuning.ts, exclusionFactor): carabiners and bottles go below the mugs a "mug with a
// carabiner handle" asks for. A model no category maps keeps its place, so a gap in the mapping costs no one a place;
// nothing leaves the ranking. The setting isOtherTypeSink (src/search/settings.ts), off by default. Knows no source.
import type { PrismaClient } from "../generated/prisma/client.js";
import { type FusedModel, liftModels } from "./rank.js";
import { readModelsInCategories, readSharedCategoryIds } from "./store.js";

// The same as DEFAULT_TUNING.exclusionFactor: at RRF's k 60 it takes the first of two lists to about the 60th place
export const OTHER_TYPE_FACTOR = 0.5;

// The models mapped to some category, none of those named
export function otherTypeIds(modelIds: number[], named: ReadonlySet<number>, mapped: ReadonlySet<number>): Set<number> {
  return new Set(modelIds.filter((id) => mapped.has(id) && !named.has(id)));
}

// The ranking with the models of other categories sunk; a code the database lacks names nothing, as a lift's does
export async function sinkOtherTypes(db: PrismaClient, fused: FusedModel[], codes: string[]): Promise<FusedModel[]> {
  const categoryIds = (await readSharedCategoryIds(db, codes)).flatMap(({ categoryId }) => (categoryId === null ? [] : [categoryId]));
  if (!categoryIds.length || !fused.length) return fused;
  const modelIds = fused.map(({ modelId }) => modelId);
  const [named, mapped] = await Promise.all([
    readModelsInCategories(db, modelIds, categoryIds), readModelsInCategories(db, modelIds, null),
  ]);
  return liftModels(fused, otherTypeIds(modelIds, named, mapped), OTHER_TYPE_FACTOR);
}
