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

// A whole percent: lessPercent works on whole numbers, and 100 would leave no price
export const MAX_DISCOUNT_PERCENT = 99;

const PERCENT = 100;
// A percent of an amount has two decimal places more than the amount
const PERCENT_PLACES = 2;

// amount × (100 - percent) / 100 on the digits, so no float rounding creeps in: "3.40" less 25% is "2.55". Also of a
// competitor's price ordered online (src/competitors/online-discount.ts)
export function lessPercent(amount: string, percent: number): string {
  const [whole = "", fraction = ""] = amount.split(".");
  const places = fraction.length + PERCENT_PLACES;
  const digits = (BigInt(`${whole}${fraction}`) * BigInt(PERCENT - percent)).toString().padStart(places + 1, "0");
  const rest = digits.slice(-places).replace(/0+$/, "");
  return rest ? `${digits.slice(0, -places)}.${rest}` : digits.slice(0, -places);
}

// The code's percent of a supplier that takes a discount; undefined for one that takes none
export function defaultDiscount(code: string): number | undefined {
  return Object.hasOwn(DISCOUNT_DEFAULTS, code) ? DISCOUNT_DEFAULTS[code] : undefined;
}
