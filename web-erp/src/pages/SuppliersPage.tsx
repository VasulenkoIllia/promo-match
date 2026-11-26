import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { DataTable } from "@/components/erp/data-table";
import { PageHeader } from "@/components/erp/page-header";
import { PageState } from "@/components/erp/page-state";
import { Button } from "@/components/ui/button";
import type { DataTableColumn } from "@/lib/data-table-core";
import { useFormat } from "@/lib/format";
import { ACTION_ICONS, STATUS_ICONS } from "@/lib/icons";
import type { SupplierStatus } from "@web/suppliers-api";
import {
  type CellLine, catalogLines, categoryLines, importLines, stockLines, suppliersErrorText, vectorLines,
} from "@web/suppliers-text";
import { errorTextFor } from "@web/text";
import { fetchSuppliers } from "@/app/api";
import { ErrorNote } from "@/app/ErrorNote";
import { usePageHeading } from "@/app/page-heading";
import { useLoad } from "@/app/use-load";

// A cell of a few lines; a line that needs someone's attention has an icon and says so, not a colour alone
function Lines({ lines }: { lines: CellLine[] }) {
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

type LinesColumn = "catalog" | "import" | "stock" | "vectors" | "categories";

// The supplier's state in the old screen's words (@web/suppliers-text), one column per part of it
function useColumns(): DataTableColumn<SupplierStatus>[] {
  const { t } = useTranslation();
  return useMemo(() => {
    const cell = (id: LinesColumn, lines: (supplier: SupplierStatus) => CellLine[]): DataTableColumn<SupplierStatus> => ({
      id, header: t(`suppliers.columns.${id}`), cell: (supplier) => <Lines lines={lines(supplier)} />,
      minWidth: 12, overflow: "wrap",
    });
    return [
      { id: "name", header: t("suppliers.columns.name"), cell: (supplier) => supplier.name, sticky: true, card: "title" },
      cell("catalog", catalogLines),
      cell("import", importLines),
      cell("stock", stockLines),
      cell("vectors", vectorLines),
      cell("categories", categoryLines),
    ];
  }, [t]);
}

// For an admin and a manager alike. Read fresh on each opening; the server reads the counts the workers would
// (src/suppliers/overview.ts)
export function SuppliersPage() {
  const { t } = useTranslation();
  const format = useFormat();
  const { state, reload } = useLoad(fetchSuppliers);
  const columns = useColumns();
  const heading = usePageHeading(state.kind !== "loading");

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("suppliers.title")}
        headingRef={heading}
        description={state.kind === "ok" ? t("suppliers.readAt", { at: format.date(state.readAt, "dateTime") }) : undefined}
        actions={[{
          id: "refresh",
          node: (
            <Button variant="outline" disabled={state.kind === "loading"} focusableWhenDisabled onClick={reload}>
              <ACTION_ICONS.refresh aria-hidden />
              {t("common.refresh")}
            </Button>
          ),
        }]}
      />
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
      {state.kind === "ok" ? (
        <div className="max-w-prose space-y-2 text-sm text-muted-foreground">
          <p>{t("suppliers.hints.readOnly")}</p>
          <p>{t("suppliers.hints.catalog")}</p>
          <p>{t("suppliers.hints.vectors", { model: state.value.model })}</p>
          <p>{t("suppliers.hints.categories")}</p>
        </div>
      ) : null}
    </div>
  );
}
