// The days of the documents of an order, as YYYY-MM-DD (docs/integrations.md, «Документи»). Pure.
const DAY_MS = 86_400_000;
// The day of a document is that of the firm that gives it
const TIME_ZONE = "Europe/Berlin";

// Of a field in a request's schema; isDay tells the rest
export const DAY_PATTERN = "^\\d{4}-\\d{2}-\\d{2}$";

export function today(now = new Date()): string {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: TIME_ZONE }).format(now);
}

export function dayAfter(day: string, days: number): string {
  return new Date(Date.parse(day) + days * DAY_MS).toISOString().slice(0, 10);
}

// Of a date column, which the database gives as the midnight of UTC
export const dayOf = (date: Date): string => date.toISOString().slice(0, 10);

// The 30th of February parses into March: a day is one that comes back as it was
export const isDay = (text: string): boolean => !Number.isNaN(Date.parse(text)) && dayAfter(text, 0) === text;
