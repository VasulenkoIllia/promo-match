// The words of the errors of the approval's and the confirmations' calls, and what their forms check and start with. Pure.
import type { ApiFailure } from "./api";
import { MAX_DELIVERY_ADDRESS_LINES, type OfferChoices } from "./confirmations-api";
import { failureReason } from "./offers-text";
import { defaultStatusText, type ErrorText, errorTextFor, isOneOf, statusErrorText } from "./text";
import type { Message } from "./words";

const STATUSES = [400, 403, 404, 409, 429] as const;
const CONFLICTS = ["not-approved", "confirmed", "missing", "changed"] as const;

export const addressTooLong: Message = ({ t }) => t("confirmations.invalid.deliveryAddress", { max: MAX_DELIVERY_ADDRESS_LINES });

// The lines as the server counts them, which drops the empty ones but for one between two parts
export const isAddressTooLong = (address: string): boolean =>
  address.split("\n").map((line) => line.trim()).join("\n").replaceAll(/\n{3,}/g, "\n\n").trim().split("\n").length > MAX_DELIVERY_ADDRESS_LINES;

export function confirmationErrorOf(error: unknown): ErrorText {
  return errorTextFor(error, (failure: ApiFailure) => {
    const { status, reason } = failureReason(failure);
    if (status === 409 && isOneOf(CONFLICTS, reason)) return { message: ({ t }) => t(`confirmations.conflicts.${reason}`), detail: null };
    if (status === 400 && reason === "deliveryAddress") return { message: addressTooLong, detail: null };
    return statusErrorText(failure, (code) => (isOneOf(STATUSES, code) ? ({ t }) => t(`confirmations.errors.${code}`) : defaultStatusText(code)));
  });
}

// What the dialog starts with of each product: the only quantity offered, or the one approved before; null: to be chosen
export function startingQuantities(products: OfferChoices["products"], approved: number[] | null): (number | null)[] {
  return products.map(({ prices }, index) => {
    const quantities = prices.map(({ quantity }) => quantity);
    const [only] = quantities;
    if (quantities.length === 1 && only !== undefined) return only;
    return quantities.find((quantity) => quantity === approved?.[index]) ?? null;
  });
}
