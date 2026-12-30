import { type RefObject, useCallback, useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useParams, useSearchParams } from "react-router";
import { PageHeader } from "@/components/erp/page-header";
import { LoadingFallback, PageState } from "@/components/erp/page-state";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import { announce } from "@/lib/announce";
import { ACTION_ICONS, STATUS_ICONS } from "@/lib/icons";
import { ApiError } from "@/core/api";
import { comparisonIdOf, comparisonParamsOf, type ComparisonView, comparisonViewOf } from "@/core/comparison-query";
import { comparisonErrorOf } from "@/core/comparison-text";
import type { ComparisonChange, ComparisonRow, ComparisonTable } from "@/core/comparisons-api";
import type { ErrorText } from "@/core/text";
import { useWords } from "@/core/words";
import { changeComparison, fetchComparison, removeFromComparison } from "@/app/api";
import { ErrorNote } from "@/app/ErrorNote";
import { usePageHeading } from "@/app/page-heading";
import { PATHS } from "@/app/Shell";
import { useLoad } from "@/app/use-load";
import { isFromList, pairingOf } from "@/catalog/model-link";
import { ModelSheet } from "@/catalog/ModelSheet";
import { CollectPrices } from "@/comparisons/CollectPrices";
import { ComparisonPrices } from "@/comparisons/ComparisonPrices";
import { ComparisonPickers, EditForm } from "@/comparisons/ComparisonSettings";

const isGone = (error: unknown) => error instanceof ApiError && error.failure.kind === "status" && error.failure.status === 404;

