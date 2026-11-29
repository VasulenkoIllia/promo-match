// Our discount off a supplier's price, which its adapter takes at the import: Axpol off NetPriceEUR (decision
// 2026-11-19), Blue Collection off the EUR catalogue price (2026-11-23). Which prices it applies to is each adapter's
// rule; how much is the admin's setting on the supplier's card (src/suppliers/settings.ts, decision 2026-11-29), and
// these percents hold only for a source the card has not set up yet. The server reads this file, so it imports no
// adapter.
export const AXPOL_DISCOUNT_PERCENT = 25;
export const BLUECOLLECTION_DISCOUNT_PERCENT = 45;

const DISCOUNT_DEFAULTS: Readonly<Record<string, number>> = {
  axpol: AXPOL_DISCOUNT_PERCENT, bluecollection: BLUECOLLECTION_DISCOUNT_PERCENT,
};

// A whole percent: lessPercent (src/suppliers/axpol/normalize.ts) works on whole numbers, and 100 would leave no price
export const MAX_DISCOUNT_PERCENT = 99;

// The code's percent of a supplier that takes a discount; undefined for one that takes none
export function defaultDiscount(code: string): number | undefined {
  return Object.hasOwn(DISCOUNT_DEFAULTS, code) ? DISCOUNT_DEFAULTS[code] : undefined;
}
