// What a search paid at list prices, by action, for the ledger of AI costs (src/costs/ledger.ts): the vectors of its
// photos and text, Claude's reading of its text and Claude's feature checks, each priced where its call was made
// (src/search/search.ts, QueryEmbedder; src/search/query-parse.ts; src/search/feature-check.ts). An estimate, not the
// bill; never sent to the browser (src/search/routes.ts).
import type { Spend } from "../costs/ledger.js";
import { checksUsd, type FeatureCheck } from "./feature-check.js";
import { SEARCH_MODELS, type SearchModelName } from "./models.js";
import { type ReadingUsage, readingUsd } from "./query-parse.js";

// The query's vectors: the photos and the characters of texts the provider was paid for
export interface VectorSpend {
  photos: number;
  textChars: number;
  listUsd: number;
}

export const NO_VECTORS: Readonly<VectorSpend> = { photos: 0, textChars: 0, listUsd: 0 };

function tokens(checks: FeatureCheck[], key: "inputTokens" | "outputTokens"): number {
  return checks.reduce((sum, check) => sum + (check.usage?.[key] ?? 0), 0);
}

// One spend per action; one that cost nothing (a kept reading, a search by codes alone) is left to the ledger to skip
export function searchSpends(model: SearchModelName, vectors: VectorSpend, reading: ReadingUsage | null,
  checks: FeatureCheck[]): Spend[] {
  const spends: Spend[] = [{ action: "search_vectors", provider: SEARCH_MODELS[model].provider, model, ...vectors }];
  if (reading?.usage) {
    spends.push({
      action: "search_reading", provider: "claude", model: reading.model, inputTokens: reading.usage.inputTokens,
      outputTokens: reading.usage.outputTokens, listUsd: readingUsd(reading),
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

// What one search has paid so far, added to as each paid call answers (src/search/search.ts): the answer's spends, and
// through onChange (which must not throw) those of a search that fails after a paid call, which the route still writes
// (src/search/routes.ts)
export class SearchSpends {
  #vectors: VectorSpend = { ...NO_VECTORS };
  #reading: ReadingUsage | null = null;
  #checks: FeatureCheck[] = [];

  constructor(private readonly model: SearchModelName, private readonly onChange: (spends: Spend[]) => void = () => undefined) {}

  // One call of the query's vectors that answered
  addVectors({ photos, textChars, listUsd }: VectorSpend): void {
    const sum = this.#vectors;
    this.#vectors = { photos: sum.photos + photos, textChars: sum.textChars + textChars, listUsd: sum.listUsd + listUsd };
    this.onChange(this.list());
  }

  // Claude's reading, as soon as it answered (src/search/query-parse.ts, ParseOptions.onPaid)
  addReading(reading: ReadingUsage): void {
    this.#reading = reading;
    this.onChange(this.list());
  }

  addCheck(check: FeatureCheck): void {
    this.#checks.push(check);
    this.onChange(this.list());
  }

  list(): Spend[] {
    return searchSpends(this.model, this.#vectors, this.#reading, this.#checks);
  }
}
