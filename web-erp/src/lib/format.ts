import { useMemo } from "react"

import {
  currencyDigits,
  currencyLabel,
  DATE_STYLES,
  decimalToMinor,
  formatDate,
  formatDateRange,
  formatDecimal,
  formatMoney,
  formatNumber,
  formatPercent,
  formatPrice,
  formatRelative,
  isoWeek,
  minorToDecimal,
  numberSeparators,
  pluralCategory,
  type DateOptions,
  type DateStyle,
  type DateValue,
  type Money,
  type RelativeOptions,
} from "@/lib/format-core"
import { useLanguage } from "@/lib/i18n"
import { useUserTimeZone } from "@/lib/user-timezone"

export {
  currencyDigits,
  currencyLabel,
  DATE_STYLES,
  decimalToMinor,
  formatDate,
  formatDateRange,
  formatDecimal,
  formatMoney,
  formatNumber,
  formatPercent,
  formatPrice,
  formatRelative,
  isoWeek,
  minorToDecimal,
  numberSeparators,
  pluralCategory,
  type DateOptions,
  type DateStyle,
  type DateValue,
  type Money,
  type RelativeOptions,
}

/** Форматери з локаллю поточної мови інтерфейсу й поясом користувача. */
export function useFormat() {
  const { locale } = useLanguage()
  const timeZone = useUserTimeZone()
  return useMemo(
    () => ({
      locale,
      /** Пояс, у якому показуються мітки часу; undefined — пояс пристрою. */
      timeZone,
      number: (value: number | bigint, options?: Intl.NumberFormatOptions) =>
        formatNumber(value, locale, options),
      percent: (value: number, options?: Intl.NumberFormatOptions) =>
        formatPercent(value, locale, options),
      money: (money: Money) => formatMoney(money, locale),
      decimal: (value: string) => formatDecimal(value, locale),
      price: (price: string, currency: string) =>
        formatPrice(price, currency, locale),
      date: (value: DateValue, style: DateStyle, options?: DateOptions) =>
        formatDate(value, style, locale, { timeZone, ...options }),
      dateRange: (
        from: DateValue,
        to: DateValue,
        style: Exclude<DateStyle, "weekdayDayMonth">,
        options?: DateOptions,
      ) => formatDateRange(from, to, style, locale, { timeZone, ...options }),
      relative: (value: DateValue, options?: RelativeOptions) =>
        formatRelative(value, locale, { timeZone, ...options }),
    }),
    [locale, timeZone],
  )
}
