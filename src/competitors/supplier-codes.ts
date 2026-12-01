// The supplier's code a competitor writes on its product page, read as our supplier and its code (docs/integrations.md,
// «Конкуренти», decisions 2026-11-30). Each competitor names a supplier by a prefix of its own: competitor-a
// "MID::AR1253", competitor-b "036-MO6150". Only the prefixes of our suppliers are here; the rest (PF Concept, Toppoint
// and others we do not import) are counted by the import, never guessed. Checked on the feeds of 2026-11-14..16 against
// the local catalogue on 2026-11-30: the share of codes found as one of our model codes or SKUs is in the comment.
// The competitors have neutral codes here: the repository is public, their names are on the server only (decision
// 2026-11-12, src/competitors/adapter.ts).
import type { SupplierCode } from "../suppliers/registry.js";

export const COMPETITOR_CODES = ["competitor-a", "competitor-b"] as const;
export type CompetitorCode = (typeof COMPETITOR_CODES)[number];

export function isCompetitorCode(value: string): value is CompetitorCode {
  return (COMPETITOR_CODES as readonly string[]).includes(value);
}

// The start of a competitor's env variables: COMPETITOR_A for competitor-a
export function envPrefix(code: CompetitorCode): string {
  return code.toUpperCase().replaceAll("-", "_");
}

// What a competitor's primary price is (the collection service's description of its sources), for the screen to say
// beside it: competitor-a's "all-in" price per piece without VAT, the product with the printing its page opens with
// (colour, technique, print colours, position), for the quantity the page opens with (decision 2026-12-01);
// competitor-b's smallest quantity of its scale, without printing and without VAT
export const PRICE_TERMS: Record<CompetitorCode, "page-quantity" | "unprinted-net"> = {
  "competitor-a": "page-quantity",
  "competitor-b": "unprinted-net",
};
export type PriceTerms = (typeof PRICE_TERMS)[CompetitorCode];

const PREFIXES: Record<CompetitorCode, { separator: string; suppliers: Record<string, SupplierCode> }> = {
  "competitor-a": {
    separator: "::",
    suppliers: {
      MID: "midocean", // 953 of 964
      MAK: "makito", // 612 of 613
      AND: "anda", // 360 of 361
      INS: "inspirion", // 29 of 31
      // Xindao, which we do not import; Axpol sells part of it under the same codes P###.##: 27 of 463
      XIN: "axpol",
    },
  },
  "competitor-b": {
    separator: "-",
    suppliers: {
      "2028": "anda", // 1681 of 1683
      "036": "midocean", // 1500 of 1501
      "090": "macma", // 850 of 853
      "141": "easygifts", // 455 of 458
      // Xindao, as competitor-a's XIN: 31 of 1077
      "064": "axpol",
    },
  },
};

export interface SupplierRef {
  // As the competitor writes it: "MID", "036"
  prefix: string;
  // Our supplier, null for a prefix of a supplier we do not import
  source: SupplierCode | null;
  // The supplier's code: a model code or a SKU of ours
  code: string;
}

// null: the code has no prefix of this competitor's form
export function supplierRef(competitor: CompetitorCode, sku: string): SupplierRef | null {
  const { separator, suppliers } = PREFIXES[competitor];
  const at = sku.indexOf(separator);
  if (at <= 0) return null;
  const prefix = sku.slice(0, at);
  const code = sku.slice(at + separator.length).trim();
  if (!code) return null;
  return { prefix, source: Object.hasOwn(suppliers, prefix) ? suppliers[prefix] ?? null : null, code };
}
