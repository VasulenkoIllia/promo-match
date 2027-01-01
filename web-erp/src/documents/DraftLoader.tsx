import { type ReactNode, type RefObject, useCallback } from "react";
import { Link } from "react-router";
import { LoadingFallback, PageState } from "@/components/erp/page-state";
import { Button, buttonVariants } from "@/components/ui/button";
import { ApiError } from "@/core/api";
import { failureReason } from "@/core/offers-text";
import type { ErrorText } from "@/core/text";
import { useWords } from "@/core/words";
import { ErrorNote } from "@/app/ErrorNote";
import { usePageHeading } from "@/app/page-heading";
import { PATHS } from "@/app/Shell";
import { useLoad } from "@/app/use-load";

export function OrderGone() {
  const { t } = useWords();
  return (
    <PageState kind="not-found" headingLevel={1} title={t("orders.gone")}
      action={<Link to={PATHS.orders} className={buttonVariants()}>{t("orders.toList")}</Link>} />
  );
}

// What the page says instead of the draft, and where the person goes from it
export interface Refusal {
  title: string;
  hint: string;
  to: string;
  action: string;
}

export interface DraftShown<Draft> {
  draft: Draft;
  heading: RefObject<HTMLHeadingElement | null>;
  // Reads the draft again: it may not be what is on screen
  recheck: () => void;
}

interface DraftLoaderProps<Draft> {
  orderId: number;
  // A function of the module (src/app/api.ts)
  load: (orderId: number, signal: AbortSignal) => Promise<Draft>;
  loading: string;
  errorOf: (error: unknown) => ErrorText;
  // By the reason of a 409: what the order has to have first
  refusals: Record<string, Refusal>;
  children: (shown: DraftShown<Draft>) => ReactNode;
}

const isConflict = (error: unknown) => error instanceof ApiError && failureReason(error.failure).status === 409;

// Reads the next document of an order, and says in its place why there is none
export function DraftLoader<Draft>({ orderId, load, loading, errorOf, refusals, children }: DraftLoaderProps<Draft>) {
  const { t } = useWords();
  // A refusal is an answer: read again after a document was given with its answer lost, it takes the place of the draft,
  // while a failed read leaves that on screen
  const { state, reload, recheck } = useLoad(useCallback(async (signal: AbortSignal): Promise<{ draft: Draft } | { refusedWith: unknown }> => {
    try {
      return { draft: await load(orderId, signal) };
    } catch (error) {
      if (isConflict(error)) return { refusedWith: error };
      throw error;
    }
  }, [load, orderId]));
  const readAgain = useCallback(() => void recheck(), [recheck]);
  const heading = usePageHeading(state.kind !== "loading");
  if (state.kind === "loading") return <LoadingFallback className="py-12" label={loading} />;
  const read = state.kind === "ok" ? state.value : { refusedWith: state.error };
  if ("draft" in read) return children({ draft: read.draft, heading, recheck: readAgain });
  const { refusedWith: error } = read;
  const { status, reason } = error instanceof ApiError ? failureReason(error.failure) : { status: null, reason: "" };
  if (status === 404) return <OrderGone />;
  const refusal = status === 409 && Object.hasOwn(refusals, reason) ? refusals[reason] : undefined;
  if (refusal) {
    return (
      <PageState kind="empty" headingLevel={1} title={refusal.title} description={refusal.hint}
        action={<Link to={refusal.to} className={buttonVariants()}>{refusal.action}</Link>} />
    );
  }
  return (
    <ErrorNote error={errorOf(error)}>
      <Button variant="outline" size="sm" className="relative touch-target" onClick={reload}>{t("common.retry")}</Button>
    </ErrorNote>
  );
}
