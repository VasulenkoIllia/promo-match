// The words and the number formats all the documents of an order share, in German as the client's samples have them
// (docs/integrations.md, «Документи»); the look and the final texts come with the design, step 8 of stage 10. Pure.
import type { Recipient, Seller } from "./parties.js";

export const REGARDS = "Mit freundlichen Grüßen";
// Of a confirmation and a delivery note, as the client's samples have them
export const ORDERED_INTRO = "vielen Dank für Ihre Anfrage. Gerne unterbreiten wir Ihnen das gewünschte freibleibende Angebot:";
export const ORDERED_CLOSING = ["Für Rückfragen stehen wir Ihnen jederzeit gerne zur Verfügung.", "Wir bedanken uns sehr für Ihr Vertrauen."];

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
function personLine({ salutation, firstName, lastName }: Recipient): string {
  const name = joined([firstName, lastName]);
  if (!name) return "";
  return joined([salutation === "mr" ? "Herrn" : salutation === "ms" ? "Frau" : null, name]);
}

export function addressLines(client: Recipient): string[] {
  const { companyName, street, postalCode, city, country } = client;
  return [companyName ?? "", personLine(client), street ?? "", joined([postalCode, city]), country ?? ""].filter(Boolean);
}

// Where the goods go; null: to the client's own address, which stands at the head already
export const otherAddress = (address: string | null, client: Recipient): string | null =>
  (address === addressLines(client).join("\n") ? null : address);

// The firm, or the person: a street put right leaves the client the same
export const addresseeOf = (client: Recipient): string | undefined => addressLines(client)[0];

// Under an invoice: when and where to pay. days: 0, at once. isBeforeDelivery: the goods wait for the whole sum
export function paymentLines(days: number, dueOn: string, isBeforeDelivery = false): string[] {
  const isAtOnce = days === 0;
  const terms = isAtOnce ? "Zahlbar sofort ohne Abzug." : `Zahlung innerhalb von ${days} ${days === 1 ? "Tag" : "Tagen"} ab Rechnungseingang ohne Abzüge.`;
  return [
    `Zahlungsbedingungen: ${terms}${isBeforeDelivery ? " Die Lieferung erfolgt nach vollständigem Zahlungseingang." : ""}`,
    "",
    "Bitte überweisen Sie den Rechnungsbetrag unter Angabe der Rechnungsnummer auf das unten angegebene Konto.",
    `Der Rechnungsbetrag ist ${isAtOnce ? "sofort" : `bis zum ${dayText(dueOn)}`} fällig.`,
  ];
}

// By name only where it is known how the person is addressed
export function greeting({ salutation, lastName }: Recipient): string {
  if (salutation === "mr" && lastName) return `Sehr geehrter Herr ${lastName},`;
  if (salutation === "ms" && lastName) return `Sehr geehrte Frau ${lastName},`;
  return "Sehr geehrte Damen und Herren,";
}

// The small line over the client's address, as in the window of an envelope
export function senderLine({ name, street, postalCode, city }: Seller): string {
  return joined([name, street, joined([postalCode, city])], " - ");
}

// In groups of four, as it is printed for people (ISO 13616)
const ibanText = (iban: string): string => iban.replaceAll(/.{4}(?=.)/g, "$& ");

// The columns at the foot of each page, without what the settings do not have
export function footerColumns(seller: Seller): string[][] {
  const labelled = (label: string, value: string | null) => (value ? [`${label} ${value}`] : []);
  return [
    [seller.name ?? "", seller.street ?? "", joined([seller.postalCode, seller.city]), seller.country ?? ""].filter(Boolean),
    [...labelled("Tel.", seller.phone), ...labelled("E-Mail", seller.email), ...labelled("Web", seller.website)],
    [...labelled("USt.-ID", seller.vatId), ...labelled("Steuer-Nr.", seller.taxNumber), ...labelled("Inhaber/-in", seller.owner)],
    [...labelled("Bank", seller.bankName), ...labelled("IBAN", seller.iban && ibanText(seller.iban)), ...labelled("BIC", seller.bic)],
  ];
}
