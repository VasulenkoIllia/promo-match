import { type RefObject, type SubmitEvent, useCallback, useEffect, useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { announce } from "@/lib/announce";
import { ACTION_ICONS } from "@/lib/icons";
import { wordsOf } from "@/core/catalog-query";
import type { ClientEntry, ClientsQuery } from "@/core/clients-api";
import { clientErrorOf, clientName, contactName, MAX_CLIENT_SEARCH_CHARS, MAX_CLIENT_SEARCH_WORDS } from "@/core/clients-form";
import { orderErrorOf } from "@/core/orders-text";
import type { ErrorText } from "@/core/text";
import { useWords } from "@/core/words";
import { fetchClientsPage } from "@/app/api";
import { ErrorNote } from "@/app/ErrorNote";
import { TextField } from "@/app/TextField";
import { useFinalFocus } from "@/app/use-final-focus";
import { useLoad } from "@/app/use-load";
import { ClientSheet } from "@/clients/ClientSheet";

// The panel's own scroll: a focusable region, so the keys scroll a long list too
export const SCROLL = "min-h-0 flex-1 space-y-5 overflow-y-auto px-4 pt-0.5 pb-4 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset";
// More are told apart by one more word, not by reading on
const SHOWN_CLIENTS = 12;

interface FoundProps {
  query: ClientsQuery;
  chosenId: number | null;
  isBusy: boolean;
  onPick: (client: ClientEntry) => void;
}

// The newest clients until something is looked for
function Found({ query, chosenId, isBusy, onPick }: FoundProps) {
  const { t, format } = useWords();
  const load = useCallback((signal: AbortSignal) => fetchClientsPage(query, signal), [query]);
  const { state, reload } = useLoad(load);
  const { items, total } = state.kind === "ok" ? state.value : { items: [], total: 0 };
  const shown = items.slice(0, SHOWN_CLIENTS);
  const none = query.text ? "orders.client.none" : "orders.client.empty";
  const summary = t(!total ? none : total > shown.length ? "orders.client.first" : "orders.client.found",
    { shown: format.number(shown.length), total: format.number(total) });
  // The focus stays in the field, and a line drawn together with its text is not read out
  const said = state.kind === "ok" ? summary : null;
  useEffect(() => (said === null ? undefined : announce(said)), [said]);
  if (state.kind === "loading") return <p role="status" className="text-sm text-muted-foreground">{t("orders.client.finding")}</p>;
  if (state.kind === "error") {
    return (
      <ErrorNote error={clientErrorOf(state.error)}>
        <Button type="button" variant="outline" size="sm" className="relative touch-target" onClick={reload}>{t("common.retry")}</Button>
      </ErrorNote>
    );
  }
  return (
    <div className="space-y-1">
      <p className="text-sm text-muted-foreground">{summary}</p>
      {shown.length ? (
        <ul className="divide-y" aria-label={t("orders.client.list")}>
          {shown.map((client) => {
            const name = clientName(client);
            const isChosen = client.id === chosenId;
            return (
              <li key={client.id} className="flex flex-wrap items-start justify-between gap-3 py-3">
                <div className="min-w-40 flex-1 space-y-1 text-sm">
                  <p className="font-medium break-words">{name}</p>
                  <p className="break-words text-muted-foreground">
                    {[client.number, t(`clients.kinds.${client.kind}`), contactName(client), client.city].filter(Boolean).join(" · ")}
                  </p>
                </div>
                <Button type="button" size="sm" variant={isChosen ? "ghost" : "default"} className="relative touch-target" disabled={isChosen || isBusy}
                  focusableWhenDisabled aria-label={isChosen ? undefined : t("orders.client.pickOf", { name, number: client.number })} onClick={() => onPick(client)}>
                  {t(isChosen ? "orders.client.chosen" : "orders.client.pick")}
                </Button>
              </li>
            );
          })}
        </ul>
      ) : null}
    </div>
  );
}

interface PickerFormProps extends Omit<FoundProps, "query"> {
  error: ErrorText | null;
  onNew: () => void;
}

function PickerForm({ error, onNew, ...found }: PickerFormProps) {
  const { t } = useWords();
  const id = useId();
  const [text, setText] = useState("");
  // Each search is a list of its own: nobody picks from the one before it
  const [asked, setAsked] = useState<{ id: number; query: ClientsQuery }>({ id: 0, query: {} });
  const isTooLong = wordsOf(text).length > MAX_CLIENT_SEARCH_WORDS;
  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!isTooLong) setAsked({ id: asked.id + 1, query: { text: text.trim() || undefined } });
  };
  return (
    <>
      <form className="space-y-3" role="search" noValidate onSubmit={submit}>
        <TextField id={`${id}-text`} type="search" label={t("orders.client.search")} value={text} maxLength={MAX_CLIENT_SEARCH_CHARS} autoComplete="off"
          onChange={setText} error={isTooLong ? t("clients.searchInvalid", { max: MAX_CLIENT_SEARCH_WORDS }) : null} />
        <div className="flex flex-wrap gap-2">
          <Button type="submit" size="sm">{t("orders.client.find")}</Button>
          <Button type="button" size="sm" variant="outline" disabled={found.isBusy} focusableWhenDisabled onClick={onNew}>
            <ACTION_ICONS.create aria-hidden />{t("orders.client.new")}
          </Button>
        </div>
      </form>
      {error ? <ErrorNote error={error} /> : null}
      <Found key={asked.id} query={asked.query} {...found} />
    </>
  );
}

