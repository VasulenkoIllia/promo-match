import { type SubmitEvent, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { DataTable } from "@/components/erp/data-table";
import { FormSelect } from "@/components/erp/form-select";
import { PageHeader } from "@/components/erp/page-header";
import { PageState } from "@/components/erp/page-state";
import { StatusBadge } from "@/components/erp/status-badge";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import type { DataTableColumn } from "@/lib/data-table-core";
import { ACTION_ICONS } from "@/lib/icons";
import { wordsOf } from "@/core/catalog-query";
import { clientName } from "@/core/clients-form";
import { invoiceBadge } from "@/core/invoices-text";
import { ORDER_STATUSES, type OrdersQuery, type OrderStatus, type OrderSummary } from "@/core/orders-api";
import { MAX_ORDER_SEARCH_CHARS, MAX_ORDER_SEARCH_WORDS, ordersParamsOf, ordersQueryOf } from "@/core/orders-form";
import { moneyText, orderErrorOf, STATUS_TONES } from "@/core/orders-text";
import { useWords } from "@/core/words";
import { createOrder, fetchOrdersPage } from "@/app/api";
import { ErrorNote } from "@/app/ErrorNote";
import { usePageHeading } from "@/app/page-heading";
import { orderPath } from "@/app/Shell";
import { TextField } from "@/app/TextField";
import { useLoad } from "@/app/use-load";
import { ClientPicker } from "@/orders/ClientPicker";

function useColumns(): DataTableColumn<OrderSummary>[] {
  const words = useWords();
  return useMemo(() => {
    const { t, format } = words;
    return [
      {
        id: "number", header: t("orders.columns.number"), card: "title", minWidth: 6,
        cell: ({ id }) => (
          <Link to={orderPath(id)} aria-label={t("orders.numberIs", { number: id })}
            className="relative touch-target text-primary underline-offset-4 hover:underline">{id}</Link>
        ),
      },
      {
        id: "client", header: t("orders.columns.client"), minWidth: 12, grow: 2, overflow: "wrap",
        cell: ({ client }) => <span className="break-words whitespace-normal">{clientName(client)}</span>,
      },
      {
        id: "products", header: t("orders.columns.products"), minWidth: 14, grow: 3, overflow: "wrap",
        cell: ({ products, productsTotal }) => (
          <span className="break-words whitespace-normal">
            {products.join(", ")}
            {productsTotal > products.length ? ` ${t("orders.moreProducts", { formatted: format.number(productsTotal - products.length) })}` : null}
          </span>
        ),
      },
      {
        id: "sum", header: t("orders.columns.sum"), align: "end", minWidth: 9,
        cell: ({ sum, noSum, approvedSum }) => {
          if (sum) return moneyText(words, sum.gross);
          if (!approvedSum) return <span className="text-muted-foreground">{t(`orders.sum.noneShort.${noSum}`)}</span>;
          return (
            <span>
              {moneyText(words, approvedSum.gross)}
              <span className="block text-muted-foreground">{t("orders.sum.approved")}</span>
            </span>
          );
        },
      },
      {
        id: "status", header: t("orders.columns.status"), minWidth: 8,
        cell: ({ status }) => <StatusBadge status={{ id: status, label: t(`orders.statuses.${status}`), tone: STATUS_TONES[status] }} />,
      },
      {
        id: "documents", header: t("orders.columns.documents"), minWidth: 12, overflow: "wrap",
        cell: ({ approvedOffer, confirmation, deliveryNote, invoices }) => (
          <span className="break-words whitespace-pre-line">
            {[approvedOffer === null ? "" : t("orders.approvedOffer", { number: approvedOffer }),
              confirmation === null ? "" : t("orders.confirmation", { number: confirmation }),
              deliveryNote === null ? "" : t("orders.deliveryNote", { number: deliveryNote }),
              ...invoices.map(({ number, kind, state, isOverdue }) => t(`orders.invoices.${kind}`, { number, state: invoiceBadge(words, { state, isOverdue }).label }))].filter(Boolean).join("\n")}
          </span>
        ),
      },
      { id: "created", header: t("orders.columns.created"), minWidth: 8, overflow: "wrap", cell: (order) => format.date(order.createdAt, "date") },
    ];
  }, [words]);
}

interface OrdersFilterProps {
  query: OrdersQuery;
  onText: (text: string | undefined) => void;
  onStatus: (status: OrderStatus | undefined) => void;
}

function OrdersFilter({ query, onText, onStatus }: OrdersFilterProps) {
  const { t } = useWords();
  const id = useId();
  const [text, setText] = useState(query.text ?? "");
  const isTooLong = wordsOf(text).length > MAX_ORDER_SEARCH_WORDS;
  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!isTooLong) onText(text.trim() || undefined);
  };
  return (
    <form className="flex flex-wrap items-end gap-3" role="search" noValidate onSubmit={submit}>
      <TextField id={`${id}-text`} type="search" className="max-w-md min-w-56 flex-1" label={t("orders.search")} value={text}
        maxLength={MAX_ORDER_SEARCH_CHARS} autoComplete="off" onChange={setText}
        error={isTooLong ? t("orders.searchInvalid", { max: MAX_ORDER_SEARCH_WORDS }) : null} />
      <Button type="submit" variant="outline">{t("orders.find")}</Button>
      <Field className="w-44">
        <FieldLabel htmlFor={`${id}-status`}>{t("orders.status")}</FieldLabel>
        <FormSelect<OrderStatus | null> id={`${id}-status`} value={query.status ?? null} onValueChange={(status) => onStatus(status ?? undefined)}
          items={[{ value: null, label: t("orders.anyStatus") }, ...ORDER_STATUSES.map((each) => ({ value: each, label: t(`orders.statuses.${each}`) }))]} />
      </Field>
    </form>
  );
}

