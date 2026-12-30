import { type SubmitEvent, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router";
import { DataTable } from "@/components/erp/data-table";
import { PageHeader } from "@/components/erp/page-header";
import { PageState } from "@/components/erp/page-state";
import { StatusBadge } from "@/components/erp/status-badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import type { DataTableColumn } from "@/lib/data-table-core";
import { MAX_COMPARISON_NAME_CHARS } from "@/core/comparison-query";
import { comparisonErrorOf, quantitiesText } from "@/core/comparison-text";
import type { ComparisonSummary } from "@/core/comparisons-api";
import type { ErrorText } from "@/core/text";
import { useWords } from "@/core/words";
import { createComparison, fetchAllComparisons, fetchComparisons } from "@/app/api";
import { ErrorNote } from "@/app/ErrorNote";
import { usePageHeading } from "@/app/page-heading";
import { comparisonPath } from "@/app/Shell";
import { useLoad } from "@/app/use-load";

function useColumns(): DataTableColumn<ComparisonSummary>[] {
  const words = useWords();
  return useMemo(() => {
    const { t, format } = words;
    return [
      {
        id: "name", header: t("comparisons.columns.name"), card: "title", minWidth: 14, grow: 2,
        cell: ({ id, name }) => <Link to={comparisonPath(id)} className="relative touch-target text-primary underline-offset-4 hover:underline">{name}</Link>,
      },
      { id: "products", header: t("comparisons.columns.products"), align: "end", cell: (row) => format.number(row.products) },
      { id: "quantities", header: t("comparisons.columns.quantities"), minWidth: 12, overflow: "wrap", cell: (row) => quantitiesText(words, row.quantities) },
      { id: "updated", header: t("comparisons.columns.updated"), minWidth: 10, cell: (row) => format.date(row.updatedAt, "dateTime") },
      {
        id: "state", header: t("comparisons.columns.state"), card: "badge", overflow: "wrap",
        cell: (row) => (row.isArchived
          ? <StatusBadge status={{ id: "archived", label: t("comparisons.archivedBadge"), tone: "neutral" }} /> : null),
      },
    ];
  }, [words]);
}

// A comparison just made opens at once: the products are added from their cards
function CreateCard() {
  const { t } = useWords();
  const navigate = useNavigate();
  const id = useId();
  const field = useRef<HTMLInputElement>(null);
  const [name, setName] = useState("");
  const [isMissing, setIsMissing] = useState(false);
  const [isPending, setIsPending] = useState(false);
  const [error, setError] = useState<ErrorText | null>(null);
  // The person went to another page before the answer: the comparison waits in the list, and nothing takes them back
  const isGone = useRef(false);
  useEffect(() => {
    isGone.current = false;
    return () => {
      isGone.current = true;
    };
  }, []);

  const submit = async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isPending) return;
    if (!name.trim()) {
      setIsMissing(true);
      field.current?.focus();
      return;
    }
    setIsPending(true);
    setError(null);
    try {
      const created = await createComparison(name);
      if (!isGone.current) void navigate(comparisonPath(created.id));
    } catch (caught) {
      setError(comparisonErrorOf(caught));
      setIsPending(false);
    }
  };

  return (
    <Card>
      <CardHeader><CardTitle><h2>{t("comparisons.newTitle")}</h2></CardTitle></CardHeader>
      <CardContent>
        <form className="space-y-4" noValidate onSubmit={(event) => void submit(event)}>
          <Field data-invalid={isMissing || undefined}>
            <FieldLabel htmlFor={id}>{t("comparisons.name")}</FieldLabel>
            <Input ref={field} id={id} maxLength={MAX_COMPARISON_NAME_CHARS} value={name}
              aria-invalid={isMissing || undefined} aria-describedby={`${id}-hint`}
              onChange={(event) => {
                setName(event.target.value);
                setIsMissing(false);
              }} />
            {isMissing ? <FieldError id={`${id}-hint`}>{t("comparisons.nameMissing")}</FieldError>
              : <FieldDescription id={`${id}-hint`}>{t("comparisons.nameHint")}</FieldDescription>}
          </Field>
          {error ? <ErrorNote error={error} /> : null}
          <Button type="submit" disabled={isPending} focusableWhenDisabled>{isPending ? t("comparisons.creating") : t("comparisons.create")}</Button>
        </form>
      </CardContent>
    </Card>
  );
}

// The answer keeps which list it is, so the old one is marked while the other is being read
function useComparisons(isArchivedShown: boolean) {
  const load = useCallback(async (signal: AbortSignal) => ({
    isArchivedShown, list: await (isArchivedShown ? fetchAllComparisons : fetchComparisons)(signal),
  }), [isArchivedShown]);
  const loaded = useLoad(load);
  return { ...loaded, isRefreshing: loaded.state.kind === "ok" && loaded.state.value.isArchivedShown !== isArchivedShown };
}

// The saved comparisons, the last changed first; the archive apart (owner's decision 2026-12-29: none is deleted)
export function ComparisonsPage() {
  const { t } = useWords();
  const [isArchivedShown, setIsArchivedShown] = useState(false);
  const { state, reload, isRefreshing } = useComparisons(isArchivedShown);
  const columns = useColumns();
  const heading = usePageHeading(state.kind !== "loading");
  const archiveId = useId();
  return (
    <div className="space-y-6">
      <PageHeader title={t("comparisons.title")} description={t("comparisons.description")} headingRef={heading} />
      <div className="grid gap-6 @4xl:grid-cols-3">
        <CreateCard />
        <section aria-label={t("comparisons.listLabel")} className="min-w-0 space-y-4 @4xl:col-span-2">
          <Field orientation="horizontal">
            <Switch id={archiveId} checked={isArchivedShown} onCheckedChange={setIsArchivedShown} />
            <FieldLabel htmlFor={archiveId}>{t("comparisons.archived")}</FieldLabel>
          </Field>
          {state.kind === "error" ? (
            <ErrorNote error={comparisonErrorOf(state.error)}>
              <Button variant="outline" size="sm" onClick={reload}>{t("common.retry")}</Button>
            </ErrorNote>
          ) : (
            <DataTable
              label={t("comparisons.listLabel")}
              columns={columns}
              rows={state.kind === "ok" ? state.value.list.comparisons : undefined}
              isRefreshing={isRefreshing}
              isPending={state.kind === "loading"}
              getRowId={(row) => String(row.id)}
              countLabel={(count, formatted) => t("comparisons.count", { count, formatted })}
              empty={<PageState kind="empty" compact title={t("comparisons.empty")} description={t("comparisons.emptyHint")} />}
            />
          )}
          {state.kind === "ok" && !state.value.list.isComplete
            ? <p className="text-sm text-muted-foreground">{t("comparisons.listIncomplete")}</p> : null}
        </section>
      </div>
    </div>
  );
}
