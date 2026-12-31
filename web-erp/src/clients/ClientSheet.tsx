import { type RefObject, type SubmitEvent, useId, useRef, useState } from "react";
import { FormSelect } from "@/components/erp/form-select";
import { Button } from "@/components/ui/button";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { announce } from "@/lib/announce";
import { CLIENT_KINDS, type ClientChange, type ClientEntry, type ClientText, SALUTATIONS } from "@/core/clients-api";
import {
  clientChangeOf, type ClientDraft, clientDraftOf, clientErrorOf, type ClientIssue, clientIssuesOf, clientName, MAX_CLIENT_TEXT_CHARS,
} from "@/core/clients-form";
import type { ErrorText } from "@/core/text";
import { useWords } from "@/core/words";
import { changeClient, createClient } from "@/app/api";
import { ErrorNote } from "@/app/ErrorNote";
import { TextField } from "@/app/TextField";
import { useFinalFocus } from "@/app/use-final-focus";

// The panel's own scroll: a focusable region, so the keys scroll a long form too
const SCROLL = "min-h-0 flex-1 space-y-6 overflow-y-auto px-4 pt-0.5 pb-4 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset";
const ADDRESS: readonly ClientText[] = ["street", "postalCode", "city", "country"];
const CONTACTS = [{ key: "phone", type: "tel" }, { key: "email", type: "email" }, { key: "website", type: "url" }] as const;

interface ClientFormProps {
  // null: a new one
  client: ClientEntry | null;
  // Settles once the page shows the save and the panel is closed
  onSaved: (client: ClientEntry) => Promise<void>;
  // The panel's own, around a save: it stays open meanwhile
  hold: (save: () => Promise<void>) => Promise<void>;
}

function useClientForm({ client, onSaved, hold }: ClientFormProps) {
  const { t } = useWords();
  const [draft, setDraft] = useState<ClientDraft>(() => clientDraftOf(client));
  const [issues, setIssues] = useState<ClientIssue[]>([]);
  const [isPending, setIsPending] = useState(false);
  const [error, setError] = useState<ErrorText | null>(null);
  // Why the button pressed did nothing
  const [note, setNote] = useState<"unchanged" | "unsaved" | null>(null);

  const edit = (next: Partial<ClientDraft>) => {
    setDraft((now) => ({ ...now, ...next }));
    // Another kind asks for other fields
    setIssues((now) => (next.kind ? [] : now.filter((key) => !(key in next))));
    setNote(null);
  };

  const send = (change: ClientChange, said: string) => hold(async () => {
    setIsPending(true);
    setError(null);
    try {
      const saved = await (client ? changeClient(client.id, change) : createClient(change));
      announce(said);
      await onSaved(saved);
    } catch (caught) {
      setError(clientErrorOf(caught));
      setIsPending(false);
    }
  });

  // The issues found, for the focus: the first of them gets it
  const submit = (): ClientIssue[] => {
    if (isPending) return [];
    const found = clientIssuesOf(draft);
    setIssues(found);
    if (found.length) return found;
    const change = clientChangeOf(client, draft);
    if (Object.keys(change).length) void send(change, t("clients.saved"));
    else setNote("unchanged");
    return [];
  };

  // The archive closes the panel, and what was typed and not saved would go with it
  const toggleArchive = (stored: ClientEntry) => {
    if (Object.keys(clientChangeOf(stored, draft)).length) setNote("unsaved");
    else void send({ isArchived: !stored.isArchived }, t(stored.isArchived ? "clients.unarchivedDone" : "clients.archivedDone"));
  };

  return { draft, edit, issues, isPending, error, note, submit, toggleArchive };
}

