import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router";
import { DataTable } from "@/components/erp/data-table";
import { PageHeader } from "@/components/erp/page-header";
import { PageState } from "@/components/erp/page-state";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { DataTableColumn } from "@/lib/data-table-core";
import { useFormat } from "@/lib/format";
import { ACTION_ICONS, STATUS_ICONS } from "@/lib/icons";
import type { SupplierStatus } from "@/core/suppliers-api";
import {
  type CellLine, catalogLines, categoryLines, importLines, scheduleLines, stockLines, suppliersErrorText, vectorLines,
} from "@/core/suppliers-text";
import { suppliersParamsOf, type SuppliersTab, suppliersViewOf } from "@/core/suppliers-view";
import { errorTextFor } from "@/core/text";
import { useWords, type Words } from "@/core/words";
import { fetchSuppliers } from "@/app/api";
import { ErrorNote } from "@/app/ErrorNote";
import { usePageHeading } from "@/app/page-heading";
import { PATHS } from "@/app/Shell";
import { useLoad } from "@/app/use-load";
import { isFromList } from "@/catalog/model-link";
import { Competitors } from "@/suppliers/Competitors";

// A cell of a few lines; a line that needs someone's attention has an icon and says so, not a colour alone. The
// supplier's card (SupplierPage.tsx) shows the same lines
export function Lines({ lines }: { lines: CellLine[] }) {
  const { t } = useTranslation();
  const Warn = STATUS_ICONS.warning;
  return (
    <ul className="space-y-1 py-1 whitespace-normal">
      {lines.map((line) => (
        <li key={line.text} className={line.isWarn ? "flex gap-1.5 text-warning-foreground" : undefined}>
          {line.isWarn ? <Warn aria-hidden className="mt-0.5 size-3.5 shrink-0" /> : null}
          {line.isWarn ? <span className="sr-only">{t("suppliers.attention")}: </span> : null}
          <span>{line.text}</span>
        </li>
      ))}
    </ul>
  );
}

type LinesColumn = "catalog" | "import" | "stock" | "vectors" | "categories" | "schedule";

// The supplier's state in the words of core/suppliers-text.ts, one column per part of it
function useColumns(): DataTableColumn<SupplierStatus>[] {
  const words = useWords();
  return useMemo(() => {
    const { t } = words;
    const cell = (
      id: LinesColumn, lines: (words: Words, supplier: SupplierStatus) => CellLine[],
    ): DataTableColumn<SupplierStatus> => ({
      id, header: t(`suppliers.columns.${id}`), cell: (supplier) => <Lines lines={lines(words, supplier)} />,
      minWidth: 12, overflow: "wrap",
    });
    return [
      {
        id: "name", header: t("suppliers.columns.name"), sticky: true, card: "title",
        cell: (supplier) => (
          <Link
            to={`${PATHS.suppliers}/${encodeURIComponent(supplier.code)}`}
            className="text-primary underline-offset-4 hover:underline"
            aria-label={t("suppliers.openCard", { name: supplier.name })}
          >
            {supplier.name}
          </Link>
        ),
      },
      cell("catalog", catalogLines),
      cell("import", importLines),
      cell("stock", stockLines),
      cell("vectors", vectorLines),
      cell("categories", categoryLines),
      cell("schedule", scheduleLines),
    ];
  }, [words]);
}

// Read fresh on each opening; the server reads the counts the workers would (src/suppliers/overview.ts)
function Suppliers() {
  const { t } = useTranslation();
  const format = useFormat();
  const { state, reload } = useLoad(fetchSuppliers);
  const columns = useColumns();
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">
          {state.kind === "ok" ? t("suppliers.readAt", { at: format.date(state.readAt, "dateTime") }) : null}
        </p>
        <Button variant="outline" disabled={state.kind === "loading"} focusableWhenDisabled onClick={reload}>
          <ACTION_ICONS.refresh aria-hidden />
          {t("common.refresh")}
        </Button>
      </div>
      {state.kind === "error" ? (
        <ErrorNote error={errorTextFor(state.error, suppliersErrorText)}>
          <Button variant="outline" size="sm" className="relative touch-target" onClick={reload}>{t("common.retry")}</Button>
        </ErrorNote>
      ) : (
        <DataTable
          label={t("suppliers.tableLabel")}
          columns={columns}
          rows={state.kind === "ok" ? state.value.suppliers : undefined}
          isPending={state.kind === "loading"}
          getRowId={(supplier) => supplier.code}
          countLabel={(count, formatted) => t("suppliers.count", { count, formatted })}
          empty={<PageState kind="empty" compact title={t("suppliers.empty")} description={t("suppliers.emptyHint")} />}
        />
      )}
    </div>
  );
}

// The tab and the competitor open live in the address; a competitor's panel closes by Back when the table opened it
function useSuppliersAddress() {
  const [params, setParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const { tab, competitor } = suppliersViewOf(params);
  const showTab = (next: SuppliersTab) => setParams(suppliersParamsOf({ tab: next, competitor: null }));
  const closeCompetitor = () => {
    if (isFromList(location.state)) void navigate(-1);
    else setParams(suppliersParamsOf({ tab, competitor: null }), { replace: true });
  };
  return { tab, competitor, showTab, closeCompetitor };
}

// The suppliers and the competitors, a tab each (owner's words 2026-12-30), for an admin and a manager alike. Only the
// tab shown is read
export function SuppliersPage() {
  const { t } = useTranslation();
  const { tab, competitor, showTab, closeCompetitor } = useSuppliersAddress();
  const heading = usePageHeading();
  return (
    <div className="space-y-4">
      <PageHeader title={t("suppliers.title")} headingRef={heading} />
      <Tabs value={tab} onValueChange={(next: SuppliersTab) => showTab(next)} className="min-w-0 gap-4">
        <TabsList variant="line" aria-label={t("suppliers.title")}>
          <TabsTrigger value="suppliers">{t("suppliers.tabs.suppliers")}</TabsTrigger>
          <TabsTrigger value="competitors">{t("suppliers.tabs.competitors")}</TabsTrigger>
        </TabsList>
        <TabsContent value="suppliers" className="min-w-0"><Suppliers /></TabsContent>
        <TabsContent value="competitors" className="min-w-0">
          <Competitors openCode={competitor} onClose={closeCompetitor} />
        </TabsContent>
      </Tabs>
    </div>
  );
}
