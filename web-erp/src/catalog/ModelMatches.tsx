import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { Button } from "@/components/ui/button";
import type { CompetitorOffer, MatchedModel } from "@/core/catalog-api";
import { catalogHrefOf } from "@/core/assortment-query";
import { catalogModelErrorText } from "@/core/catalog-text";
import { errorTextFor, priceText } from "@/core/text";
import { useWords } from "@/core/words";
import { fetchModelMatches } from "@/app/api";
import { ErrorNote } from "@/app/ErrorNote";
import { useLoad } from "@/app/use-load";
import { OnlinePriceLine } from "./OnlinePriceLine";

interface ModelMatchesProps {
  modelId: number;
  // The address of the catalogue with another model's card open; absent outside the catalogue (the search's panel)
  hrefOf?: (modelId: number) => string;
}

const LINK = "inline-flex min-h-touch items-center text-primary underline-offset-4 hover:underline";

// The competitor's product in our catalogue: in the catalogue its card opens in place; the search's panel takes no
// router link (search/ResultCard.tsx), so there it opens in a tab of its own
function CardLink({ offer, name, hrefOf }: { offer: CompetitorOffer; name: string; hrefOf?: (modelId: number) => string }) {
  const { t } = useTranslation();
  const label = t("catalog.matches.cardOf", { name, source: offer.source.name });
  if (hrefOf) return <Link to={hrefOf(offer.modelId)} className={LINK} aria-label={label}>{t("catalog.matches.card")}</Link>;
  return (
    <a
      className={LINK} href={`${import.meta.env.BASE_URL.replace(/\/$/, "")}${catalogHrefOf(offer.modelId)}`} target="_blank"
      rel="noreferrer" aria-label={label}
    >
      {t("catalog.matches.card")}
    </a>
  );
}

function OfferItem({ offer, hrefOf }: { offer: CompetitorOffer; hrefOf?: (modelId: number) => string }) {
  const words = useWords();
  const { t, format } = words;
  const name = offer.name ?? offer.code;
  // The price with its own terms beside it, never a verdict against the purchase price (decision 2026-11-30)
  const details = [
    offer.price ? priceText(words, offer.price) : t("catalog.matches.noPrice"),
    offer.priceTerms ? t(`catalog.matches.terms.${offer.priceTerms}`) : null,
    offer.collectedAt ? t("catalog.matches.collectedAt", { date: format.date(offer.collectedAt, "date") }) : null,
  ].filter((part) => part !== null);
  return (
    <li className="space-y-0.5">
      <p className="break-words">
        <span className="font-medium">{offer.source.name}</span>
        {": "}
        <span lang="de">{name}</span>
      </p>
      <p className="text-muted-foreground">
        {details.join(" · ")}
        <OnlinePriceLine price={offer.price} />
      </p>
      <p className="flex flex-wrap gap-x-4">
        <CardLink offer={offer} name={name} hrefOf={hrefOf} />
        {offer.pageUrl ? (
          <a
            className={LINK}
            href={offer.pageUrl}
            target="_blank"
            rel="noreferrer"
            referrerPolicy="no-referrer"
            aria-label={t("catalog.matches.pageOf", { name, source: offer.source.name })}
          >
            {t("catalog.matches.page")}
          </a>
        ) : null}
      </p>
    </li>
  );
}

function SupplierItem({ model, hrefOf }: { model: MatchedModel; hrefOf?: (modelId: number) => string }) {
  const label = `${model.source.name} · ${model.code}${model.name ? ` · ${model.name}` : ""}`;
  return (
    <li className="break-words">
      {hrefOf ? (
        <Link to={hrefOf(model.modelId)} className={LINK}>
          {label}
        </Link>
      ) : label}
    </li>
  );
}

// The products matched by code or EAN with the model (stage 8): a supplier's model shows the competitors that sell it, a
// competitor's product the suppliers' models it is. Read apart from the card, so a failure here leaves the card whole;
// nothing is drawn for a model with no match.
export function ModelMatches({ modelId, hrefOf }: ModelMatchesProps) {
  const { t } = useTranslation();
  const load = useCallback((signal: AbortSignal) => fetchModelMatches(modelId, signal), [modelId]);
  const { state, reload } = useLoad(load);
  if (state.kind === "loading") return <p className="text-sm text-muted-foreground">{t("catalog.matches.loading")}</p>;
  if (state.kind === "error") {
    const failed = errorTextFor(state.error, catalogModelErrorText);
    return (
      <ErrorNote error={{ ...failed, message: (each) => `${each.t("catalog.matches.failed")} ${failed.message(each)}` }}>
        <Button variant="outline" size="sm" className="relative touch-target" onClick={reload}>{t("common.retry")}</Button>
      </ErrorNote>
    );
  }
  const { competitors, suppliers } = state.value;
  return (
    <>
      {competitors.length ? (
        <section className="space-y-2">
          <h3 className="font-medium">{t("catalog.matches.competitors")}</h3>
          <p className="text-sm text-muted-foreground">{t("catalog.matches.competitorsHint")}</p>
          <ul className="space-y-3 text-sm">
            {competitors.map((offer) => <OfferItem key={offer.modelId} offer={offer} hrefOf={hrefOf} />)}
          </ul>
        </section>
      ) : null}
      {suppliers.length ? (
        <section className="space-y-2">
          <h3 className="font-medium">{t("catalog.matches.suppliers")}</h3>
          <p className="text-sm text-muted-foreground">{t("catalog.matches.suppliersHint")}</p>
          <ul className="text-sm">
            {suppliers.map((model) => <SupplierItem key={model.modelId} model={model} hrefOf={hrefOf} />)}
          </ul>
        </section>
      ) : null}
    </>
  );
}
