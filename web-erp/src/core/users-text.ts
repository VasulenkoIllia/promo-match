// The words of the users' page and its errors (pages/UsersPage.tsx; its other words are in i18n/uk.json), kept beside
// text.ts, whose rules they follow
import type { ApiFailure, Role } from "./api";
import { type ErrorText, searchErrorText } from "./text";

const ROLE_NAMES: Record<Role, string> = { admin: "Адміністратор", manager: "Менеджер" };
const moments = new Intl.DateTimeFormat("uk-UA", { dateStyle: "short", timeStyle: "short" });

export function roleName(role: Role): string {
  return ROLE_NAMES[role];
}

// An ISO time from the server; one it cannot read is shown as it is
function dateText(iso: string, format: Intl.DateTimeFormat): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : format.format(date);
}

export function momentText(iso: string): string {
  return dateText(iso, moments);
}

export function defaultStatusText(status: number): string {
  return `Сервер відповів помилкою ${status}. Спробуйте ще раз.`;
}

// The failures that do not depend on the request read the same as the search's
export function statusErrorText(failure: ApiFailure, statusText: (status: number) => string): ErrorText {
  if (failure.kind !== "status" || (failure.detail === null && failure.status >= 500)) return searchErrorText(failure);
  return { message: statusText(failure.status), detail: failure.detail };
}

export function usersErrorText(failure: ApiFailure): ErrorText {
  return statusErrorText(failure, (status) => {
    switch (status) {
      case 403:
        return "Цей розділ лише для адміністратора. Оновіть сторінку.";
      case 404:
        return "Не знайшов цього користувача. Оновіть перелік.";
      case 409:
        return "Свій обліковий запис вимкнути не можна.";
      default:
        return defaultStatusText(status);
    }
  });
}
