import { useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { DataTable } from "@/components/erp/data-table";
import { PageState } from "@/components/erp/page-state";
import { StatusBadge } from "@/components/erp/status-badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { DataTableColumn } from "@/lib/data-table-core";
import { useFormat } from "@/lib/format";
import type { ModuleStatus, StatusTone } from "@/lib/statuses";
import type { CostAccount, CostPayment, MonthStatus } from "@/core/costs-api";
import { dayText, useWords } from "@/core/words";

const USD = "USD";
// The latest payments first, so a year of monthly payments does not push the months down the page (owner, 2026-12-11)
const PAYMENTS_PER_PAGE = 5;
// Not paid is no fault: the current month is not paid until the client pays for it, so it waits rather than archives
const STATUS_LOOKS = {
  paid: { tone: "success" },
  partial: { tone: "info" },
  unpaid: { tone: "neutral", icon: "pending" },
} as const satisfies Record<MonthStatus["kind"], Pick<ModuleStatus, "icon"> & { tone: StatusTone }>;

function usePaymentColumns(): DataTableColumn<CostPayment>[] {
  const words = useWords();
  const format = useFormat();
  return useMemo(() => {
    const { t } = words;
    return [
      { id: "paidOn", header: t("costs.columns.paidOn"), cell: (row) => dayText(words, row.paidOn), card: "title" },
      { id: "usd", header: t("costs.columns.usd"), cell: (row) => format.price(row.usd, USD), align: "end" },
    ];
  }, [words, format]);
}

interface CostsAccountProps {
  // undefined: not read yet
  account: CostAccount | undefined;
  payments: CostPayment[] | undefined;
}

// Of all time, above the months (owner's decision 2026-12-11): what the AI cost, what the client paid and what is due
// or over, then the payments. The server counts every amount, paying the oldest months first; the page only shows them
export function CostsAccount({ account, payments }: CostsAccountProps) {
  const { t } = useTranslation();
  const format = useFormat();
  const paymentsId = useId();
  const columns = usePaymentColumns();
  // A page past the list after payments were removed shows the last one, and with 5 or fewer the only one
  const [page, setPage] = useState(1);
  const isPaged = payments !== undefined && payments.length > PAYMENTS_PER_PAGE;
  const lastPage = Math.max(Math.ceil((payments?.length ?? 0) / PAYMENTS_PER_PAGE), 1);
  const shownPage = Math.min(page, lastPage);
  const pagePayments = useMemo(
    () => payments?.slice((shownPage - 1) * PAYMENTS_PER_PAGE, shownPage * PAYMENTS_PER_PAGE),
    [payments, shownPage],
  );
  const isOverpaid = account !== undefined && Number(account.overpaidUsd) > 0;
  const figures = [
    { id: "total", label: t("costs.account.total"), usd: account?.totalUsd },
    { id: "paid", label: t("costs.account.paid"), usd: account?.paidUsd },
    isOverpaid
      ? { id: "overpaid", label: t("costs.account.overpaid"), usd: account.overpaidUsd }
      : { id: "due", label: t("costs.account.due"), usd: account?.dueUsd },
  ];

  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle><h2>{t("costs.account.title")}</h2></CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 @container">
          {/* Three across only where "12 345,67 USD" fits each: the amounts do not wrap */}
          <dl className="grid gap-4 @xl:grid-cols-3" aria-busy={!account}>
            {figures.map((figure) => (
              <div key={figure.id} className="min-w-0 space-y-1">
                <dt className="text-sm text-muted-foreground">{figure.label}</dt>
                <dd className="text-2xl font-semibold tabular-nums">{figure.usd ? format.price(figure.usd, USD) : "…"}</dd>
              </div>
            ))}
          </dl>
          <p className="text-sm text-muted-foreground">{t("costs.account.hint")}</p>
        </CardContent>
      </Card>
      <section aria-labelledby={paymentsId} className="space-y-3">
        <h2 id={paymentsId} className="text-lg font-semibold">{t("costs.payments.title")}</h2>
        <DataTable
          label={t("costs.payments.title")}
          columns={columns}
          rows={pagePayments}
          pagination={isPaged
            ? { page: shownPage, perPage: PAYMENTS_PER_PAGE, total: payments.length, onPageChange: setPage }
            : undefined}
          isPending={!payments}
          getRowId={(row) => String(row.id)}
          countLabel={(count, formatted) => t("costs.payments.count", { count, formatted })}
          // "": the kit's own words offer to create the first one, which this page does not
          empty={<PageState kind="empty" compact title={t("costs.payments.empty")} description="" />}
        />
      </section>
    </>
  );
}

// Beside the month's total; nothing for a state a newer server sends, or a part one without what is left
export function MonthStatusBadge({ status }: { status: MonthStatus }) {
  const { t } = useTranslation();
  const format = useFormat();
  if (!Object.hasOwn(STATUS_LOOKS, status.kind)) return null;
  if (status.kind === "partial" && typeof status.leftUsd !== "string") return null;
  const label = status.kind === "partial"
    ? t("costs.status.partial", { usd: format.price(status.leftUsd, USD) })
    : t(`costs.status.${status.kind}`);
  return <StatusBadge status={{ id: status.kind, label, ...STATUS_LOOKS[status.kind] }} />;
}
