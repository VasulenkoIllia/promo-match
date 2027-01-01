// What a reminder of an invoice not paid in time says, and which one is next (stage 10, step 7, docs/integrations.md,
// «Нагадування про оплату»; the client's papers of 2026-12-31, case 4): every text and sum of it named one by one, so nothing
// else of the order can come into it. Pure.
import type { Recipient, Seller } from "../documents/parties.js";

// «Zahlungserinnerung» and nine «Mahnung» after it; more than anyone sends
const MAX_LEVEL = 10;

export interface ReminderContent {
  // As the settings have it now: where to pay may have changed since the invoice
  seller: Seller;
  // «Ihr Ansprechpartner»
  manager: string;
  // As the invoice has both
  client: Recipient;
  clientNumber: string | null;
  invoiceNumber: string;
  level: number;
  // Money as text with a point, in EUR, with VAT: what the invoice asks for, what has come, and the rest
  gross: string;
  paid: string;
  left: string;
}

// As the client's papers name them: the first one, then «Mahnung 1», «Mahnung 2» and so on
export const reminderName = (level: number): string => (level === 1 ? "Zahlungserinnerung" : `Mahnung ${level - 1}`);

export const reminderNumber = (invoiceNumber: string, level: number): string => `${invoiceNumber}-${level}`;

// The level of the next one, each after the one before it; null: the invoice is not overdue, or has them all
export const nextLevel = (given: number, isOverdue: boolean): number | null => (isOverdue && given < MAX_LEVEL ? given + 1 : null);