// A client's fields; a saved one closes the panel, so the form starts anew with each opening
function ClientForm(props: ClientFormProps) {
  const { client } = props;
  const { t } = useWords();
  const id = useId();
  const form = useRef<HTMLFormElement>(null);
  const { draft, edit, issues, isPending, error, note, submit, toggleArchive } = useClientForm(props);
  const isOrganisation = draft.kind === "organisation";

  const onSubmit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const [first] = submit();
    if (first) form.current?.querySelector<HTMLInputElement>(`[name="${first}"]`)?.focus();
  };
  const isIssue = (key: ClientText) => (issues as ClientText[]).includes(key);
  const field = (key: ClientText, type = "text", isRequired = false) => (
    <TextField key={key} id={`${id}-${key}`} name={key} type={type} label={t(`clients.fields.${key}`)} value={draft[key]}
      maxLength={MAX_CLIENT_TEXT_CHARS} autoComplete="off" aria-required={isRequired || undefined}
      error={isIssue(key) ? t(`clients.issues.${key as ClientIssue}`) : null} onChange={(value) => edit({ [key]: value })} />
  );

  return (
    <form ref={form} className="space-y-6" noValidate onSubmit={onSubmit}>
      <FieldGroup>
        <Field>
          <FieldLabel htmlFor={`${id}-kind`}>{t("clients.fields.kind")}</FieldLabel>
          <FormSelect id={`${id}-kind`} items={CLIENT_KINDS.map((kind) => ({ value: kind, label: t(`clients.kinds.${kind}`) }))}
            value={draft.kind} onValueChange={(kind) => edit({ kind })} />
        </Field>
        {isOrganisation ? field("companyName", "text", true) : null}
      </FieldGroup>
      <FieldGroup role="group" aria-labelledby={`${id}-person`}>
        <h3 id={`${id}-person`} className="font-medium">{t(isOrganisation ? "clients.contact" : "clients.person")}</h3>
        <Field>
          <FieldLabel htmlFor={`${id}-salutation`}>{t("clients.fields.salutation")}</FieldLabel>
          <FormSelect id={`${id}-salutation`} value={draft.salutation} onValueChange={(salutation) => edit({ salutation })}
            items={[{ value: null, label: t("clients.salutations.none") },
              ...SALUTATIONS.map((each) => ({ value: each, label: t(`clients.salutations.${each}`) }))]} />
        </Field>
        {field("firstName")}
        {field("lastName", "text", !isOrganisation)}
      </FieldGroup>
      <FieldGroup role="group" aria-labelledby={`${id}-address`}>
        <h3 id={`${id}-address`} className="font-medium">{t("clients.address")}</h3>
        {ADDRESS.map((key) => field(key))}
      </FieldGroup>
      <FieldGroup role="group" aria-labelledby={`${id}-contacts`}>
        <h3 id={`${id}-contacts`} className="font-medium">{t("clients.contacts")}</h3>
        {CONTACTS.map(({ key, type }) => field(key, type))}
      </FieldGroup>
      {error ? <ErrorNote error={error} /> : null}
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={isPending} focusableWhenDisabled>{t(isPending ? "clients.saving" : client ? "clients.save" : "clients.create")}</Button>
        {client ? (
          <Button type="button" variant="outline" disabled={isPending} focusableWhenDisabled onClick={() => toggleArchive(client)}>
            {t(client.isArchived ? "clients.unarchive" : "clients.archive")}
          </Button>
        ) : null}
        <span role="status" className="text-sm text-muted-foreground">{note ? t(`clients.notes.${note}`) : ""}</span>
      </div>
    </form>
  );
}

// What the panel shows: a client of the list, or a new one
export type OpenClient = { kind: "new" } | { kind: "edit"; client: ClientEntry };

interface ClientSheetProps {
  open: OpenClient | null;
  onClose: () => void;
  // Shows the client saved, then closes the panel
  onSaved: (client: ClientEntry) => Promise<void>;
  // Where the focus goes on close when the client's row has left the list; null: to the panel that opens in its place
  fallbackFocus: RefObject<HTMLElement | null> | null;
}

// The panel of a client. A click beside it does not close it: the fields typed would be lost without a word.
export function ClientSheet({ open, onClose, onSaved, fallbackFocus }: ClientSheetProps) {
  const { t } = useWords();
  // Stays drawn while the panel slides away; each opening is a form of its own
  const [shown, setShown] = useState({ open, opening: 0 });
  if (open !== null && open !== shown.open) setShown({ open, opening: shown.opening + 1 });
  const client = shown.open?.kind === "edit" ? shown.open.client : null;
  const title = client ? clientName(client) : t("clients.newTitle");
  const finalFocus = useFinalFocus(open !== null, fallbackFocus ?? undefined);
  // Not closed while a save goes on: its failure would have nowhere to stand, and its success would close the panel
  // opened next
  const isSaving = useRef(false);
  const hold = async (save: () => Promise<void>) => {
    isSaving.current = true;
    try {
      await save();
    } finally {
      isSaving.current = false;
    }
  };
  return (
    <Sheet open={open !== null} disablePointerDismissal onOpenChange={(isNowOpen) => { if (!isNowOpen && !isSaving.current) onClose(); }}>
      <SheetContent className="data-[side=right]:w-full data-[side=right]:sm:max-w-xl" finalFocus={fallbackFocus ? finalFocus : false}>
        <SheetHeader className="pr-12">
          <SheetTitle>{title}</SheetTitle>
          <SheetDescription>{client ? t("clients.numberIs", { number: client.number }) : t("clients.numberHint")}</SheetDescription>
        </SheetHeader>
        <div role="region" aria-label={title} tabIndex={0} className={SCROLL}>
          {shown.open ? <ClientForm key={shown.opening} client={client} onSaved={onSaved} hold={hold} /> : null}
        </div>
      </SheetContent>
    </Sheet>
  );
}
