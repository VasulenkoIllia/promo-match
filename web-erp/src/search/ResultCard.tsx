import { memo, type ReactNode, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { type GalleryPhoto, PhotoGallery } from "@/components/erp/photo-gallery";
import { ProductCard, ProductVariants } from "@/components/erp/product-grid";
import { Badge } from "@/components/ui/badge";
import { useFormat } from "@/lib/format";
import { ACTION_ICONS } from "@/lib/icons";
import type { ConditionKey, ConditionMatch, ConfidenceLevel, Grade, ModelLink, SearchResult } from "@/core/api";
import { askedMatches, type CardMatch, categoryLine, photoSrc, variantSummary } from "@/core/format";
import { conditionText, confidenceText, matchedCodeText, offerText, stockText } from "@/core/text";
import { useWords } from "@/core/words";
import { CompetitorBadge } from "@/catalog/CatalogItemCard";
import { ModelMatches } from "@/catalog/ModelMatches";
import { AddToComparison } from "@/comparisons/AddToComparison";
import { ModelLinks } from "./ModelLinks";
import { CardPrices } from "./PriceLadder";
import { ResultGrade } from "./ResultGrade";
import { variantColumns } from "./variant-columns";

// Colours named in the card before the rest are counted
const SHOWN_COLORS = 4;

type BadgeVariant = "success" | "warning" | "destructive" | "secondary";
// A mark wraps in a narrow card rather than lose its end
const WRAP = "h-auto whitespace-normal";

// Every mark says its word: the colour only repeats it
const MATCH_BADGES: Record<CardMatch, BadgeVariant> = { fits: "success", near: "warning", unknown: "secondary", against: "destructive" };
const CONFIDENCE_BADGES: Record<ConfidenceLevel, BadgeVariant> = { high: "success", medium: "warning", low: "secondary" };

const SupplierPageIcon = ACTION_ICONS.external;

// The colour of the variant a SKU named, to compare with what the buyer asked for; a model's code names no colour
function matchedColor({ matchedCode, variants }: SearchResult): string | null {
  const sku = matchedCode?.toLowerCase();
  return variants.find((variant) => variant.sku.toLowerCase() === sku)?.color ?? null;
}

// The reduced copy on this server first, then the supplier's link (through this server where it needs to be)
function galleryPhotos(result: SearchResult): GalleryPhoto[] {
  return result.photos.map((photo) => ({
    key: String(photo.id ?? photo.url),
    sources: [photo.thumbUrl, photoSrc(photo.url)],
    href: photoSrc(photo.urlLarge ?? photo.url),
  }));
}

// A named group of badges, as the old screen's card had them: a reader hears what the badges are of
function BadgeGroup({ label, children }: { label: string; children: ReactNode }) {
  return <span role="group" aria-label={label} className="flex flex-wrap gap-1">{children}</span>;
}

function ConditionBadges({ match, near }: { match: ConditionMatch; near: readonly ConditionKey[] | undefined }) {
  const words = useWords();
  const asked = askedMatches(match, near);
  if (!asked.length) return null;
  return (
    <BadgeGroup label={words.t("results.conditions")}>
      {asked.map(({ key, value }) => (
        <Badge key={key} variant={MATCH_BADGES[value]} className={WRAP}>{conditionText(words, key, value)}</Badge>
      ))}
    </BadgeGroup>
  );
}

function RankBadge({ rank }: { rank: number }) {
  const { t } = useTranslation();
  return (
    <Badge variant="secondary" title={t("results.rankHint")}>
      <span className="sr-only">{t("results.rankHint")}: </span>{rank}
    </Badge>
  );
}

// Of a competitor's prices: the terms they hold and when its page was seen, beside the suppliers' purchase prices and
// never a verdict (decision 2026-11-30); null for a supplier's model
function useCompetitorTerms(result: SearchResult): string | null {
  const { t } = useTranslation();
  const format = useFormat();
  if (result.source.kind !== "competitor") return null;
  const parts = [
    result.priceTerms ? t(`catalog.matches.terms.${result.priceTerms}`) : null,
    result.collectedAt ? t("catalog.matches.collectedAt", { date: format.date(result.collectedAt, "date") }) : null,
  ].filter((part) => part !== null);
  return parts.length ? parts.join(" · ") : null;
}

// Supplier and code on one line, the supplier's page behind an icon: in a narrow card the words took a second line. A
// long supplier name is cut, the code never is. A competitor's page is its own.
function Eyebrow({ result, name }: { result: SearchResult; name: string }) {
  const { t } = useTranslation();
  const isCompetitor = result.source.kind === "competitor";
  return (
    <div className="flex min-w-0 items-center">
      <span className="truncate">{result.source.name}</span>
      {/* pre: a flex item drops its leading space, and the line would read «Makito· 22160» */}
      <span className="shrink-0 whitespace-pre">{` · ${result.code}`}</span>
      {result.pageUrl ? (
        <a
          className="relative ml-2 inline-flex shrink-0 touch-target rounded-sm text-primary outline-none focus-visible:ring-2 focus-visible:ring-ring"
          href={result.pageUrl}
          target="_blank"
          rel="noreferrer"
          aria-label={isCompetitor ? t("catalog.model.competitorPageOf", { name }) : t("results.supplierPageOf", { name })}
          title={isCompetitor ? t("catalog.model.competitorPage") : t("results.supplierPage")}
        >
          <SupplierPageIcon aria-hidden className="size-3.5" />
        </a>
      ) : null}
    </div>
  );
}

export interface CardItem {
  // With a run size, its variants' prices are already the run size's (core/quantity-price.ts)
  result: SearchResult;
  grade: Grade | null;
  links: ModelLink[];
  // The run size above the results; undefined: none
  quantity: number | undefined;
}

interface ResultCardProps extends CardItem {
  onGrade: (result: SearchResult, grade: Grade | null) => Promise<void>;
}

// One model the search found, on the kit's card. Memoized: the grid gives a card a new item whenever a grade or a mark
// changes anywhere, and only the card whose grade or links changed draws again (every card when the run size changes)
export const ResultCard = memo(function ResultCard({ result, grade, links, quantity, onGrade }: ResultCardProps) {
  const words = useWords();
  const { t } = words;
  const columns = useMemo(() => variantColumns(words, quantity), [words, quantity]);
  const name = result.name ?? result.code;
  const summary = variantSummary(result.variants);
  const category = categoryLine(result.category);
  const hiddenColors = summary.colors.length - SHOWN_COLORS;
  const isCompetitor = result.source.kind === "competitor";
  const competitorTerms = useCompetitorTerms(result);
  const variantsLine = [
    t("results.variants", { count: summary.count }),
    summary.colors.length ? `: ${summary.colors.slice(0, SHOWN_COLORS).join(", ")}` : "",
    hiddenColors > 0 ? `, ${t("results.moreColors", { count: hiddenColors })}` : "",
  ].join("");
  return (
    <ProductCard
      title={result.name ?? t("results.noName")}
      photo={
        // Suppliers' photos sit on white: a white tile in the dark theme too, a wider frame keeps the card lower, the
        // thumbnails a size easier to tell apart (owner's choice 2026-11-29)
        // Keyed by the first photo: the gallery keeps the thumbnail picked by its place, and an order that puts a colour
        // first shows that colour's photo first (core/sort.ts, withOrderPhoto) rather than what now stands there
        <PhotoGallery
          key={result.photos[0]?.url}
          photos={galleryPhotos(result)}
          name={name}
          badge={<RankBadge rank={result.rank} />}
          surface="white"
          aspect="4/3"
          thumbSize="lg"
        />
      }
      eyebrow={<Eyebrow result={result} name={name} />}
      description={
        <>
          {result.matchedCode
            ? <p className="text-foreground">{matchedCodeText(words, result.matchedCode, matchedColor(result), result.matchedCodeModels)}</p>
            : null}
          {category ? <p lang={result.categoryLanguage} className="truncate" title={category}>{category}</p> : null}
          <p>{summary.stock === null ? t("results.noStock") : stockText(words, summary.stock, summary.hasUnknownStock)}</p>
          {competitorTerms ? <p>{competitorTerms}</p> : null}
        </>
      }
      prices={<CardPrices prices={summary.prices} variants={result.variants} quantity={quantity} />}
      badges={
        isCompetitor || result.confidence || result.conditionMatch || summary.offers.length ? (
          <>
            {isCompetitor ? <CompetitorBadge /> : null}
            {result.confidence ? (
              <Badge variant={CONFIDENCE_BADGES[result.confidence.level]} className={WRAP}>
                {confidenceText(words, result.confidence.percent, result.confidence.level)}
              </Badge>
            ) : null}
            {summary.offers.length ? (
              <BadgeGroup label={t("results.offers")}>
                {summary.offers.map((offer) => (
                  <Badge key={offer.kind} variant="warning" className={WRAP}>{offerText(words, offer.kind, offer.isPartial)}</Badge>
                ))}
              </BadgeGroup>
            ) : null}
            {result.conditionMatch ? <ConditionBadges match={result.conditionMatch} near={result.nearConditions} /> : null}
          </>
        ) : null
      }
      variants={
        result.variants.length ? (
          // In the side panel: an open table inside the card took two columns and stretched the row (2026-11-29)
          <ProductVariants
            display="sheet"
            summary={variantsLine}
            title={name}
            description={`${result.source.name} · ${result.code} · ${t("results.variants", { count: result.variants.length })}`}
            columns={columns}
            rows={result.variants}
            getRowId={(variant) => variant.sku}
            label={t("results.variantsOf", { name })}
          >
            {/* The competitors that sell this model, by the code or EAN on their pages or by hand (stage 8). No router links here:
                the kit closes the panel only on popstate and hashchange, and the search stays mounted under other pages. The
                search finds what is on sale alone */}
            <ModelMatches model={{ modelId: result.modelId, name, kind: result.source.kind, isActive: true }} />
          </ProductVariants>
        ) : null
      }
      actions={
        <>
          <ResultGrade modelName={name} grade={grade} onChange={(next) => onGrade(result, next)} />
          <ModelLinks modelId={result.modelId} modelName={name} links={links} />
          <AddToComparison modelId={result.modelId} modelName={name} />
        </>
      }
    />
  );
});
