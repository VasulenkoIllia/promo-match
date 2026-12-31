import { type ReactNode, useCallback, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useParams } from "react-router";
import { PageHeader } from "@/components/erp/page-header";
import { LoadingFallback, PageState } from "@/components/erp/page-state";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  Breadcrumb, BreadcrumbItem, BreadcrumbLink, BreadcrumbList, BreadcrumbPage, BreadcrumbSeparator,
} from "@/components/ui/breadcrumb";
import { Button, buttonVariants } from "@/components/ui/button";
import { ACTION_ICONS, MODULE_ICONS, STATUS_ICONS } from "@/lib/icons";
import { ApiError } from "@/core/api";
import { catalogParamsOf, EMPTY_CATALOG_FORM, EMPTY_CATALOG_STATE } from "@/core/catalog-query";
import { hasDiscount } from "@/core/supplier-settings";
import type { SupplierCard, SupplierSettings } from "@/core/suppliers-api";
import {
  capitalized, catalogLines, categoryLines, type CellLine, importLines, importTimeText, scheduleLines, stockLines,
  supplierCardErrorText, vectorLines, weekdaysText,
} from "@/core/suppliers-text";
import { errorTextFor } from "@/core/text";
import { momentText, useWords, type Words } from "@/core/words";
import { fetchSupplierCard } from "@/app/api";
import { ErrorNote } from "@/app/ErrorNote";
import { usePageHeading } from "@/app/page-heading";
import { useSignedInUser } from "@/app/session";
import { PATHS } from "@/app/Shell";
import { useLoad } from "@/app/use-load";
import { SupplierRuns } from "@/suppliers/SupplierRuns";
import { SupplierSettingsForm } from "@/suppliers/SupplierSettingsForm";
import { Lines } from "./SuppliersPage";

type StatePart = "catalog" | "import" | "stock" | "vectors" | "categories" | "schedule";
const STATE_PARTS: [StatePart, (words: Words, supplier: SupplierCard["supplier"]) => CellLine[]][] = [
  ["schedule", scheduleLines], ["import", importLines], ["catalog", catalogLines], ["stock", stockLines],
  ["vectors", vectorLines], ["categories", categoryLines],
];

function Section({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="space-y-3">
      <h2 id={id} className="text-lg font-semibold">{title}</h2>
      {children}
    </section>
  );
}

