import { Button } from "@/components/ui/button";
import type { FeatureCheck, QueryParse } from "@/core/api";
import type { SharedCategoryEntry } from "@/core/format";
import { colorName, featureCheckText, materialName, parseFailureText, suggestedPriceText } from "@/core/text";
import { useWords } from "@/core/words";

const NOTE_CLASS = "space-y-2 rounded-md border bg-muted/50 p-3 text-sm";

interface QueryParseNoteProps {
  parse: QueryParse;
  categories: Map<string, SharedCategoryEntry>;
  // The shared categories of the search shown
  appliedCategories: string[];
  // A code named a model: words with no product beside it went into no list
  hasCodeHit: boolean;
  isPending: boolean;
  // The photo or the text changed since the search: its suggestions are no longer about the form
  isStale: boolean;
  // Adds the shared category to the filters and searches again (decision of the owner 2026-10-30)
  onApplyCategory: (code: string) => void;
}

interface Suggestion {
  key: string;
  name: string;
  isApplied: boolean;
  canApply: boolean;
  hint: string;
  onApply: () => void;
}

function Suggestions({ label, items }: { label: string; items: Suggestion[] }) {
  const words = useWords();
  if (!items.length) return null;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span>{label}</span>
      {items.map((item) => (
        <Button
          key={item.key}
          type="button"
          variant="outline"
          size="sm"
          disabled={!item.canApply}
          // The focus stays on the suggestion pressed while the search it starts runs, and once it is applied
          focusableWhenDisabled
          title={item.canApply ? item.hint : undefined}
          onClick={item.onApply}
        >
          {item.isApplied ? `${item.name}, ${words.t("parse.applied")}` : `+ ${item.name}`}
        </Button>
      ))}
    </div>
  );
}

// How Claude read the text: the English that went into the search and the filters it suggests. Colours have no filter yet
// and are shown for information, as is a price no condition takes: in another currency, or of several products. What it
// asks the catalogue to confirm is in ExactConditions.tsx for one product; of several, the materials are named here.
export function QueryParseNote({ parse, categories, appliedCategories, hasCodeHit, isPending, isStale, onApplyCategory }: QueryParseNoteProps) {
  const words = useWords();
  const { t } = words;
  if (parse.status === "unavailable") {
    return <p className={NOTE_CLASS}>{t("parse.unavailable", { reason: parseFailureText(words, parse.reason) })}</p>;
  }

  const { sharedCategories, colors, materials, price } = parse.suggestedFilters;
  const isOneProduct = parse.conditions.length === 1;
  const isPriceAsked = parse.conditions.some(({ priceEur }) => priceEur);
  const other = [
    ...colors.map((group) => colorName(words, group)),
    ...(isOneProduct ? [] : materials.map((code) => t("parse.material", { name: materialName(words, code) }))),
    ...(price && !isPriceAsked ? [suggestedPriceText(words, price)] : []),
  ].filter(Boolean);
  const categoryItems = sharedCategories.map((code) => {
    const category = categories.get(code);
    const name = category?.name ?? code;
    const isApplied = appliedCategories.includes(code);
    // A code the list no longer has, or one without models, would only fail the search or empty it
    const canApply = !isApplied && !isPending && !isStale && Boolean(category?.models);
    return { key: code, name, isApplied, canApply, hint: t("parse.applyCategory", { name }), onApply: () => onApplyCategory(code) };
  });
  return (
    <div className={NOTE_CLASS}>
      {parse.englishText === null ? (
        <p>{hasCodeHit ? t("parse.codeOnly") : t("parse.noProduct")}</p>
      ) : (
        <p>{t("parse.english")} <q lang="en">{parse.englishText}</q></p>
      )}
      <Suggestions label={t("parse.categories")} items={categoryItems} />
      {categoryItems.length > 0 && isStale
        ? <p className="text-muted-foreground">{t("parse.stale")}</p> : null}
      {other.length > 0 ? <p className="text-muted-foreground">{t("parse.other")} {other.join(", ")}.</p> : null}
    </div>
  );
}

// Claude's check of the features of the first results («Перевіряти ознаки через Claude»), told beside its reading
export function FeatureCheckNote({ checks }: { checks: FeatureCheck[] }) {
  const words = useWords();
  const line = featureCheckText(words, checks);
  return line ? <p className={NOTE_CLASS}>{line}</p> : null;
}
