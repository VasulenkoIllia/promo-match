// What a search paid at list prices, by action, for the ledger of AI costs (src/costs/ledger.ts): the vectors of its
// photos and text, Claude's reading of its text and Claude's feature checks, each priced where its call was made
// (src/search/search.ts, QueryEmbedder; src/search/query-parse.ts; src/search/feature-check.ts). An estimate, not the
// bill; never sent to the browser (src/search/routes.ts).
import type { Spend } from "../costs/ledger.js";
import { checksUsd, type FeatureCheck } from "./feature-check.js";
import { SEARCH_MODELS, type SearchModelName } from "./models.js";
import { type QueryParse, readingUsd } from "./query-parse.js";

// The query's vectors: the photos and the characters of texts the provider was paid for
export interface VectorSpend {
  photos: number;
  textChars: number;
  listUsd: number;
}

export const NO_VECTORS: Readonly<VectorSpend> = { photos: 0, textChars: 0, listUsd: 0 };

// The photos and characters the query's calls were priced by (src/search/search.ts, QueryEmbedder.embed), with what
// they cost: one set of calls per input
export function vectorSpendOf(inputs: { text?: string; images?: readonly unknown[] }[], priced: { priceUsd: number }[]):
  VectorSpend {
  return {
    photos: inputs.reduce((sum, { images = [] }) => sum + images.length, 0),
    textChars: inputs.reduce((sum, { text }) => sum + (text?.length ?? 0), 0),
    listUsd: priced.reduce((sum, { priceUsd }) => sum + priceUsd, 0),
  };
}

function tokens(checks: FeatureCheck[], key: "inputTokens" | "outputTokens"): number {
  return checks.reduce((sum, check) => sum + (check.usage?.[key] ?? 0), 0);
}

// One spend per action; one that cost nothing (a kept reading, a search by codes alone) is left to the ledger to skip
export function searchSpends(model: SearchModelName, vectors: VectorSpend, queryParse: QueryParse | null,
  checks: FeatureCheck[]): Spend[] {
  const spends: Spend[] = [{ action: "search_vectors", provider: SEARCH_MODELS[model].provider, model, ...vectors }];
  if (queryParse?.usage) {
    spends.push({
      action: "search_reading", provider: "claude", model: queryParse.model, inputTokens: queryParse.usage.inputTokens,
      outputTokens: queryParse.usage.outputTokens, listUsd: readingUsd(queryParse),
    });
  }
  const [check] = checks;
  if (check) {
    spends.push({
      action: "search_feature_check", provider: "claude", model: check.model, inputTokens: tokens(checks, "inputTokens"),
      outputTokens: tokens(checks, "outputTokens"), listUsd: checksUsd(checks),
    });
  }
  return spends;
}
