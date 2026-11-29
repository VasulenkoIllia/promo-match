import { memo, type ReactNode } from "react";
import { type GalleryPhoto, PhotoGallery } from "@/components/erp/photo-gallery";
import { ProductCard } from "@/components/erp/product-grid";
import { Badge } from "@/components/ui/badge";
import { ACTION_ICONS } from "@/lib/icons";
import type { ConditionMatch, ConfidenceLevel, Grade, Match, ModelLink, SearchResult } from "@/core/api";
import { askedMatches, categoryLine, photoSrc, variantSummary } from "@/core/format";
import { priceSpanText, text } from "@/core/text";
import { ModelLinks } from "./ModelLinks";
import { ResultGrade } from "./ResultGrade";
import { VariantsSheet } from "./VariantsSheet";

// Colours named in the card before the rest are counted
const SHOWN_COLORS = 4;

type BadgeVariant = "success" | "warning" | "destructive" | "secondary";
// A mark wraps in a narrow card rather than lose its end
const WRAP = "h-auto whitespace-normal";

// Every mark says its word: the colour only repeats it
const MATCH_BADGES: Record<Match, BadgeVariant> = { fits: "success", unknown: "secondary", against: "destructive" };
const CONFIDENCE_BADGES: Record<ConfidenceLevel, BadgeVariant> = { high: "success", medium: "warning", low: "secondary" };

// Suppliers' photos sit on white: the gallery stays light in the dark theme too (the kit's data-theme="light"), on the
// card's white rather than the muted grey, so a photo has no box around it; a wider frame keeps the card lower, the
// thumbnails a size easier to tell apart. The selectors lean on the kit's markup (the thumbnails have no data-slot):
// look at the cards after a kit update
const PHOTO_CLASS = [
  "**:data-[slot=photo-gallery-frame]:aspect-4/3 **:data-[slot=photo-gallery-frame]:bg-card",
  "[&_[role=group]>button]:size-14 [&_[role=group]>button]:bg-card",
].join(" ");

const SupplierPageIcon = ACTION_ICONS.link;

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

// Supplier and code on one line, the supplier's page behind an icon: in a narrow card the words took a second line. A
// long supplier name is cut, the code never is
function Eyebrow({ result, name }: { result: SearchResult; name: string }) {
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
          aria-label={text.results.supplierPageOf(name)}
          title={text.results.supplierPage}
        >
          <SupplierPageIcon aria-hidden className="size-3.5" />
        </a>
      ) : null}
    </div>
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

// One model the search found, on the kit's card. Memoized: the grid gives a card a new item whenever a grade or a mark
// changes anywhere, and only the card whose grade or links changed draws again
export const ResultCard = memo(function ResultCard({ result, grade, links, onGrade }: ResultCardProps) {
  const name = result.name ?? result.code;
  const summary = variantSummary(result.variants);
  const category = categoryLine(result.category);
  const hiddenColors = summary.colors.length - SHOWN_COLORS;
  const variantsLine = [
    text.results.variants(summary.count),
    summary.colors.length ? `: ${summary.colors.slice(0, SHOWN_COLORS).join(", ")}` : "",
    hiddenColors > 0 ? `, ${text.results.moreColors(hiddenColors)}` : "",
  ].join("");
  return (
    <ProductCard
      title={result.name ?? text.results.noName}
      photo={
        // Above the eyebrow's link: its 44 px touch zone reaches up into the thumbnails, which keep their own clicks
        <div data-theme="light" className="relative z-1">
          <PhotoGallery photos={galleryPhotos(result)} name={name} badge={<RankBadge rank={result.rank} />} className={PHOTO_CLASS} />
        </div>
      }
      eyebrow={<Eyebrow result={result} name={name} />}
      description={
        <>
          {result.matchedCode
            ? <p className="text-foreground">{text.results.matchedCode(result.matchedCode, matchedColor(result), result.matchedCodeModels)}</p>
            : null}
          {category ? <p lang="en" className="truncate" title={category}>{category}</p> : null}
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
      variants={result.variants.length ? <VariantsSheet result={result} name={name} summary={variantsLine} /> : null}
      actions={
        <>
          <ResultGrade modelName={name} grade={grade} onChange={(next) => onGrade(result, next)} />
          <ModelLinks modelId={result.modelId} modelName={name} links={links} />
        </>
      }
    />
  );
});
