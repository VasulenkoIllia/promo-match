import { useCallback, useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { DataTable } from "@/components/erp/data-table";
import { FormSelect } from "@/components/erp/form-select";
import { PageHeader } from "@/components/erp/page-header";
import { PageState } from "@/components/erp/page-state";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldLabel } from "@/components/ui/field";
import type { DataTableColumn } from "@/lib/data-table-core";
import { useFormat } from "@/lib/format";
import { ACTION_ICONS } from "@/lib/icons";
import type { CostAction, CostEntry } from "@/core/costs-api";
import { actionName, costMonths, costsErrorText, providerName } from "@/core/costs-text";
import { errorTextFor } from "@/core/text";
import { useWords } from "@/core/words";
import { CostsAccount, MonthStatusBadge } from "@/costs/CostsAccount";
import { fetchAiCosts } from "@/app/api";
import { ErrorNote } from "@/app/ErrorNote";
import { usePageHeading } from "@/app/page-heading";
import { useLoad } from "@/app/use-load";

const ENTRIES_PER_PAGE = 50;
const USD = "USD";

function useActionColumns(): DataTableColumn<CostAction>[] {
  const words = useWords();
  const format = useFormat();
  return useMemo(() => {
    const { t } = words;
    return [
      { id: "action", header: t("costs.columns.action"), cell: (row) => actionName(words, row.action), minWidth: 14, grow: 2 },
      { id: "provider", header: t("costs.columns.provider"), cell: (row) => providerName(row.provider) },
      { id: "count", header: t("costs.columns.count"), cell: (row) => format.number(row.count), align: "end" },
      { id: "usd", header: t("costs.columns.usd"), cell: (row) => format.price(row.usd, USD), align: "end" },
    ];
  }, [words, format]);
}

function useEntryColumns(): DataTableColumn<CostEntry>[] {
  const words = useWords();
  const format = useFormat();
  return useMemo(() => {
    const { t } = words;
    return [
      { id: "at", header: t("costs.columns.at"), cell: (row) => format.date(row.at, "dateTime"), card: "subtitle" },
      { id: "action", header: t("costs.columns.action"), cell: (row) => actionName(words, row.action), minWidth: 14, grow: 2, card: "title" },
      { id: "provider", header: t("costs.columns.provider"), cell: (row) => providerName(row.provider) },
      { id: "usd", header: t("costs.columns.usd"), cell: (row) => format.price(row.usd, USD), align: "end" },
    ];
  }, [words, format]);
}

// The admin's alone (decision of the owner 2026-12-01). What the client pays for the AI calls of a month of Kyiv: the
// amounts come from the server with the markup already in them, and nothing they are made of comes at all
export function CostsPage() {
  const { t } = useTranslation();
  const format = useFormat();
  const monthId = useId();
  const byActionId = useId();
  const latestId = useId();
  const months = useMemo(
    () => costMonths(new Date()).map((month) => ({ value: month.value, label: format.date(month.middle, "monthYear") })),
    [format],
  );
  const [monthValue, setMonthValue] = useState(months[0]?.value ?? "");
  const [page, setPage] = useState(1);
  const load = useCallback((signal: AbortSignal) => fetchAiCosts(monthValue, signal), [monthValue]);
  const { state, reload } = useLoad(load);
  const actionColumns = useActionColumns();
  const entryColumns = useEntryColumns();
  const heading = usePageHeading(state.kind !== "loading");
  // The answer of the month picked before stays until the new one comes, and reads as loading meanwhile
  const costs = state.kind === "ok" && state.value.month === monthValue ? state.value : undefined;
  // The account is of all time: any month's answer has it, so it stays while another month loads
  const latest = state.kind === "ok" ? state.value : undefined;
  const isPending = state.kind !== "error" && !costs;
  const monthLabel = months.find((month) => month.value === monthValue)?.label ?? monthValue;
  const entries = costs?.entries;
  const pageEntries = useMemo(
    () => entries?.slice((page - 1) * ENTRIES_PER_PAGE, page * ENTRIES_PER_PAGE),
    [entries, page],
  );

  const pickMonth = (value: string) => {
    setMonthValue(value);
    setPage(1);
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("costs.title")}
        headingRef={heading}
        description={t("costs.description")}
        actions={[{
          id: "refresh",
          node: (
            <Button variant="outline" disabled={isPending} focusableWhenDisabled onClick={reload}>
              <ACTION_ICONS.refresh aria-hidden />
              {t("common.refresh")}
            </Button>
          ),
        }]}
      />
      {state.kind === "error" ? null : <CostsAccount account={latest?.account} payments={latest?.payments} />}
      <Field className="max-w-xs">
        <FieldLabel htmlFor={monthId}>{t("costs.month")}</FieldLabel>
        <FormSelect<string> id={monthId} items={months} value={monthValue} onValueChange={pickMonth} />
      </Field>
      {state.kind === "error" ? (
        <ErrorNote error={errorTextFor(state.error, costsErrorText)}>
          <Button variant="outline" size="sm" className="relative touch-target" onClick={reload}>{t("common.retry")}</Button>
        </ErrorNote>
      ) : (
        <>
          <Card>
            <CardHeader>
              <CardTitle><h2>{t("costs.totalTitle", { month: monthLabel })}</h2></CardTitle>
            </CardHeader>
            <CardContent className="space-y-1">
              <div className="flex flex-wrap items-center gap-3">
                <p className="text-2xl font-semibold tabular-nums" aria-busy={isPending}>
                  {costs ? format.price(costs.totalUsd, USD) : "…"}
                </p>
                {costs?.monthStatus ? <MonthStatusBadge status={costs.monthStatus} /> : null}
              </div>
              <p className="text-sm text-muted-foreground">{t("costs.totalHint")}</p>
            </CardContent>
          </Card>
          <section aria-labelledby={byActionId} className="space-y-3">
            <h2 id={byActionId} className="text-lg font-semibold">{t("costs.byActionTitle")}</h2>
            <DataTable
              label={t("costs.byActionTitle")}
              columns={actionColumns}
              rows={costs?.actions}
              isPending={isPending}
              getRowId={(row) => `${row.action}-${row.provider}`}
              countLabel={(count, formatted) => t("costs.actionsCount", { count, formatted })}
              empty={<PageState kind="empty" compact title={t("costs.empty")} description={t("costs.emptyHint")} />}
            />
          </section>
          {/* A month with no paid action says so once, above */}
          {costs && !costs.actions.length ? null : (
            <section aria-labelledby={latestId} className="space-y-3">
              <h2 id={latestId} className="text-lg font-semibold">{t("costs.latestTitle")}</h2>
              {costs && !costs.isComplete ? (
                <p className="text-sm text-muted-foreground">{t("costs.incomplete", { count: costs.entries.length })}</p>
              ) : null}
              <DataTable
                label={t("costs.latestTitle")}
                columns={entryColumns}
                rows={pageEntries}
                pagination={entries && entries.length > ENTRIES_PER_PAGE ? {
                  page, perPage: ENTRIES_PER_PAGE, total: entries.length, onPageChange: setPage,
                } : undefined}
                isPending={isPending}
                getRowId={(row) => String(row.id)}
                countLabel={(count, formatted) => t("costs.entriesCount", { count, formatted })}
                empty={<PageState kind="empty" compact title={t("costs.empty")} description={t("costs.emptyHint")} />}
              />
            </section>
          )}
        </>
      )}
    </div>
  );
}
