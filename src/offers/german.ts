// The words and the number formats of an offer, in German as the client's samples have them (docs/integrations.md,
// «Пропозиції»); the look and the final texts come with the design, step 8 of stage 10. Pure.
import type { OfferClient, OfferSeller } from "./content.js";

export const INTRO = "vielen Dank für Ihre Anfrage und Ihr Interesse an unseren Produkten. Gerne unterbreiten wir Ihnen folgendes freibleibendes Angebot:";
export const CLOSING = ["Für Rückfragen oder Änderungswünsche stehen wir Ihnen gerne zur Verfügung.", "Wir freuen uns auf Ihren Auftrag."];
export const REGARDS = "Mit freundlichen Grüßen";

const MONEY = new Intl.NumberFormat("de-DE", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const COUNT = new Intl.NumberFormat("de-DE");
const PERCENT = new Intl.NumberFormat("de-DE", { maximumFractionDigits: 2 });

export const moneyText = (amount: string): string => `${MONEY.format(Number(amount))} EUR`;
export const piecesText = (quantity: number): string => `${COUNT.format(quantity)} Stk`;
export const percentText = (percent: string): string => `${PERCENT.format(Number(percent))} %`;

// 2026-12-31 → 31.12.2026
export const dayText = (day: string): string => day.split("-").reverse().join(".");

const joined = (parts: (string | null)[], separator = " "): string => parts.filter(Boolean).join(separator);

// "Herrn Max Muster": in the accusative, as an address has it
function personLine({ salutation, firstName, lastName }: OfferClient): string {
  const name = joined([firstName, lastName]);
  if (!name) return "";
  return joined([salutation === "mr" ? "Herrn" : salutation === "ms" ? "Frau" : null, name]);
}

export function addressLines(client: OfferClient): string[] {
  const { companyName, street, postalCode, city, country } = client;
  return [companyName ?? "", personLine(client), street ?? "", joined([postalCode, city]), country ?? ""].filter(Boolean);
}

// By name only where it is known how the person is addressed
export function greeting({ salutation, lastName }: OfferClient): string {
  if (salutation === "mr" && lastName) return `Sehr geehrter Herr ${lastName},`;
  if (salutation === "ms" && lastName) return `Sehr geehrte Frau ${lastName},`;
  return "Sehr geehrte Damen und Herren,";
}

// The small line over the client's address, as in the window of an envelope
export function senderLine({ name, street, postalCode, city }: OfferSeller): string {
  return joined([name, street, joined([postalCode, city])], " - ");
}

// The columns at the foot of each page, without what the settings do not have
export function footerColumns(seller: OfferSeller): string[][] {
  const labelled = (label: string, value: string | null) => (value ? [`${label} ${value}`] : []);
  return [
    [seller.name ?? "", seller.street ?? "", joined([seller.postalCode, seller.city]), seller.country ?? ""].filter(Boolean),
    [...labelled("Tel.", seller.phone), ...labelled("E-Mail", seller.email), ...labelled("Web", seller.website)],
    [...labelled("USt.-ID", seller.vatId), ...labelled("Steuer-Nr.", seller.taxNumber), ...labelled("Inhaber/-in", seller.owner)],
    [...labelled("Bank", seller.bankName), ...labelled("IBAN", seller.iban), ...labelled("BIC", seller.bic)],
  ];
}