// The state and the page are the address's, the text is this page's own (core/orders-form.ts, ordersQueryOf)
function useOrdersQuery() {
  const [params, setParams] = useSearchParams();
  const [text, setText] = useState<string | undefined>();
  const { status, page } = ordersQueryOf(params);
  const query = useMemo<OrdersQuery>(() => ({ text, status, page }), [text, status, page]);
  const show = (next: Pick<OrdersQuery, "status" | "page">, isReplaced: boolean) => setParams(ordersParamsOf(next), { replace: isReplaced });
  return {
    query,
    onText: (next: string | undefined) => {
      setText(next);
      show({ status }, true);
    },
    onStatus: (next: OrderStatus | undefined) => show({ status: next }, true),
    // isReplaced: the page has emptied since, and «Назад» must not come back to it
    onPage: (next: number, isReplaced: boolean) => show({ status, page: next }, isReplaced),
    reset: () => {
      setText(undefined);
      show({}, true);
    },
  };
}

// One page of orders, read again whenever the query changes; the page shown stays until the next comes
function useOrdersPage(query: OrdersQuery) {
  const load = useCallback((signal: AbortSignal) => fetchOrdersPage(query, signal).then((page) => ({ query, page })), [query]);
  const loaded = useLoad(load);
  return { ...loaded, isRefreshing: loaded.state.kind === "ok" && loaded.state.value.query !== query };
}

// The orders of the clients (stage 10, step 2), for every role, the newest first
export function OrdersPage() {
  const { t } = useWords();
  const navigate = useNavigate();
  const { query, onText, onStatus, onPage, reset } = useOrdersQuery();
  // A reset empties the search field too: the filter starts anew
  const [resets, setResets] = useState(0);
  const [isMaking, setIsMaking] = useState(false);
  const { state, reload, isRefreshing } = useOrdersPage(query);
  const heading = usePageHeading(state.kind !== "loading");
  const list = useRef<HTMLElement>(null);
  const isGone = useRef(false);
  useEffect(() => {
    isGone.current = false;
    return () => {
      isGone.current = true;
    };
  }, []);
  const columns = useColumns();
  const page = state.kind === "ok" ? state.value.page : null;
  return (
    <div className="space-y-6">
      <PageHeader title={t("orders.title")} headingRef={heading} actions={[{
        id: "create", node: <Button onClick={() => setIsMaking(true)}><ACTION_ICONS.create aria-hidden />{t("orders.newTitle")}</Button>,
      }]} />
      <section ref={list} tabIndex={-1} aria-label={t("orders.listLabel")} className="min-w-0 space-y-4 outline-none">
        <OrdersFilter key={resets} query={query} onText={onText} onStatus={onStatus} />
        {state.kind === "error" ? (
          <ErrorNote error={orderErrorOf(state.error)}>
            <Button variant="outline" size="sm" className="relative touch-target" onClick={reload}>{t("common.retry")}</Button>
          </ErrorNote>
        ) : (
          <DataTable
            label={t("orders.listLabel")}
            // On a phone the rows are cards, and the kit keeps the sum at the right edge there too, apart from the other fields
            className="[&_dl>div]:text-start"
            columns={columns}
            rows={page?.items}
            isPending={state.kind === "loading"}
            isRefreshing={isRefreshing}
            getRowId={(order) => String(order.id)}
            countLabel={(count, formatted) => t("orders.count", { count, formatted })}
            pagination={page ? { page: page.page, perPage: page.pageSize, total: page.total, onPageChange: (next) => onPage(next, !page.items.length) } : undefined}
            isFiltered={state.kind === "ok" && Boolean(state.value.query.text ?? state.value.query.status)}
            onResetFilters={() => {
              // The button goes with the empty answer
              list.current?.focus();
              reset();
              setResets((count) => count + 1);
            }}
            empty={<PageState kind="empty" compact title={t("orders.empty")} description={t("orders.emptyHint")} />}
          />
        )}
      </section>
      <ClientPicker isOpen={isMaking} chosenId={null} onClose={() => setIsMaking(false)} fallbackFocus={list}
        onPick={async (client) => {
          const order = await createOrder(client.id);
          // Gone to another page before the answer: the order waits in the list, and nothing takes the person back
          if (!isGone.current) void navigate(orderPath(order.id));
        }} />
    </div>
  );
}
