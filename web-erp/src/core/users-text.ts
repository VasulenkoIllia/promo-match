// The roles and the errors of the users' page (pages/UsersPage.tsx), its words in i18n users, beside text.ts, whose
// rules they follow
import type { ApiFailure, Role } from "./api";
import { defaultStatusText, type ErrorText, isOneOf, statusErrorText } from "./text";
import type { Words } from "./words";

export function roleName({ t }: Words, role: Role): string {
  return t(`users.roles.${role}`);
}

// The statuses the users' page names in words of its own (i18n users.errors)
const USERS_STATUSES = [403, 404, 409] as const;

export function usersErrorText(failure: ApiFailure): ErrorText {
  return statusErrorText(failure, (status) => (isOneOf(USERS_STATUSES, status)
    ? ({ t }) => t(`users.errors.${status}`)
    : defaultStatusText(status)));
}
