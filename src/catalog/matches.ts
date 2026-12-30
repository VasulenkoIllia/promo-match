// The other side of a model's matches by code, EAN or a person's word (docs/integrations.md, «Каталог», «Конкуренти»; decisions
// 2026-11-30 and 2026-12-30): for a supplier's model, the competitors' products that sell it, each with its price as the site
// gives it and when the collection service last saw the page; for a competitor's product, the suppliers' models it is; for
// both, the pairs taken off by hand. Prices side by side, never a verdict: the competitors' prices hold other terms than a
// purchase price (with printing, a quantity, VAT).
import type { PrismaClient } from "../generated/prisma/client.js";
import { MAX_MATCHES } from "../competitors/match-decisions.js";
import { onlineDiscountOf, withOnlinePrice } from "../competitors/online-discount.js";
import { type PriceTerms, priceTermsOf } from "../competitors/supplier-codes.js";
import type { ShownPrice } from "../search/results.js";
import { shownText } from "./shown-texts.js";

export interface MatchedModel {
  modelId: number;
  source: { code: string; name: string };
  code: string;
  // German where the source gives it (src/catalog/shown-texts.ts)
  name: string | null;
}

export interface PairedModel extends MatchedModel {
  // A person put the pair: neither the code nor the EAN on the competitor's page gives it
  isManual: boolean;
}

export interface CompetitorOffer extends PairedModel {
  // The competitor's own page
  pageUrl: string | null;
  // The lowest primary price of an active variant
  price: ShownPrice | null;
  priceTerms: PriceTerms | null;
  // When the collection service last saw the page, ISO (src/competitors/normalize.ts, pageAttributes); null: not known
  collectedAt: string | null;
}

export interface ModelMatches {
  competitors: CompetitorOffer[];
  suppliers: PairedModel[];
  // Of either side: what a person said is not the same product, the last taken off first. Off sale left out, as above
  removed: MatchedModel[];
}

interface ModelRow {
  modelId: number;
  sourceCode: string;
  sourceName: string;
  code: string;
  name: string | null;
}

interface PairedRow extends ModelRow {
  isManual: boolean;
}

interface OfferRow extends PairedRow {
  pageUrl: string | null;
  priceAmount: string | null;
  priceCurrency: string | null;
  priceMinQuantity: number | null;
  // The product's own terms (src/competitors/supplier-codes.ts, priceTermsOf)
  priceTerms: string | null;
  // The source's source_settings.discount_percent (src/competitors/online-discount.ts, onlineDiscountOf)
  savedDiscount: number | null;
  collectedAt: string | null;
}

const matchedModel = ({ modelId, sourceCode, sourceName, code, name }: ModelRow): MatchedModel =>
  ({ modelId, source: { code: sourceCode, name: sourceName }, code, name });

const pairedModel = (row: PairedRow): PairedModel => ({ ...matchedModel(row), isManual: row.isManual });

export function competitorOffer(row: OfferRow): CompetitorOffer {
  const { priceAmount, priceCurrency, priceMinQuantity } = row;
  return {
    ...pairedModel(row),
    pageUrl: row.pageUrl,
    price: priceAmount !== null && priceCurrency !== null && priceMinQuantity !== null
      ? withOnlinePrice({ amount: priceAmount, currency: priceCurrency, minQuantity: priceMinQuantity },
        onlineDiscountOf(row.sourceCode, row.savedDiscount)) : null,
    priceTerms: priceTermsOf(row.sourceCode, row.priceTerms),
    collectedAt: row.collectedAt,
  };
}

export async function readMatches(db: PrismaClient, modelId: number): Promise<ModelMatches> {
  // Both through the pair's keys: the primary key (competitor_model_id, model_id) and the index on model_id
  const [offers, suppliers, removed] = await Promise.all([
    db.$queryRaw<OfferRow[]>`
      SELECT c.id AS "modelId", cs.code AS "sourceCode", cs.name AS "sourceName", c.code,
        ${shownText("c.name")} AS name, cm.method = 'manual' AS "isManual", c.attributes->>'pageUrl' AS "pageUrl",
        low.amount::text AS "priceAmount", low.currency AS "priceCurrency", low.min_quantity AS "priceMinQuantity",
        c.attributes->>'priceTerms' AS "priceTerms", ss.discount_percent::integer AS "savedDiscount",
        c.attributes->>'seenAt' AS "collectedAt"
      FROM competitor_match cm
      JOIN product_model c ON c.id = cm.competitor_model_id AND c.is_active
      JOIN source cs ON cs.id = c.source_id
      LEFT JOIN source_settings ss ON ss.source_id = cs.id
      LEFT JOIN LATERAL (SELECT pr.amount, pr.currency, pr.min_quantity FROM variant v
        JOIN price pr ON pr.variant_id = v.id AND pr.is_primary AND pr.is_active
        WHERE v.model_id = c.id AND v.is_active ORDER BY pr.amount, pr.id LIMIT 1) low ON true
      WHERE cm.model_id = ${modelId}
      ORDER BY cs.code, low.amount NULLS LAST, c.code
      LIMIT ${MAX_MATCHES}`,
    db.$queryRaw<PairedRow[]>`
      SELECT m.id AS "modelId", s.code AS "sourceCode", s.name AS "sourceName", m.code,
        ${shownText("m.name")} AS name, cm.method = 'manual' AS "isManual"
      FROM competitor_match cm
      JOIN product_model m ON m.id = cm.model_id AND m.is_active
      JOIN source s ON s.id = m.source_id
      WHERE cm.competitor_model_id = ${modelId}
      ORDER BY s.code, m.code
      LIMIT ${MAX_MATCHES}`,
    db.$queryRaw<ModelRow[]>`
      SELECT o.id AS "modelId", s.code AS "sourceCode", s.name AS "sourceName", o.code,
        ${shownText("o.name")} AS name
      FROM competitor_match_decision d
      JOIN product_model o ON o.id = CASE WHEN d.model_id = ${modelId} THEN d.competitor_model_id ELSE d.model_id END AND o.is_active
      JOIN source s ON s.id = o.source_id
      WHERE (d.model_id = ${modelId} OR d.competitor_model_id = ${modelId}) AND NOT d.is_same
      ORDER BY d.decided_at DESC, o.id
      LIMIT ${MAX_MATCHES}`,
  ]);
  return { competitors: offers.map(competitorOffer), suppliers: suppliers.map(pairedModel), removed: removed.map(matchedModel) };
}
