import { type SubmitEvent, useCallback, useId, useMemo, useRef, useState } from "react";
import { DataTable } from "@/components/erp/data-table";
import { PageHeader } from "@/components/erp/page-header";
import { PageState } from "@/components/erp/page-state";
import { StatusBadge } from "@/components/erp/status-badge";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { Switch } from "@/components/ui/switch";
import type { DataTableColumn } from "@/lib/data-table-core";
import { ACTION_ICONS } from "@/lib/icons";
import { wordsOf } from "@/core/catalog-query";
import type { ClientEntry, ClientsQuery } from "@/core/clients-api";
import { clientErrorOf, clientName, contactName, MAX_CLIENT_SEARCH_CHARS, MAX_CLIENT_SEARCH_WORDS } from "@/core/clients-form";
import { useWords } from "@/core/words";
import { fetchClientsPage } from "@/app/api";
import { ErrorNote } from "@/app/ErrorNote";
import { usePageHeading } from "@/app/page-heading";
import { TextField } from "@/app/TextField";
import { useLoad } from "@/app/use-load";
import { ClientSheet, type OpenClient } from "@/clients/ClientSheet";

function useColumns(onOpen: (client: ClientEntry) => void): DataTableColumn<ClientEntry>[] {
  const { t } = useWords();
  return useMemo(() => [
    {
      id: "name", header: t("clients.columns.name"), card: "title", minWidth: 14, grow: 2,
      cell: (client) => (
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 py-1">
          <Button variant="link" className="relative h-auto touch-target min-w-0 p-0 text-left break-words whitespace-normal" onClick={() => onOpen(client)}>
            {clientName(client)}
          </Button>
          {client.isArchived ? <StatusBadge status={{ id: "archived", label: t("clients.archivedBadge"), tone: "neutral" }} /> : null}
        </div>
      ),
    },
    { id: "number", header: t("clients.columns.number"), cell: (client) => client.number },
    { id: "contact", header: t("clients.columns.contact"), minWidth: 10, overflow: "wrap", cell: (client) => contactName(client) ?? "" },
    { id: "city", header: t("clients.columns.city"), overflow: "wrap", cell: (client) => client.city ?? "" },
    {
      id: "contacts", header: t("clients.columns.contacts"), minWidth: 14, overflow: "wrap",
      cell: ({ phone, email }) => <>{phone ? <div className="whitespace-normal">{phone}</div> : null}{email ? <div className="break-all whitespace-normal">{email}</div> : null}</>,
    },
  ], [t, onOpen]);
}

function ClientsFilter({ query, onApply }: { query: ClientsQuery; onApply: (next: ClientsQuery) => void }) {
  const { t } = useWords();
  const id = useId();
  const [text, setText] = useState(query.text ?? "");
  const isTooLong = wordsOf(text).length > MAX_CLIENT_SEARCH_WORDS;
  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!isTooLong) onApply({ ...query, text: text.trim() || undefined, page: 1 });
  };
  return (
    <form className="flex flex-wrap items-end gap-3" role="search" noValidate onSubmit={submit}>
      <TextField id={`${id}-text`} type="search" className="max-w-md min-w-56 flex-1" label={t("clients.search")} value={text}
        maxLength={MAX_CLIENT_SEARCH_CHARS} autoComplete="off" onChange={setText}
        error={isTooLong ? t("clients.searchInvalid", { max: MAX_CLIENT_SEARCH_WORDS }) : null} />
      <Button type="submit" variant="outline">{t("clients.find")}</Button>
      <Field orientation="horizontal" className="w-auto pb-2">
        <Switch id={`${id}-archive`} checked={query.isArchivedShown ?? false}
          onCheckedChange={(isArchivedShown) => onApply({ ...query, isArchivedShown, page: 1 })} />
        <FieldLabel htmlFor={`${id}-archive`}>{t("clients.archived")}</FieldLabel>
      </Field>
    </form>
  );
}

// One page of clients, read again whenever the query changes; the page shown stays until the next comes
function useClientsPage(query: ClientsQuery) {
  const load = useCallback((signal: AbortSignal) => fetchClientsPage(query, signal).then((page) => ({ query, page })), [query]);
  const loaded = useLoad(load);
  return { ...loaded, isRefreshing: loaded.state.kind === "ok" && loaded.state.value.query !== query };
}

const NO_FILTERS: ClientsQuery = { page: 1 };

// The clients the orders are for (stage 10), for every role, the newest first. What is
// looked for is a person's name, phone or email: it stays out of the page's address and the browser's history.
export function ClientsPage() {
  const { t } = useWords();
  const [query, setQuery] = useState<ClientsQuery>(NO_FILTERS);
  const [open, setOpen] = useState<OpenClient | null>(null);
  // A reset empties the search field too: the filter starts anew
  const [resets, setResets] = useState(0);
  const { state, reload, refresh, isRefreshing } = useClientsPage(query);
  const heading = usePageHeading(state.kind !== "loading");
  const list = useRef<HTMLElement>(null);
  const columns = useColumns(useCallback((client: ClientEntry) => setOpen({ kind: "edit", client }), []));
  const page = state.kind === "ok" ? state.value.page : null;
  return (
    <div className="space-y-6">
      <PageHeader title={t("clients.title")} headingRef={heading} actions={[{
        id: "create",
        node: <Button onClick={() => setOpen({ kind: "new" })}><ACTION_ICONS.create aria-hidden />{t("clients.newTitle")}</Button>,
      }]} />
      <section ref={list} tabIndex={-1} aria-label={t("clients.listLabel")} className="min-w-0 space-y-4 outline-none">
        <ClientsFilter key={resets} query={query} onApply={setQuery} />
        {state.kind === "error" ? (
          <ErrorNote error={clientErrorOf(state.error)}>
            <Button variant="outline" size="sm" className="relative touch-target" onClick={reload}>{t("common.retry")}</Button>
          </ErrorNote>
        ) : (
          <DataTable
            label={t("clients.listLabel")}
            columns={columns}
            rows={page?.items}
            isPending={state.kind === "loading"}
            isRefreshing={isRefreshing}
            getRowId={(client) => String(client.id)}
            countLabel={(count, formatted) => t("clients.count", { count, formatted })}
            pagination={page ? {
              page: page.page, perPage: page.pageSize, total: page.total, onPageChange: (next) => setQuery({ ...query, page: next }),
            } : undefined}
            isFiltered={state.kind === "ok" && Boolean(state.value.query.text)}
            onResetFilters={() => {
              // The button goes with the empty answer
              list.current?.focus();
              setQuery(NO_FILTERS);
              setResets((count) => count + 1);
            }}
            empty={<PageState kind="empty" compact title={t("clients.empty")} description={t("clients.emptyHint")} />}
          />
        )}
      </section>
      <ClientSheet open={open} onClose={() => setOpen(null)} fallbackFocus={list} onSaved={async () => {
        await refresh();
        setOpen(null);
      }} />
    </div>
  );
}
