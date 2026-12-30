import { type ReactNode, useId, useRef } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { SourceKind } from "@/core/api";
import type { CompetitorOffer, MatchedModel, ModelMatches as Matches, PairedModel } from "@/core/catalog-api";
import { catalogModelErrorText } from "@/core/catalog-text";
import { errorTextFor, priceText } from "@/core/text";
import { useWords } from "@/core/words";
import { announce } from "@/lib/announce";
import { ErrorNote } from "@/app/ErrorNote";
import { AddPair } from "./AddPair";
import { cardUrlOf } from "./model-link";
import { OnlinePriceLine } from "./OnlinePriceLine";
import { type OtherModel, type Pairs, usePairs } from "./use-pairs";

type HrefOf = (modelId: number) => string;

const LINK = "inline-flex min-h-touch items-center text-primary underline-offset-4 hover:underline";

const nameOf = ({ name, code }: OtherModel) => name ?? code;
// Two products of one source may have one name, and a press changes the pair for everyone
const aboutOf = (other: OtherModel) => ({ name: nameOf(other), source: other.source.name, code: other.code });

// The competitor's product in our catalogue: in the catalogue its card opens in place; the search's panel takes no
// router link (search/ResultCard.tsx), so there it opens in a tab of its own
function CardLink({ offer, name, hrefOf }: { offer: CompetitorOffer; name: string; hrefOf?: HrefOf }) {
  const { t } = useTranslation();
  const label = t("catalog.matches.cardOf", { name, source: offer.source.name });
  if (hrefOf) return <Link to={hrefOf(offer.modelId)} className={LINK} aria-label={label}>{t("catalog.matches.card")}</Link>;
  return (
    <a className={LINK} href={cardUrlOf(offer.modelId)} target="_blank" rel="noreferrer" aria-label={label}>
      {t("catalog.matches.card")}
    </a>
  );
}

// A word on a pair in one press: it can be taken back in the same place, so nothing asks twice
function WordButton({ label, name, pairs, onPress }: {
  label: string;
  // The label with the product's name and code, as each row has the same button
  name: string;
  pairs: Pairs;
  onPress: (place: string) => void;
}) {
  const place = useId();
  return (
    <>
      <Button type="button" variant="outline" size="sm" className="relative touch-target" disabled={pairs.isPending}
        focusableWhenDisabled aria-label={name} onClick={() => onPress(place)}>
        {label}
      </Button>
      {pairs.failure?.place === place ? <div className="w-full"><ErrorNote error={pairs.failure.error} /></div> : null}
    </>
  );
}

function ManualBadge({ model }: { model: PairedModel }) {
  const { t } = useTranslation();
  return model.isManual ? <Badge variant="info">{t("catalog.matches.manual")}</Badge> : null;
}

// action: what takes the pair off
function OfferItem({ offer, hrefOf, action }: { offer: CompetitorOffer; hrefOf?: HrefOf; action: ReactNode }) {
  const words = useWords();
  const { t, format } = words;
  const name = nameOf(offer);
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
        <span lang="de">{name}</span> <ManualBadge model={offer} />
      </p>
      <p className="text-muted-foreground">
        {details.join(" · ")}
        <OnlinePriceLine price={offer.price} />
      </p>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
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
        {action}
      </div>
    </li>
  );
}

function SupplierItem({ model, hrefOf, action }: { model: PairedModel; hrefOf?: HrefOf; action: ReactNode }) {
  const label = `${model.source.name} · ${model.code}${model.name ? ` · ${model.name}` : ""}`;
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-1">
      <p className="min-w-0 break-words">
        {hrefOf ? (
          <Link to={hrefOf(model.modelId)} className={LINK}>
            {label}
          </Link>
        ) : label}{" "}
        <ManualBadge model={model} />
      </p>
      {action}
    </li>
  );
}

