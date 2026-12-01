// The owner's markup on the AI calls the client pays for (owner's decision 2026-12-01, docs/decisions.md): AI_COST_MARKUP,
// 3 when empty. Read when an action goes into the ledger and kept in its row, so a new markup changes no past amount.
// The app and the workers that pay for calls read it at their start, so a broken value stops them before any call.
import { ConfigError } from "../config.js";

export const DEFAULT_AI_COST_MARKUP = 3;
// Below 1 the client would pay under the list price; ai_cost.markup is numeric(8, 4)
const MIN_MARKUP = 1;
const MAX_MARKUP = 9_999;
// A plain decimal with the places the column keeps: no 0x10, 1e2 or a fifth place the database would round away
const MARKUP_FORMAT = /^\d{1,4}(?:\.\d{1,4})?$/;

export function aiCostMarkup(): number {
  const raw = process.env.AI_COST_MARKUP;
  if (!raw) return DEFAULT_AI_COST_MARKUP;
  const value = Number(raw);
  if (!MARKUP_FORMAT.test(raw) || value < MIN_MARKUP || value > MAX_MARKUP) {
    throw new ConfigError(`AI_COST_MARKUP must be a number from ${MIN_MARKUP} to ${MAX_MARKUP} with up to 4 decimal places,`
      + ` got "${raw}"`);
  }
  return value;
}
