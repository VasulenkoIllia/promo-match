import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { DataTable } from "@/components/erp/data-table";
import { PageState } from "@/components/erp/page-state";
import { StatusBadge } from "@/components/erp/status-badge";
import type { DataTableColumn } from "@/lib/data-table-core";
import type { StatusTone } from "@/lib/statuses";
import type { RunStatus, RunView } from "@/core/suppliers-api";
import { runResultText, runTimeText } from "@/core/suppliers-text";

// A run still marked running may have been stopped without its end written: it is called unfinished, not running
const RUN_TONES: Record<RunStatus, StatusTone> = { succeeded: "success", failed: "destructive", running: "warning" };

function useColumns(): DataTableColumn<RunView>[] {
  const { t } = useTranslation();
  return useMemo(() => [
    { id: "kind", header: t("supplier.runColumns.kind"), card: "title", cell: (run) => t(`supplier.kinds.${run.kind}`) },
    {
      id: "status", header: t("supplier.runColumns.status"), card: "badge",
      cell: (run) => (
        <StatusBadge status={{ id: run.status, label: t(`supplier.statuses.${run.status}`), tone: RUN_TONES[run.status] }} />
      ),
    },
    { id: "time", header: t("supplier.runColumns.time"), minWidth: 12, cell: runTimeText },
    { id: "result", header: t("supplier.runColumns.result"), minWidth: 14, overflow: "wrap", cell: runResultText },
    {
      id: "error", header: t("supplier.runColumns.error"), minWidth: 16, grow: 2, overflow: "wrap",
      // The server's own words, cut short (src/suppliers/card.ts)
      cell: (run) => (run.error ? <span lang="en" className="break-words whitespace-normal">{run.error}</span> : ""),
    },
  ], [t]);
}

// The supplier's last runs of the import and the embeddings, newest first
export function SupplierRuns({ runs }: { runs: RunView[] }) {
  const { t } = useTranslation();
  const columns = useColumns();
  return (
    <DataTable
      label={t("supplier.runsLabel")}
      columns={columns}
      rows={runs}
      getRowId={(run) => String(run.id)}
      countLabel={(count, formatted) => t("supplier.runsCount", { count, formatted })}
      empty={<PageState kind="empty" compact title={t("supplier.runsEmpty")} />}
    />
  );
}
