// «Мій акаунт» (src/profile/routes.ts, docs/integrations.md, «Документи»): what the documents show of the signed-in user
import { type ApiFailure, call, JSON_HEADERS } from "./api";
import { defaultStatusText, type ErrorText, errorTextFor, isOneOf, statusErrorText } from "./text";

const PROFILE_TIMEOUT_MS = 15_000;
// The API's bound (src/profile/routes.ts)
export const MAX_PROFILE_NAME_CHARS = 100;
const PROFILE_STATUSES = [400, 403, 413] as const;

export interface Profile {
  name: string | null;
  // A new photo has a new address; null: none
  photoUrl: string | null;
}

export function fetchProfile(signal: AbortSignal): Promise<Profile> {
  return call<Profile>("/api/profile", {}, PROFILE_TIMEOUT_MS, [], signal);
}

export function saveProfileName(name: string): Promise<Profile> {
  return call<Profile>("/api/profile", { method: "PUT", headers: JSON_HEADERS, body: JSON.stringify({ name }) }, PROFILE_TIMEOUT_MS, []);
}

// image: a data URL of a JPEG
export function saveProfilePhoto(image: string): Promise<Profile> {
  return call<Profile>("/api/profile/photo", { method: "PUT", headers: JSON_HEADERS, body: JSON.stringify({ image }) }, PROFILE_TIMEOUT_MS, []);
}

export function removeProfilePhoto(): Promise<Profile> {
  return call<Profile>("/api/profile/photo", { method: "DELETE" }, PROFILE_TIMEOUT_MS, []);
}

function profileErrorText(failure: ApiFailure): ErrorText {
  return statusErrorText(failure, (status) => (isOneOf(PROFILE_STATUSES, status)
    ? ({ t }) => t(`account.errors.${status}`)
    : defaultStatusText(status)));
}

export const profileErrorOf = (error: unknown): ErrorText => errorTextFor(error, profileErrorText);