// The quantity shown and the card open live in the address; a card closes by Back when the table opened it
function useComparisonAddress(quantities: number[]) {
  const [params, setParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const view = comparisonViewOf(params, quantities);
  const show = (next: ComparisonView) => setParams(comparisonParamsOf(next), { replace: true });
  const hrefOf = (modelId: number) => `?${comparisonParamsOf({ ...view, modelId }).toString()}`;
  const closeModel = () => {
    if (isFromList(location.state)) void navigate(-1);
    else show({ ...view, modelId: null });
  };
  return { view, show, hrefOf, closeModel, pairing: pairingOf(location.state) };
}

// One change at a time, whichever button it came from: the answers of two at once would put each other's table back.
// Every button that starts one is disabled while isBusy
function useAction() {
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState<ErrorText | null>(null);
  // Throws the action's error: the form shows its own
  const hold = async (action: () => Promise<void>) => {
    setIsBusy(true);
    setError(null);
    try {
      await action();
    } finally {
      setIsBusy(false);
    }
  };
  // Its error stands above the table
  const run = async (action: () => Promise<void>) => {
    if (isBusy) return;
    try {
      await hold(action);
    } catch (caught) {
      setError(comparisonErrorOf(caught));
    }
  };
  return { isBusy, error, hold, run };
}

// On a phone the button pressed may be many cards below: the failure is brought into sight
function ActionError({ error }: { error: ErrorText }) {
  const note = useRef<HTMLDivElement>(null);
  // In braces: newer browsers answer with a promise, and an effect may return only its clean-up
  useEffect(() => {
    void note.current?.scrollIntoView({ block: "center" });
  }, [error]);
  return <div ref={note}><ErrorNote error={error} /></div>;
}

// The card of a competitor's product may have collected its prices: once it closes, the table is read again
function useRecheckAfterCard({ rows }: ComparisonTable, modelId: number | null, onRecheck: () => Promise<boolean>) {
  const shown = useRef(modelId);
  useEffect(() => {
    const closed = shown.current;
    shown.current = modelId;
    if (closed === null || closed === modelId) return;
    if (rows.some((row) => row.offers.some((offer) => offer.modelId === closed))) void onRecheck();
  }, [rows, modelId, onRecheck]);
}

interface ComparisonProps {
  table: ComparisonTable;
  heading: RefObject<HTMLHeadingElement | null>;
  // Throws the call's error
  onChange: (change: ComparisonChange) => Promise<void>;
  // After a change made here, and in case of one made in a card or by a collection
  onReread: () => Promise<void>;
  onRecheck: () => Promise<boolean>;
}

function NoProducts() {
  const { t } = useWords();
  return (
    <PageState
      kind="empty"
      compact
      title={t("comparisons.noProducts")}
      description={t("comparisons.noProductsHint")}
      action={<Link to={PATHS.catalog} className={buttonVariants({ variant: "outline" })}>{t("comparisons.toCatalog")}</Link>}
    />
  );
}

function Comparison({ table, heading, onChange, onReread, onRecheck }: ComparisonProps) {
  const { t } = useWords();
  const { view, show, hrefOf, closeModel, pairing } = useComparisonAddress(table.quantities);
  useRecheckAfterCard(table, view.modelId, onRecheck);
  const { isBusy, error, hold, run } = useAction();
  const [isEditing, setIsEditing] = useState(false);
  const section = useRef<HTMLElement>(null);
  const editButton = useRef<HTMLButtonElement>(null);
  const Info = STATUS_ICONS.info;

  // The row goes with its button, and the table with its last row: the focus stays with what is left
  const remove = (row: ComparisonRow) => void run(async () => {
    await removeFromComparison(table.id, row.modelId);
    await onReread();
    announce(t("comparisons.removed", { name: row.item.name ?? row.item.code }));
    (table.rows.length > 1 ? section : heading).current?.focus();
  });
  const archive = () => void run(async () => {
    await onChange({ isArchived: !table.isArchived });
    announce(t(table.isArchived ? "comparisons.unarchivedDone" : "comparisons.archivedDone"));
  });

  return (
    <div className="space-y-6">
      <PageHeader
        title={table.name}
        headingRef={heading}
        description={<Link to={PATHS.comparisons} className="relative touch-target text-sm text-primary underline-offset-4 hover:underline">{t("comparisons.toList")}</Link>}
        actions={[
          {
            id: "edit",
            node: (
              <Button ref={editButton} variant="outline" aria-expanded={isEditing} disabled={isBusy} focusableWhenDisabled
                onClick={() => setIsEditing(!isEditing)}>
                <ACTION_ICONS.edit aria-hidden />{t("comparisons.edit")}
              </Button>
            ),
          },
          {
            id: "archive",
            node: (
              <Button variant="outline" disabled={isBusy} focusableWhenDisabled onClick={archive}>
                {t(table.isArchived ? "comparisons.unarchive" : "comparisons.archive")}
              </Button>
            ),
          },
        ]}
      />
      {table.isArchived ? <Alert><Info aria-hidden /><AlertDescription>{t("comparisons.archivedNote")}</AlertDescription></Alert> : null}
      {isEditing ? (
        <EditForm
          table={table}
          isBusy={isBusy}
          onChange={(change) => hold(async () => {
            await onChange(change);
            announce(t("comparisons.saved"));
          })}
          onClose={() => {
            setIsEditing(false);
            editButton.current?.focus();
          }}
        />
      ) : null}
      {error ? <ActionError error={error} /> : null}
      {table.rows.length ? (
        <>
          <ComparisonPickers
            table={table}
            quantity={view.quantity}
            onQuantity={(quantity) => show({ ...view, quantity })}
            isBusy={isBusy}
            onCompetitors={(competitors) => void run(() => onChange({ competitors }))}
            onPrinting={(printing) => void run(() => onChange({ printing }))}
          />
          <CollectPrices table={table} hrefOf={hrefOf} isBusy={isBusy} onCollected={onRecheck} />
          <section ref={section} tabIndex={-1} aria-label={t("comparisons.title")} className="min-w-0 outline-none">
            <ComparisonPrices
              table={table}
              quantity={view.quantity}
              hrefOf={hrefOf}
              isBusy={isBusy}
              onRemove={remove}
            />
          </section>
        </>
      ) : <NoProducts />}
      <ModelSheet
        modelId={view.modelId}
        onClose={closeModel}
        hrefOf={hrefOf}
        onAdded={(comparisonId) => {
          if (comparisonId === table.id) void onReread();
        }}
        pairing={pairing}
        onPaired={() => void onReread()}
        fallbackFocus={section}
      />
    </div>
  );
}

function ComparisonLoader({ id }: { id: number }) {
  const { t } = useWords();
  const load = useCallback((signal: AbortSignal) => fetchComparison(id, signal), [id]);
  const { state, reload, refresh, recheck, replace } = useLoad(load);
  const heading = usePageHeading(state.kind !== "loading");
  if (state.kind === "loading") return <LoadingFallback className="py-12" label={t("comparisons.loading")} />;
  if (state.kind === "error") {
    return isGone(state.error) ? <Gone /> : (
      <ErrorNote error={comparisonErrorOf(state.error)}>
        <Button variant="outline" size="sm" onClick={reload}>{t("common.retry")}</Button>
      </ErrorNote>
    );
  }
  return (
    <Comparison
      table={state.value}
      heading={heading}
      onChange={async (change) => replace(await changeComparison(id, change))}
      onReread={refresh}
      onRecheck={recheck}
    />
  );
}

function Gone() {
  const { t } = useWords();
  return (
    <PageState
      kind="not-found"
      headingLevel={1}
      title={t("comparisons.gone")}
      action={<Link to={PATHS.comparisons} className={buttonVariants()}>{t("comparisons.toList")}</Link>}
    />
  );
}

// One comparison (owner's decisions 2026-12-29, docs/integrations.md, «Порівняння цін»): its products with our purchase
// price and every competitor's page, for the quantity picked
export function ComparisonPage() {
  const id = comparisonIdOf(useParams().comparisonId);
  return id === null ? <Gone /> : <ComparisonLoader key={id} id={id} />;
}
