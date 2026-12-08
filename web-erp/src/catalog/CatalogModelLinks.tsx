import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { errorTextFor, ownProductErrorText } from "@/core/text";
import { fetchModelLinks } from "@/app/api";
import { ErrorNote } from "@/app/ErrorNote";
import { useLoad } from "@/app/use-load";
import { ModelLinks } from "@/search/ModelLinks";

// «Наш склад» on a catalogue card (stage 9): the own products the model is linked to and the search card's link form.
// The marks are read here for this one model: the shell's marks are the search's results (app/own-products.tsx).
export function CatalogModelLinks({ modelId, modelName }: { modelId: number; modelName: string }) {
  const { t } = useTranslation();
  const load = useCallback((signal: AbortSignal) => fetchModelLinks([modelId], signal), [modelId]);
  const { state, reload, refresh } = useLoad(load);
  const reread = useCallback(() => void refresh(), [refresh]);
  const failed = state.kind === "error" ? errorTextFor(state.error, ownProductErrorText) : null;
  return (
    <section className="space-y-2">
      <h3 className="font-medium">{t("own.catalogSection")}</h3>
      {failed ? (
        <ErrorNote error={{ ...failed, message: (words) => `${words.t("own.linksFailed")} ${failed.message(words)}` }}>
          <Button variant="outline" size="sm" className="relative touch-target" onClick={reload}>{t("common.retry")}</Button>
        </ErrorNote>
      ) : null}
      {/* The form waits for the marks: it picks the type a link already has, and without them a link would change it */}
      {state.kind === "loading" ? <p role="status" className="text-sm text-muted-foreground">{t("own.linksLoading")}</p> : null}
      {state.kind === "ok" ? <ModelLinks modelId={modelId} modelName={modelName} links={state.value} onLinked={reread} /> : null}
    </section>
  );
}
