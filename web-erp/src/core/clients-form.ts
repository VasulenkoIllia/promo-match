// The form of a client (clients/ClientSheet.tsx): its fields as typed, what a save sends of them and what stops it. Pure.
import type { ApiFailure } from "./api";
import { CLIENT_TEXTS, type ClientChange, type ClientEntry, type ClientKind, type ClientText, type Salutation } from "./clients-api";
import { defaultStatusText, type ErrorText, errorTextFor, isOneOf, statusErrorText } from "./text";

// The API's bounds (src/clients/request.ts)
export const MAX_CLIENT_TEXT_CHARS = 200;
export const MAX_CLIENT_SEARCH_CHARS = 100;
export const MAX_CLIENT_SEARCH_WORDS = 5;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export interface ClientDraft extends Record<ClientText, string> {
  kind: ClientKind;
  salutation: Salutation | null;
}

const tidy = (text: string) => text.replaceAll(/\s+/g, " ").trim();

export function isEmail(text: string): boolean {
  return EMAIL.test(tidy(text));
}

// null: a new client, an organisation until the person says otherwise
export function clientDraftOf(client: ClientEntry | null): ClientDraft {
  const texts = Object.fromEntries(CLIENT_TEXTS.map((key) => [key, client?.[key] ?? ""])) as Record<ClientText, string>;
  return { ...texts, kind: client?.kind ?? "organisation", salutation: client?.salutation ?? null };
}

// Only the fields changed: one that another person changed meanwhile and this form left stays theirs. A person's
// organisation is not sent: the form does not show it, and the server drops it with the kind.
export function clientChangeOf(client: ClientEntry | null, draft: ClientDraft): ClientChange {
  const was = clientDraftOf(client);
  const change: ClientChange = {};
  if (!client || draft.kind !== was.kind) change.kind = draft.kind;
  if (draft.salutation !== was.salutation) change.salutation = draft.salutation;
  for (const key of CLIENT_TEXTS) {
    if (key === "companyName" && draft.kind === "person") continue;
    if (tidy(draft[key]) !== tidy(was[key])) change[key] = tidy(draft[key]) || null;
  }
  return change;
}

export type ClientIssue = "companyName" | "lastName" | "email";

// The fields the server would refuse, in the form's order
export function clientIssuesOf(draft: ClientDraft): ClientIssue[] {
  const issues: ClientIssue[] = [];
  if (draft.kind === "organisation" && !tidy(draft.companyName)) issues.push("companyName");
  if (draft.kind === "person" && !tidy(draft.lastName)) issues.push("lastName");
  if (tidy(draft.email) && !isEmail(draft.email)) issues.push("email");
  return issues;
}

function personName({ firstName, lastName }: Pick<ClientEntry, "firstName" | "lastName">): string {
  return [firstName, lastName].filter(Boolean).join(" ");
}

export function clientName(client: ClientEntry): string {
  return client.kind === "organisation" ? client.companyName ?? "" : personName(client);
}

// Whom to talk to in an organisation; null for a person, whose name says it
export function contactName(client: ClientEntry): string | null {
  return client.kind === "organisation" ? personName(client) || null : null;
}

const CLIENT_STATUSES = [400, 403, 404] as const;

function clientErrorText(failure: ApiFailure): ErrorText {
  return statusErrorText(failure, (status) => (isOneOf(CLIENT_STATUSES, status)
    ? ({ t }) => t(`clients.errors.${status}`)
    : defaultStatusText(status)));
}

export const clientErrorOf = (error: unknown): ErrorText => errorTextFor(error, clientErrorText);