// What people said is not the same product: a colleague's mistake stays in sight, and is taken back here
function RemovedPairs({ removed, pairs, canPutBack, onPutBack }: {
  removed: MatchedModel[];
  pairs: Pairs;
  canPutBack: boolean;
  onPutBack: (other: OtherModel, place: string) => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="space-y-2 text-sm">
      <h4 className="font-medium">{t("catalog.matches.removed")}</h4>
      <p className="text-muted-foreground">{t("catalog.matches.removedHint")}</p>
      <ul className="space-y-2">
        {removed.map((model) => (
          <li key={model.modelId} className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <p className="min-w-0 break-words">{model.source.name} · {model.code}{model.name ? ` · ${model.name}` : ""}</p>
            {canPutBack ? (
              <WordButton pairs={pairs} label={t("catalog.matches.putBack")} name={t("catalog.matches.putBackOf", aboutOf(model))}
                onPress={(place) => onPutBack(model, place)} />
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  );
}

interface CardProduct {
  modelId: number;
  name: string;
  kind: SourceKind;
  // One off sale is not paired, and its pairs show nowhere
  isActive: boolean;
}

interface ModelMatchesProps {
  model: CardProduct;
  // The address of the catalogue with another model's card open; absent outside the catalogue (the search's panel)
  hrefOf?: HrefOf;
  // The card was opened to put a pair by hand
  isPairing?: boolean;
  // A pair was put or taken off
  onPaired?: () => void;
}

function MatchesSection({ model, matches, pairs, hrefOf, isPairing = false }: Omit<ModelMatchesProps, "onPaired"> & { matches: Matches; pairs: Pairs }) {
  const { t } = useTranslation();
  const section = useRef<HTMLElement>(null);
  const { competitors, suppliers, removed } = matches;
  const side = model.kind === "supplier" ? "competitors" : "suppliers";
  const shown = side === "competitors" ? competitors : suppliers;

  // The row goes with its button: the focus stays with the section
  const say = async (other: OtherModel, isSame: boolean, place: string) => {
    if (!await pairs.decide(other, isSame, place)) return;
    section.current?.focus();
    announce(t(isSame ? "catalog.matches.added" : "catalog.matches.takenOff", { name: nameOf(other) }));
  };
  const takeOff = (other: OtherModel) => (
    <WordButton pairs={pairs} label={t("catalog.matches.notSame")} name={t("catalog.matches.notSameOf", aboutOf(other))}
      onPress={(place) => void say(other, false, place)} />
  );
  return (
    <section ref={section} tabIndex={-1} aria-label={t(`catalog.matches.${side}`)} className="space-y-3 outline-none">
      <div className="space-y-2">
        <h3 className="font-medium">{t(`catalog.matches.${side}`)}</h3>
        <p className="text-sm text-muted-foreground">{t(shown.length ? `catalog.matches.${side}Hint` : `catalog.matches.${side}None`)}</p>
      </div>
      {shown.length ? (
        <ul className="space-y-3 text-sm">
          {side === "competitors"
            ? competitors.map((offer) => <OfferItem key={offer.modelId} offer={offer} hrefOf={hrefOf} action={takeOff(offer)} />)
            : suppliers.map((each) => <SupplierItem key={each.modelId} model={each} hrefOf={hrefOf} action={takeOff(each)} />)}
        </ul>
      ) : null}
      {model.isActive ? (
        <AddPair modelName={model.name} kind={model.kind} isPairing={isPairing} paired={new Set(shown.map(({ modelId }) => modelId))}
          pairs={pairs} onAdded={(other) => announce(t("catalog.matches.added", { name: nameOf(other) }))} />
      ) : null}
      {removed.length ? (
        <RemovedPairs removed={removed} pairs={pairs} canPutBack={model.isActive} onPutBack={(other, place) => void say(other, true, place)} />
      ) : null}
    </section>
  );
}

// The products matched by code, EAN or hand with the model (stage 8; by hand since 2026-12-30): a supplier's model shows
// the competitors that sell it, a competitor's product the suppliers' models it is. Any of the pairs is taken off here and
// a new one put, for everyone. Read apart from the card, so a failure here leaves the card whole
export function ModelMatches({ model, onPaired, ...rest }: ModelMatchesProps) {
  const { t } = useTranslation();
  const pairs = usePairs(model.modelId, onPaired);
  const { state, reload } = pairs;
  if (state.kind === "loading") return <p className="text-sm text-muted-foreground">{t("catalog.matches.loading")}</p>;
  if (state.kind === "error") {
    const failed = errorTextFor(state.error, catalogModelErrorText);
    return (
      <ErrorNote error={{ ...failed, message: (each) => `${each.t("catalog.matches.failed")} ${failed.message(each)}` }}>
        <Button variant="outline" size="sm" className="relative touch-target" onClick={reload}>{t("common.retry")}</Button>
      </ErrorNote>
    );
  }
  return <MatchesSection model={model} matches={state.value} pairs={pairs} {...rest} />;
}