interface ClientPickerProps {
  isOpen: boolean;
  // The client the order has; null: it is not made yet
  chosenId: number | null;
  onClose: () => void;
  // Makes or changes the order and closes the panel; its error stays in it
  onPick: (client: ClientEntry) => Promise<void>;
  // Where the focus goes on close when what opened the panel is gone
  fallbackFocus?: RefObject<HTMLElement | null>;
}

// Whom an order is for: one of the clients, or a new one made on the way (owner's wish 2026-12-31). What is looked for is
// personal data, so it stays out of the address.
export function ClientPicker({ isOpen, chosenId, onClose, onPick, fallbackFocus }: ClientPickerProps) {
  const { t } = useWords();
  const [isMaking, setIsMaking] = useState(false);
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState<ErrorText | null>(null);
  // Each opening starts anew, and the form stays drawn while the panel slides away
  const [opening, setOpening] = useState({ isOpen, count: 0 });
  if (opening.isOpen !== isOpen) {
    setOpening({ isOpen, count: opening.count + (isOpen ? 1 : 0) });
    if (isOpen) setError(null);
  }
  const finalFocus = useFinalFocus(isOpen, fallbackFocus);
  const title = t("orders.client.pickTitle");
  const pick = async (client: ClientEntry) => {
    if (isBusy) return;
    setIsBusy(true);
    setError(null);
    try {
      await onPick(client);
    } catch (caught) {
      setError(orderErrorOf(caught));
    } finally {
      setIsBusy(false);
    }
  };
  return (
    <>
      <Sheet open={isOpen && !isMaking} onOpenChange={(isNowOpen) => { if (!isNowOpen && !isBusy) onClose(); }}>
        <SheetContent className="data-[side=right]:w-full data-[side=right]:sm:max-w-xl"
          // The form of a new client takes its place, and the focus with it
          finalFocus={() => (isMaking ? false : finalFocus())}>
          <SheetHeader className="pr-12">
            <SheetTitle>{title}</SheetTitle>
            <SheetDescription>{t("orders.client.pickHint")}</SheetDescription>
          </SheetHeader>
          <div role="region" aria-label={title} tabIndex={0} className={SCROLL}>
            <PickerForm key={opening.count} chosenId={chosenId} isBusy={isBusy} error={error} onNew={() => setIsMaking(true)}
              onPick={(client) => void pick(client)} />
          </div>
        </SheetContent>
      </Sheet>
      {/* Saved, the client is there whatever happens next: a failed order says so in the picker, where the client is the
          first of the list, and nobody makes them twice */}
      <ClientSheet open={isMaking ? NEW_CLIENT : null} onClose={() => setIsMaking(false)} fallbackFocus={null}
        onSaved={async (client) => {
          setIsMaking(false);
          await pick(client);
        }} />
    </>
  );
}

// One object for every render: the panel starts its form anew for another
const NEW_CLIENT = { kind: "new" } as const;
