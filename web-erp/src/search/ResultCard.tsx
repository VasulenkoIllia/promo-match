import { memo, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { type GalleryPhoto, PhotoGallery } from "@/components/erp/photo-gallery";
import { ProductCard, ProductVariants } from "@/components/erp/product-grid";
import { Badge } from "@/components/ui/badge";
import { useFormat } from "@/lib/format";
import { ACTION_ICONS } from "@/lib/icons";
import type { ConditionMatch, ConfidenceLevel, Grade, Match, ModelLink, SearchResult } from "@/core/api";
import { askedMatches, categoryLine, photoSrc, variantSummary } from "@/core/format";
import { priceSpanText, text } from "@/core/text";
import { CompetitorBadge, textLang } from "@/catalog/CatalogItemCard";
import { ModelMatches } from "@/catalog/ModelMatches";
import { ModelLinks } from "./ModelLinks";
import { ResultGrade } from "./ResultGrade";
import { VARIANT_COLUMNS, variantColumns } from "./variant-columns";

// Colours named in the card before the rest are counted
const SHOWN_COLORS = 4;

type BadgeVariant = "success" | "warning" | "destructive" | "secondary";
// A mark wraps in a narrow card rather than lose its end
const WRAP = "h-auto whitespace-normal";

// Every mark says its word: the colour only repeats it
const MATCH_BADGES: Record<Match, BadgeVariant> = { fits: "success", unknown: "secondary", against: "destructive" };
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

function ConditionBadges({ match }: { match: ConditionMatch }) {
  const asked = askedMatches(match);
  if (!asked.length) return null;
  return (
    <BadgeGroup label={text.results.conditions}>
      {asked.map(({ key, value }) => (
        <Badge key={key} variant={MATCH_BADGES[value]} className={WRAP}>{text.results.condition(key, value)}</Badge>
      ))}
    </BadgeGroup>
  );
}

function RankBadge({ rank }: { rank: number }) {
  return (
    <Badge variant="secondary" title={text.results.rankHint}>
      <span className="sr-only">{text.results.rankHint}: </span>{rank}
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
          aria-label={isCompetitor ? t("catalog.model.competitorPageOf", { name }) : text.results.supplierPageOf(name)}
          title={isCompetitor ? t("catalog.model.competitorPage") : text.results.supplierPage}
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
  const name = result.name ?? result.code;
  const summary = variantSummary(result.variants);
  const category = categoryLine(result.category);
  const hiddenColors = summary.colors.length - SHOWN_COLORS;
  const isCompetitor = result.source.kind === "competitor";
  const competitorTerms = useCompetitorTerms(result);
  const variantsLine = [
    text.results.variants(summary.count),
    summary.colors.length ? `: ${summary.colors.slice(0, SHOWN_COLORS).join(", ")}` : "",
    hiddenColors > 0 ? `, ${text.results.moreColors(hiddenColors)}` : "",
  ].join("");
  return (
    <ProductCard
      title={result.name ?? text.results.noName}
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
            ? <p className="text-foreground">{text.results.matchedCode(result.matchedCode, matchedColor(result), result.matchedCodeModels)}</p>
            : null}
          {category ? <p lang={textLang(result.source)} className="truncate" title={category}>{category}</p> : null}
          <p>{summary.stock === null ? text.results.noStock : text.results.stock(summary.stock, summary.hasUnknownStock)}</p>
          {competitorTerms ? <p>{competitorTerms}</p> : null}
        </>
      }
      prices={summary.prices.length ? summary.prices.map((span) => priceSpanText(span, quantity)).join("; ") : text.results.noPrice}
      badges={
        isCompetitor || result.confidence || result.conditionMatch || summary.offers.length ? (
          <>
            {isCompetitor ? <CompetitorBadge /> : null}
            {result.confidence ? (
              <Badge variant={CONFIDENCE_BADGES[result.confidence.level]} className={WRAP}>
                {text.results.confidence(result.confidence.percent, result.confidence.level)}
              </Badge>
            ) : null}
            {summary.offers.length ? (
              <BadgeGroup label={text.results.offers}>
                {summary.offers.map((offer) => (
                  <Badge key={offer.kind} variant="warning" className={WRAP}>{text.results.offer(offer.kind, offer.isPartial)}</Badge>
                ))}
              </BadgeGroup>
            ) : null}
            {result.conditionMatch ? <ConditionBadges match={result.conditionMatch} /> : null}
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
            description={`${result.source.name} · ${result.code} · ${text.results.variants(result.variants.length)}`}
            columns={quantity === undefined ? VARIANT_COLUMNS : variantColumns(quantity)}
            rows={result.variants}
            getRowId={(variant) => variant.sku}
            label={text.results.variantsOf(name)}
          >
            {/* The competitors that sell this model, by the code on their pages (stage 8). No router links here: the kit
                closes the panel only on popstate and hashchange, and the search stays mounted under other pages */}
            <ModelMatches modelId={result.modelId} />
          </ProductVariants>
        ) : null
      }
      actions={
        <>
          <ResultGrade modelName={name} grade={grade} onChange={(next) => onGrade(result, next)} />
          <ModelLinks modelId={result.modelId} modelName={name} links={links} />
        </>
      }
    />
  );
});
