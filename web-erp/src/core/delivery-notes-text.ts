// The words of the errors of the delivery notes' calls. Pure.
import type { ApiFailure } from "./api";
import { addressTooLong } from "./confirmations-text";
import { failureReason } from "./offers-text";
import { defaultStatusText, type ErrorText, errorTextFor, isOneOf, statusErrorText } from "./text";

const STATUSES = [400, 403, 404, 409, 429] as const;
const CONFLICTS = ["not-approved", "not-confirmed", "missing", "changed"] as const;

export function deliveryNoteErrorOf(error: unknown): ErrorText {
  return errorTextFor(error, (failure: ApiFailure) => {
    const { status, reason } = failureReason(failure);
    if (status === 409 && isOneOf(CONFLICTS, reason)) return { message: ({ t }) => t(`deliveryNotes.conflicts.${reason}`), detail: null };
    if (status === 400 && reason === "deliveryAddress") return { message: addressTooLong, detail: null };
    return statusErrorText(failure, (code) => (isOneOf(STATUSES, code) ? ({ t }) => t(`deliveryNotes.errors.${code}`) : defaultStatusText(code)));
  });
}