// The same lines as the suppliers' table, a part each
function StateParts({ supplier }: { supplier: SupplierCard["supplier"] }) {
  const words = useWords();
  const { t } = words;
  return (
    <div className="@container">
      <dl className="grid gap-3 @xl:grid-cols-2 @4xl:grid-cols-3">
        {STATE_PARTS.map(([part, lines]) => (
          <div key={part} className="rounded-lg border bg-card p-3 text-sm">
            <dt className="font-medium">{t(`suppliers.columns.${part}`)}</dt>
            <dd><Lines lines={lines(words, supplier)} /></dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

// A manager's view of the settings: what the admin set, without the form
function SettingsView({ settings, discountNote }: { settings: SupplierSettings; discountNote: string | null }) {
  const words = useWords();
  const { t } = words;
  const rows: [string, ReactNode][] = [
    [t("supplier.paused"), settings.isPaused ? t("supplier.pausedOn") : t("supplier.pausedOff")],
    [t("supplier.weekdays"), capitalized(weekdaysText(words, settings.weekdays))],
    [t("supplier.importHour"), t("supplier.importHourView", { time: importTimeText(settings.importHour) })],
    ...(hasDiscount(settings) ? [[
      t("supplier.discount"),
      <>
        <span className="block">{t("supplier.discountView", { percent: settings.discountPercent ?? 0 })}</span>
        {discountNote ? <span className="block text-muted-foreground">{discountNote}</span> : null}
      </>,
    ] as [string, ReactNode]] : []),
    [t("supplier.notes"), settings.notes
      ? <span className="whitespace-pre-wrap">{settings.notes}</span>
      : <span className="text-muted-foreground">{t("supplier.notesEmpty")}</span>],
  ];
  return (
    <dl className="max-w-3xl space-y-3 text-sm">
      {rows.map(([name, value]) => (
        <div key={name}>
          <dt className="text-muted-foreground">{name}</dt>
          <dd className="break-words">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function SettingsPart({ card, onSaved, onFailed }: { card: SupplierCard; onSaved: () => void; onFailed: () => void }) {
  const words = useWords();
  const { t } = words;
  const user = useSignedInUser();
  const { settings } = card;
  const Warn = STATUS_ICONS.warning;
  const discountNote = card.lastImportDiscount !== null
    ? t("supplier.discountLast", { percent: card.lastImportDiscount })
    : hasDiscount(settings) ? t("supplier.discountLastUnknown") : null;
  const note = [
    settings.updatedAt && settings.updatedBy
      ? t("supplier.updatedAt", { at: momentText(words, settings.updatedAt), login: settings.updatedBy }) : null,
    user.role === "admin" ? null : t("supplier.settingsReadOnly"),
  ].filter(Boolean).join(" ");
  return (
    <>
      {note ? <p className="text-sm text-muted-foreground">{note}</p> : null}
      {settings.isSetUp ? null : (
        <Alert variant="warning" className="max-w-3xl">
          <Warn aria-hidden />
          <AlertDescription>{t("supplier.notSetUp")}</AlertDescription>
        </Alert>
      )}
      {user.role === "admin"
        ? (
          <SupplierSettingsForm
            key={card.supplier.code}
            code={card.supplier.code}
            settings={settings}
            discountNote={discountNote}
            onSaved={onSaved}
            onFailed={onFailed}
          />
        )
        : <SettingsView settings={settings} discountNote={discountNote} />}
    </>
  );
}

const isNotFound = (error: unknown) =>
  error instanceof ApiError && error.failure.kind === "status" && error.failure.status === 404;

// Reads the card again with the one on screen kept meanwhile: the form keeps what was typed and not saved
function useCardRefresh(refresh: () => Promise<void>) {
  const [isRefreshing, setIsRefreshing] = useState(false);
  const refreshCard = useCallback(async () => {
    setIsRefreshing(true);
    try {
      await refresh();
    } finally {
      setIsRefreshing(false);
    }
  }, [refresh]);
  return { isRefreshing, refreshCard };
}

// One supplier's card (decision 2026-11-29): its state as in the suppliers' table, the settings of its import,
// which an admin changes and a manager sees, and its last runs. Read fresh on each opening, and again after a save.
export function SupplierPage() {
  const { t } = useTranslation();
  const words = useWords();
  const { code = "" } = useParams();
  const load = useCallback((signal: AbortSignal) => fetchSupplierCard(code, signal), [code]);
  const { state, reload, refresh, recheck } = useLoad(load);
  const { isRefreshing, refreshCard } = useCardRefresh(refresh);
  const heading = usePageHeading(state.kind !== "loading");
  const card = state.kind === "ok" ? state.value : null;
  const name = card?.supplier.name ?? code;
  const CatalogIcon = MODULE_ICONS.F5;

  if (state.kind === "error" && isNotFound(state.error)) {
    return (
      <PageState
        kind="not-found"
        headingLevel={1}
        title={errorTextFor(state.error, supplierCardErrorText).message(words)}
        action={<Link to={PATHS.suppliers} className={buttonVariants()}>{t("supplier.back")}</Link>}
      />
    );
  }
  const catalogLink = catalogParamsOf({ ...EMPTY_CATALOG_STATE, form: { ...EMPTY_CATALOG_FORM, sources: [code] } });
  return (
    <div className="space-y-8">
      <div className="space-y-2">
        <Breadcrumb>
          <BreadcrumbList>
            <BreadcrumbItem>
              <BreadcrumbLink render={<Link to={PATHS.suppliers} />}>{t("supplier.back")}</BreadcrumbLink>
            </BreadcrumbItem>
            <BreadcrumbSeparator />
            <BreadcrumbItem><BreadcrumbPage>{name}</BreadcrumbPage></BreadcrumbItem>
          </BreadcrumbList>
        </Breadcrumb>
        <PageHeader
          title={name}
          headingRef={heading}
          description={state.kind === "ok" ? t("suppliers.readAt", { at: words.format.date(state.readAt, "dateTime") }) : undefined}
          actions={[
            {
              id: "catalog",
              node: (
                <Link to={`${PATHS.catalog}?${catalogLink.toString()}`} className={buttonVariants({ variant: "outline" })}>
                  <CatalogIcon aria-hidden />
                  {t("supplier.toCatalog")}
                </Link>
              ),
            },
            {
              id: "refresh",
              node: (
                <Button
                  variant="outline"
                  disabled={state.kind === "loading" || isRefreshing}
                  focusableWhenDisabled
                  onClick={() => void refreshCard()}
                >
                  <ACTION_ICONS.refresh aria-hidden />
                  {t("common.refresh")}
                </Button>
              ),
            },
          ]}
        />
      </div>
      {state.kind === "loading" ? <LoadingFallback className="py-12" /> : null}
      {state.kind === "error" ? (
        <ErrorNote error={errorTextFor(state.error, supplierCardErrorText)}>
          <Button variant="outline" size="sm" className="relative touch-target" onClick={reload}>{t("common.retry")}</Button>
        </ErrorNote>
      ) : null}
      {card ? (
        <>
          <Section title={t("supplier.state")}><StateParts supplier={card.supplier} /></Section>
          <Section title={t("supplier.settings")}>
            <SettingsPart card={card} onSaved={() => void refreshCard()} onFailed={() => void recheck()} />
          </Section>
          <Section title={t("supplier.runs")}>
            <SupplierRuns runs={card.runs} />
          </Section>
        </>
      ) : null}
    </div>
  );
}
