import { Button } from "@/components/ui/button";
import type { FactFilters, FeatureCheck, QueryParse } from "@web/api";
import { factChoices, isFactApplied, type SharedCategoryEntry } from "@web/format";
import { colorName, factText, featureCheckText, materialName, suggestedPriceText, text } from "@web/text";

const NOTE_CLASS = "space-y-2 rounded-md border bg-muted/50 p-3 text-sm";

interface QueryParseNoteProps {
  parse: QueryParse;
  categories: Map<string, SharedCategoryEntry>;
  // The shared categories of the search shown
  appliedCategories: string[];
  appliedFacts: FactFilters;
  // A code named a model: words with no product beside it went into no list
  hasCodeHit: boolean;
  isPending: boolean;
  // The photo or the text changed since the search: its suggestions are no longer about the form
  isStale: boolean;
  // Adds the shared category to the filters and searches again (decision of the owner 2026-10-30)
  onApplyCategory: (code: string) => void;
  // Adds a hard filter by what the query asks of the product, and searches again
  onApplyFact: (facts: FactFilters) => void;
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
          {item.isApplied ? `${item.name}, ${text.parse.applied}` : `+ ${item.name}`}
        </Button>
      ))}
    </div>
  );
}

// How Claude read the text (web/src/QueryParseNote.tsx): the English that went into the search and the filters it
// suggests. Colours and price have no filter yet and are shown for information. A query of several products gets no
// fact filters: one would hide the others.
export function QueryParseNote({ parse, categories, appliedCategories, appliedFacts, hasCodeHit, isPending, isStale,
  onApplyCategory, onApplyFact }: QueryParseNoteProps) {
  if (parse.status === "unavailable") return <p className={NOTE_CLASS}>{text.parse.unavailable(parse.reason)}</p>;

  const { sharedCategories, colors, materials, price } = parse.suggestedFilters;
  const [only] = parse.conditions.length === 1 ? parse.conditions : [];
  const choices = only ? factChoices(only) : [];
  const other = [
    ...colors.map(colorName),
    ...(only ? [] : materials.map((code) => text.parse.material(materialName(code)))),
    ...(price ? [suggestedPriceText(price)] : []),
  ].filter(Boolean);
  const categoryItems = sharedCategories.map((code) => {
    const category = categories.get(code);
    const name = category?.name ?? code;
    const isApplied = appliedCategories.includes(code);
    // A code the list no longer has, or one without models, would only fail the search or empty it
    const canApply = !isApplied && !isPending && !isStale && Boolean(category?.models);
    return { key: code, name, isApplied, canApply, hint: text.parse.applyCategory(name), onApply: () => onApplyCategory(code) };
  });
  const factItems = choices.map((choice) => {
    const name = factText(choice);
    const isApplied = isFactApplied(appliedFacts, choice);
    return {
      key: name, name, isApplied, canApply: !isApplied && !isPending && !isStale, hint: text.parse.applyFact(name),
      onApply: () => onApplyFact(choice),
    };
  });
  return (
    <div className={NOTE_CLASS}>
      {parse.englishText === null ? (
        <p>{hasCodeHit ? text.parse.codeOnly : text.parse.noProduct}</p>
      ) : (
        <p>{text.parse.english} <q lang="en">{parse.englishText}</q></p>
      )}
      <Suggestions label={text.parse.categories} items={categoryItems} />
      <Suggestions label={text.parse.facts} items={factItems} />
      {(categoryItems.length > 0 || factItems.length > 0) && isStale
        ? <p className="text-muted-foreground">{text.parse.stale}</p> : null}
      {other.length > 0 ? <p className="text-muted-foreground">{text.parse.other} {other.join(", ")}.</p> : null}
    </div>
  );
}

// Claude's check of the features of the first results («Перевіряти ознаки через Claude»), told beside its reading
export function FeatureCheckNote({ checks }: { checks: FeatureCheck[] }) {
  const line = featureCheckText(checks);
  return line ? <p className={NOTE_CLASS}>{line}</p> : null;
}
