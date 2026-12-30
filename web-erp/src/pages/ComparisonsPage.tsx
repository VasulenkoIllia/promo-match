import { type SubmitEvent, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router";
import { DataTable } from "@/components/erp/data-table";
import { PageHeader } from "@/components/erp/page-header";
import { PageState } from "@/components/erp/page-state";
import { StatusBadge } from "@/components/erp/status-badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import type { DataTableColumn } from "@/lib/data-table-core";
import { ACTION_ICONS } from "@/lib/icons";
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
        // The archived mark stands by the name and not in a column: a column would name a state every other row lacks
        cell: ({ id, name, isArchived }) => (
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 py-1">
            <Link to={comparisonPath(id)} className="relative touch-target min-w-0 break-words text-primary underline-offset-4 hover:underline">{name}</Link>
            {isArchived ? <StatusBadge status={{ id: "archived", label: t("comparisons.archivedBadge"), tone: "neutral" }} /> : null}
          </div>
        ),
      },
      { id: "products", header: t("comparisons.columns.products"), align: "end", cell: (row) => format.number(row.products) },
      { id: "quantities", header: t("comparisons.columns.quantities"), minWidth: 12, overflow: "wrap", cell: (row) => quantitiesText(words, row.quantities) },
      { id: "updated", header: t("comparisons.columns.updated"), minWidth: 10, cell: (row) => format.date(row.updatedAt, "dateTime") },
    ];
  }, [words]);
}

interface CreateFormProps {
  isPending: boolean;
  onPending: (isPending: boolean) => void;
}

// A comparison just made opens at once: the products are added from their cards
function CreateForm({ isPending, onPending }: CreateFormProps) {
  const { t } = useWords();
  const navigate = useNavigate();
  const id = useId();
  const field = useRef<HTMLInputElement>(null);
  const [name, setName] = useState("");
  const [isMissing, setIsMissing] = useState(false);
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
    onPending(true);
    setError(null);
    try {
      const created = await createComparison(name);
      if (!isGone.current) void navigate(comparisonPath(created.id));
    } catch (caught) {
      setError(comparisonErrorOf(caught));
      onPending(false);
    }
  };

  return (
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
      <DialogFooter>
        <DialogClose render={<Button variant="outline" disabled={isPending} focusableWhenDisabled />}>{t("comparisons.cancel")}</DialogClose>
        <Button type="submit" disabled={isPending} focusableWhenDisabled>{isPending ? t("comparisons.creating") : t("comparisons.create")}</Button>
      </DialogFooter>
    </form>
  );
}

function CreateComparison() {
  const { t } = useWords();
  const [isOpen, setIsOpen] = useState(false);
  const [isPending, setIsPending] = useState(false);
  // Not while it is being made: a failure would have nowhere to stand
  const change = (isNowOpen: boolean) => {
    if (isNowOpen || !isPending) setIsOpen(isNowOpen);
  };
  return (
    <Dialog open={isOpen} onOpenChange={change}>
      <DialogTrigger render={<Button />}><ACTION_ICONS.create aria-hidden />{t("comparisons.newTitle")}</DialogTrigger>
      <DialogContent>
        <DialogHeader><DialogTitle>{t("comparisons.newTitle")}</DialogTitle></DialogHeader>
        <CreateForm isPending={isPending} onPending={setIsPending} />
      </DialogContent>
    </Dialog>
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
      <PageHeader title={t("comparisons.title")} headingRef={heading} actions={[{ id: "create", node: <CreateComparison /> }]} />
      <section aria-label={t("comparisons.listLabel")} className="min-w-0 space-y-4">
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
  );
}
