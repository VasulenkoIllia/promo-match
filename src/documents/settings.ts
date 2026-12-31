// Our details, the defaults of a new document and the series of numbers (docs/integrations.md, «Документи»; owner's
// decision 2026-12-31: every changing thing has a default, and a document may differ from it). Saved by an admin; a
// document keeps what it was issued with.
import type { Prisma, PrismaClient } from "../generated/prisma/client.js";
import { NumberedKind } from "../generated/prisma/enums.js";
import { DocumentSettingsError } from "./errors.js";
import { type Series, setSeries } from "./numbering.js";

const ROW_ID = 1;

export const SETTING_TEXTS = [
  "name", "owner", "street", "postalCode", "city", "country", "phone", "email", "website", "vatId", "taxNumber", "bankName",
  "iban", "bic", "productionTime",
] as const;
type SettingText = (typeof SETTING_TEXTS)[number];

interface SettingNumbers {
  // Of the net price
  vatPercent: number;
  // On the cost, not of the price; null: not set
  markupPercent: number | null;
  prepaymentPercent: number;
  offerValidDays: number;
  paymentDays: number;
}

export type DocumentDefaults = Record<SettingText, string | null> & SettingNumbers;
export type SeriesByKind = Record<NumberedKind, Series>;

export interface DocumentSettingsAnswer {
  settings: DocumentDefaults;
  numbering: SeriesByKind;
}

// Those changed; the rest stay as they are, so a stale tab does not put back what another admin changed
export interface DocumentSettingsChange {
  settings?: Partial<DocumentDefaults>;
  numbering?: Partial<Record<NumberedKind, Partial<Series>>>;
}

export interface DocumentSettingsService {
  read(): Promise<DocumentSettingsAnswer>;
  // DocumentSettingsError: a number the series has given already
  save(change: DocumentSettingsChange, userId: number): Promise<DocumentSettingsAnswer>;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const BIC = /^[A-Z]{6}[A-Z0-9]{2}(?:[A-Z0-9]{3})?$/;
const IBAN = /^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/;
const IBAN_MODULUS = 97;

// The check digits of an IBAN (ISO 13616): a mistyped digit would send the clients' payments elsewhere
export function isIban(text: string): boolean {
  if (!IBAN.test(text)) return false;
  const moved = text.slice(4) + text.slice(0, 4);
  // A letter counts as two digits, A 10 to Z 35
  const digits = [...moved].map((char) => String(Number.parseInt(char, 36))).join("");
  return [...digits].reduce((rest, digit) => (rest * 10 + Number(digit)) % IBAN_MODULUS, 0) === 1;
}

function parsedText(key: SettingText, text: string | null): string | null {
  const tidy = text?.replaceAll(/\s+/g, " ").trim() || null;
  if (tidy === null) return null;
  if (key === "email" && !EMAIL.test(tidy)) throw new DocumentSettingsError("email: not an email address");
  if (key !== "iban" && key !== "bic") return tidy;
  const code = tidy.replaceAll(" ", "").toUpperCase();
  if (key === "iban" && !isIban(code)) throw new DocumentSettingsError("iban: the check digits do not match");
  if (key === "bic" && !BIC.test(code)) throw new DocumentSettingsError("bic: not a BIC of 8 or 11 characters");
  return code;
}

const REQUIRED_NUMBERS = ["vatPercent", "prepaymentPercent", "offerValidDays", "paymentDays"] as const;

// Two decimals, as the columns hold: a third would be rounded away without a word
function checkPercent(key: "vatPercent" | "markupPercent", value: number | null | undefined): void {
  if (typeof value === "number" && Number(value.toFixed(2)) !== value) {
    throw new DocumentSettingsError(`${key}: at most two decimals`);
  }
}

// The texts tidied and checked; the bounds of the numbers are the schema's (settings-routes.ts)
export function parseSettingsChange(change: DocumentSettingsChange): DocumentSettingsChange {
  const settings = { ...change.settings };
  for (const key of SETTING_TEXTS) {
    const text = settings[key];
    if (text !== undefined) settings[key] = parsedText(key, text);
  }
  for (const key of REQUIRED_NUMBERS) {
    const value: number | null | undefined = settings[key];
    if (value === null) throw new DocumentSettingsError(`${key}: give a number`);
  }
  checkPercent("vatPercent", settings.vatPercent);
  checkPercent("markupPercent", settings.markupPercent);
  const numbering = change.numbering ?? {};
  for (const [kind, series] of Object.entries(numbering)) {
    const prefix: string | null | undefined = series.prefix;
    if (prefix === null) throw new DocumentSettingsError(`${kind}: give the prefix, empty for none`);
  }
  return { settings, numbering };
}

const SELECT = {
  name: true, owner: true, street: true, postalCode: true, city: true, country: true, phone: true, email: true, website: true,
  vatId: true, taxNumber: true, bankName: true, iban: true, bic: true, productionTime: true, vatPercent: true,
  markupPercent: true, prepaymentPercent: true, offerValidDays: true, paymentDays: true,
} as const;

// What a new order and a new quantity of one start with (src/orders/store.ts)
export function readPriceDefaults(db: Prisma.TransactionClient): Promise<{ vatPercent: Prisma.Decimal; markupPercent: Prisma.Decimal | null }> {
  return db.documentSettings.findUniqueOrThrow({ where: { id: ROW_ID }, select: { vatPercent: true, markupPercent: true } });
}

export function createDocumentSettingsService(db: PrismaClient): DocumentSettingsService {
  async function read(): Promise<DocumentSettingsAnswer> {
    const [row, series] = await db.$transaction([
      db.documentSettings.findUniqueOrThrow({ where: { id: ROW_ID }, select: SELECT }),
      db.numbering.findMany({ select: { kind: true, prefix: true, nextNumber: true } }),
    ]);
    const settings = { ...row, vatPercent: row.vatPercent.toNumber(), markupPercent: row.markupPercent?.toNumber() ?? null };
    // A row per kind: the migration that adds a kind adds its row
    const numbering = Object.fromEntries(series.map(({ kind, ...each }) => [kind, each])) as SeriesByKind;
    return { settings, numbering };
  }

  return {
    read,

    async save({ settings, numbering }, userId) {
      await db.$transaction(async (tx) => {
        await tx.documentSettings.update({ where: { id: ROW_ID }, data: { ...settings, updatedById: userId }, select: { id: true } });
        // In one order for every save, so two at once wait for each other instead of deadlocking
        for (const kind of Object.values(NumberedKind)) {
          const series = numbering?.[kind];
          if (series) await setSeries(tx, kind, series);
        }
      });
      return read();
    },
  };
}
