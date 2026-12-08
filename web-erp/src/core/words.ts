// The words of the moment: the project's t() and the kit's formatters in the interface's language. The pure text modules
// (core/*-text.ts) take them instead of holding Ukrainian of their own, so that one switch in the user menu turns the
// whole screen, numbers and dates too.
import type { TFunction } from "i18next";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { useFormat } from "@/lib/format";

export type Format = Pick<ReturnType<typeof useFormat>, "locale" | "number" | "date">;

export interface Words {
  t: TFunction<"app">;
  format: Format;
}

// A text put together when it is shown: kept in state (an error, a status line), it follows the language picked later
export type Message = (words: Words) => string;

export function useWords(): Words {
  const { t } = useTranslation();
  const format = useFormat();
  return useMemo(() => ({ t, format }), [t, format]);
}

// A moment from the server, by the user's clock; one it cannot read is shown as it is
export function momentText({ format }: Words, iso: string): string {
  return Number.isNaN(Date.parse(iso)) ? iso : format.date(iso, "dateTime");
}

// A calendar day of the API (YYYY-MM-DD); one it cannot read is shown as it is
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

export function dayText({ format }: Words, day: string): string {
  return ISO_DAY.test(day) && !Number.isNaN(Date.parse(day)) ? format.date(day, "date") : day;
}
