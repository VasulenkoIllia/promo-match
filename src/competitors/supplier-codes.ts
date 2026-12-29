// The supplier's code a competitor writes on its product page, read as our supplier and its code (docs/integrations.md,
// «Конкуренти», decisions 2026-11-30). Three competitors name a supplier by a prefix of their own: competitor-a
// "MID::AR1253", competitor-b "036-MO6150", competitor-g "44-MO2099-40"; competitor-d writes the supplier's article alone
// (partnerRef), a part of competitor-f's own numbers hold a supplier's code (shopNumberRef), competitor-c and competitor-e
// name no code. Only the prefixes of our suppliers are here; the rest
// (Toppoint, Giving Europe and others we do not import) are counted by the import, never guessed. The share of codes
// found as one of our model codes or SKUs is in the comment: checked against the local catalogue on 2026-11-30, PF
// Concept's and Stricker's on 2026-12-28, competitor-g's on 2026-12-29.
// The competitors have neutral codes here: the repository is public, their names are on the server only (decision
// 2026-11-12, src/competitors/adapter.ts).
import type { SupplierCode } from "../suppliers/registry.js";

export const COMPETITOR_CODES = [
  "competitor-a", "competitor-b", "competitor-c", "competitor-d", "competitor-e", "competitor-f", "competitor-g",
] as const;
export type CompetitorCode = (typeof COMPETITOR_CODES)[number];

export function isCompetitorCode(value: string): value is CompetitorCode {
  return (COMPETITOR_CODES as readonly string[]).includes(value);
}

// The start of a competitor's env variables: COMPETITOR_A for competitor-a
export function envPrefix(code: CompetitorCode): string {
  return code.toUpperCase().replaceAll("-", "_");
}

// What a competitor's primary price holds (the collection service's description of its sources), for the screen to say
// beside it. All are per piece and without VAT, for the smallest order but for the first:
// - page-quantity: with the printing the page opens with (colour, technique, print colours, position), for the quantity
//   the page opens with (decision 2026-12-01);
// - unprinted-net: without printing; print-unknown-net: the site has prices with and without it, and the record does not
//   say which this one is; unprinted-print-required: without printing, which is paid on top, and the site sells the
//   product with printing only;
// - printed-plus-setup: with printing, the setup paid once on top; printed-no-setup: with printing, and the site charges
//   no setup; printed-net: with printing, and the record does not say whether a setup is charged;
//   printed-extra-required: with printing, and a surcharge the buyer cannot do without is paid on top (a book's cover);
// - all-in: with printing, setup and delivery.
export const PRICE_TERMS = [
  "page-quantity", "unprinted-net", "unprinted-print-required", "print-unknown-net", "printed-plus-setup", "printed-no-setup",
  "printed-net", "printed-extra-required", "all-in",
] as const;
export type PriceTerms = (typeof PRICE_TERMS)[number];

// The terms of a product whose record says nothing of its own (attributes.priceTerms, which the adapters of
// competitor-b, -c, -d, -f and -g write: the terms differ from product to product there)
const DEFAULT_PRICE_TERMS: Record<CompetitorCode, PriceTerms> = {
  "competitor-a": "page-quantity",
  "competitor-b": "print-unknown-net",
  "competitor-c": "unprinted-net",
  "competitor-d": "printed-plus-setup",
  "competitor-e": "all-in",
  "competitor-f": "print-unknown-net",
  "competitor-g": "unprinted-net",
};

// stored: the product's attributes.priceTerms. null: a supplier's product, or a competitor this code does not know
export function priceTermsOf(sourceCode: string, stored: string | null): PriceTerms | null {
  if (!isCompetitorCode(sourceCode)) return null;
  return PRICE_TERMS.find((terms) => terms === stored) ?? DEFAULT_PRICE_TERMS[sourceCode];
}

// The competitors that write a supplier's code with a prefix
export type PrefixedCompetitor = "competitor-a" | "competitor-b" | "competitor-g";

const PREFIXES: Record<PrefixedCompetitor, { separator: string; suppliers: Record<string, SupplierCode> }> = {
  "competitor-a": {
    separator: "::",
    suppliers: {
      MID: "midocean", // 953 of 964
      MAK: "makito", // 612 of 613
      AND: "anda", // 360 of 361
      INS: "inspirion", // 29 of 31
      PFC: "pfconcept", // 1542 of 1798
      // Stricker goes by two names there
      PSS: "stricker", // 143 of 145
      STR: "stricker", // 36 of 37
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
      "042": "pfconcept", // 1089 of 1242
      "617": "stricker", // 172 of 172
      // Xindao, as competitor-a's XIN: 31 of 1077
      "064": "axpol",
    },
  },
  // On the articles, a colour or a size each
  "competitor-g": {
    separator: "-",
    suppliers: {
      "44": "midocean", // 14 399 of 14 399
      "42": "macma", // 2645 of 2650
      // Xindao, as competitor-a's XIN: 4128 of 6123, nearly all of models Axpol no longer sells
      "51": "axpol",
    },
  },
};

export interface SupplierRef {
  // As the competitor writes it: "MID", "036", "44"
  prefix: string;
  // Our supplier, null for a prefix of a supplier we do not import
  source: SupplierCode | null;
  // The supplier's code: a model code or a SKU of ours
  code: string;
}

// null: the code has no prefix of this competitor's form
export function supplierRef(competitor: PrefixedCompetitor, sku: string): SupplierRef | null {
  const { separator, suppliers } = PREFIXES[competitor];
  const at = sku.indexOf(separator);
  if (at <= 0) return null;
  const prefix = sku.slice(0, at);
  const code = sku.slice(at + separator.length).trim();
  if (!code) return null;
  return { prefix, source: Object.hasOwn(suppliers, prefix) ? suppliers[prefix] ?? null : null, code };
}

// competitor-d's partner number is the supplier's own article with no supplier named beside it. Only the forms that are
// one supplier's of ours are read: of the articles written so on 2026-12-28, the share found as a SKU of the local
// catalogue is in the comment, and the names and colours of a sample agreed. Other forms are the site's own.
const PARTNER_FORMS: { form: RegExp; source: SupplierCode }[] = [
  { form: /^(?:MO|IT|KC|AR)\d{4}[a-z]?-/, source: "midocean" }, // 2061 of 2094
  { form: /^\d{8}$/, source: "pfconcept" }, // 2577 of 2661
  { form: /^\d{5}-\d{3}$/, source: "stricker" }, // 302 of 309
];

// null: not an article of a supplier we import
export function partnerRef(partnerNumber: string): { source: SupplierCode; code: string } | null {
  const source = PARTNER_FORMS.find(({ form }) => form.test(partnerNumber))?.source;
  return source ? { source, code: partnerNumber } : null;
}

// competitor-f numbers the Easy Gifts articles it sells by their code: "AEG01234" is model 1234, and "D" and "O" in place
// of the first letter the same model as another product. Of the 703 numbers of this form 630 are a model of the local
// catalogue, 1426 of the 1444 colours under them its SKUs, and the names and sizes agree (2026-12-29).
const SHOP_NUMBER = /^[ADO]EG0(\d{4})$/;

// null: the number is the site's own
export function shopNumberRef(number: string): { source: SupplierCode; code: string } | null {
  const code = SHOP_NUMBER.exec(number)?.[1];
  return code ? { source: "easygifts", code } : null;
}
