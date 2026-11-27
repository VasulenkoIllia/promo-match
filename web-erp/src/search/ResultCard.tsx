import { memo, type ReactNode } from "react";
import { type GalleryPhoto, PhotoGallery } from "@/components/erp/photo-gallery";
import { ProductCard, ProductVariants, type VariantColumn } from "@/components/erp/product-grid";
import { Badge } from "@/components/ui/badge";
import type { ConditionMatch, ConfidenceLevel, Grade, Match, ModelLink, ResultVariant, SearchResult } from "@/core/api";
import { askedMatches, photoSrc, variantSummary } from "@/core/format";
import { formatNumber, priceSpanText, priceText, text } from "@/core/text";
import { ModelLinks } from "./ModelLinks";
import { ResultGrade } from "./ResultGrade";

// Colours named in the card before the rest are counted
const SHOWN_COLORS = 4;

type BadgeVariant = "success" | "warning" | "destructive" | "secondary";
// A mark wraps in a narrow card rather than lose its end
const WRAP = "h-auto whitespace-normal";

// Every mark says its word: the colour only repeats it
const MATCH_BADGES: Record<Match, BadgeVariant> = { fits: "success", unknown: "secondary", against: "destructive" };
const CONFIDENCE_BADGES: Record<ConfidenceLevel, BadgeVariant> = { high: "success", medium: "warning", low: "secondary" };

const table = text.results.table;
// Sizes, arrivals and the supplier's offers are often empty for a whole model (mugs, pens): the kit leaves out a column
// empty in every row, so the table fits the card
const VARIANT_COLUMNS: VariantColumn<ResultVariant>[] = [
  { id: "sku", header: table.sku, value: (variant) => variant.sku, keep: true },
  { id: "color", header: table.color, value: (variant) => variant.color ?? "", keep: true },
  { id: "size", header: table.size, value: (variant) => variant.size ?? "" },
  {
    id: "stock", header: table.stock, numeric: true, keep: true,
    value: (variant) => (variant.inStock === null ? text.results.unknown : formatNumber(variant.inStock)),
  },
  {
    id: "arrival", header: table.arrival,
    value: (variant) => (variant.nextArrival ? text.results.arrival(variant.nextArrival.date, variant.nextArrival.quantity) : ""),
  },
  { id: "price", header: table.price, numeric: true, keep: true, value: (variant) => (variant.price ? priceText(variant.price) : "") },
  { id: "offer", header: table.offer, value: (variant) => (variant.offer ? text.results.offerName(variant.offer) : "") },
];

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

export interface CardItem {
  result: SearchResult;
  grade: Grade | null;
  links: ModelLink[];
}

interface ResultCardProps extends CardItem {
  onGrade: (result: SearchResult, grade: Grade | null) => Promise<void>;
}

// One model the search found, as the old screen's card showed it, on the kit's card. Memoized: the grid gives a card a
// new item whenever a grade or a mark changes anywhere, and only the card whose grade or links changed draws again
export const ResultCard = memo(function ResultCard({ result, grade, links, onGrade }: ResultCardProps) {
  const name = result.name ?? result.code;
  const summary = variantSummary(result.variants);
  const hiddenColors = summary.colors.length - SHOWN_COLORS;
  const variantsLine = [
    text.results.variants(summary.count),
    summary.colors.length ? `: ${summary.colors.slice(0, SHOWN_COLORS).join(", ")}` : "",
    hiddenColors > 0 ? `, ${text.results.moreColors(hiddenColors)}` : "",
  ].join("");
  return (
    <ProductCard
      title={result.name ?? text.results.noName}
      photo={<PhotoGallery photos={galleryPhotos(result)} name={name} badge={<RankBadge rank={result.rank} />} />}
      eyebrow={
        <div className="flex flex-wrap items-center gap-x-2">
          <span>{result.source.name} · {result.code}</span>
          {result.pageUrl ? (
            <a
              className="text-primary underline-offset-4 hover:underline"
              href={result.pageUrl}
              target="_blank"
              rel="noreferrer"
              aria-label={text.results.supplierPageOf(name)}
            >
              {text.results.supplierPage}
            </a>
          ) : null}
        </div>
      }
      description={
        <>
          {result.matchedCode
            ? <p className="text-foreground">{text.results.matchedCode(result.matchedCode, matchedColor(result), result.matchedCodeModels)}</p>
            : null}
          {result.category.length > 0 ? <p lang="en">{result.category.join(" > ")}</p> : null}
          <p>{summary.stock === null ? text.results.noStock : text.results.stock(summary.stock, summary.hasUnknownStock)}</p>
        </>
      }
      prices={summary.prices.length ? summary.prices.map(priceSpanText).join("; ") : text.results.noPrice}
      badges={
        result.confidence || result.conditionMatch || summary.offers.length ? (
          <>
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
        <ProductVariants
          summary={variantsLine}
          columns={VARIANT_COLUMNS}
          rows={result.variants}
          getRowId={(variant) => variant.sku}
          label={text.results.variants(summary.count)}
        />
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
