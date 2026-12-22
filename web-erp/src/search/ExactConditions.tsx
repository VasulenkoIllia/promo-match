import { useEffect, useId } from "react";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldLabel, FieldLegend, FieldSet } from "@/components/ui/field";
import { announce } from "@/lib/announce";
import type { ConditionKey } from "@/core/api";
import { conditionName } from "@/core/condition-text";
import { useWords } from "@/core/words";
import { type AskedSearch, exactIssueOf, namedConditions, tickedKeys } from "@/app/exact-conditions";
import type { ShownSearch } from "@/app/search-form";

interface ExactConditionsProps {
  shown: ShownSearch<unknown>;
  // The form asks for exact matches now: why they hold nothing in the results shown is said for the switch as it stands
  isAsked: boolean;
  running: AskedSearch | null;
  isPending: boolean;
  // The photos or the text changed since the search: its conditions are no longer about the form
  isStale: boolean;
  // held: the conditions ticked before the press
  onTick: (key: ConditionKey, isTicked: boolean, held: ConditionKey[]) => void;
}

// The conditions the query's text names, each a tick with how many products the catalogue confirms it for (owner's
// decision 2026-12-22): the ticked ones hold the results, and a press searches again at once. Then what the numbers
// leave unsaid: how many confirm them together and how many are left out only for want of data; and, for exact matches
// asked of a text without conditions, why they hold nothing.
export function ExactConditions({ shown, isAsked, running, isPending, isStale, onTick }: ExactConditionsProps) {
  const words = useWords();
  const { t } = words;
  const id = useId();
  const { exact, queryParse } = shown.response;
  const [product] = queryParse?.status === "ok" ? queryParse.conditions : [];
  const conditions = product ? namedConditions(shown.response) : [];
  const issue = isAsked && !isStale ? exactIssueOf(shown.response, shown.query) : null;
  const issueText = issue && !isPending ? t(`exact.issues.${issue}`) : null;
  // The results' status line says only how many were found: a reader would take them for exact ones
  useEffect(() => (issueText ? announce(issueText) : undefined), [issueText, shown.id]);
  if (!conditions.length && !issue) return null;
  const ticked = tickedKeys(shown.response, shown.query, running);
  const held = conditions.filter((each) => each.isHeld);
  // The sum of one condition is its own number
  const hasTogether = typeof exact?.together === "number" && (held.length || conditions.length) > 1;
  return (
    <div className="space-y-2 rounded-md border bg-muted/50 p-3 text-sm">
      {product && conditions.length ? (
        <>
          <FieldSet className="gap-2" aria-describedby={`${id}-notes`}>
            <FieldLegend variant="label" className="mb-0">{t("exact.legend")}</FieldLegend>
            <div className="flex flex-wrap gap-x-5 gap-y-1">
              {conditions.map(({ key, models }) => {
                const name = conditionName(words, product, key);
                return (
                  <Field key={key} orientation="horizontal" className="w-auto pointer-coarse:min-h-touch">
                    <Checkbox
                      id={`${id}-${key}`}
                      checked={ticked.includes(key)}
                      disabled={isPending || isStale}
                      onCheckedChange={(checked) => onTick(key, checked, ticked)}
                    />
                    <FieldLabel htmlFor={`${id}-${key}`} className="font-normal">
                      {models === null ? name : t("exact.option", { name, count: models })}
                    </FieldLabel>
                  </Field>
                );
              })}
            </div>
          </FieldSet>
          <div id={`${id}-notes`} className="space-y-2 empty:hidden">
            {hasTogether ? <p>{t(held.length ? "exact.togetherHeld" : "exact.together", { count: exact.together })}</p> : null}
            {exact?.hidden ? <p className="text-muted-foreground">{t("exact.hidden", { count: exact.hidden })}</p> : null}
            {isStale ? <p className="text-muted-foreground">{t("exact.stale")}</p> : null}
          </div>
        </>
      ) : null}
      {issue ? <p>{t(`exact.issues.${issue}`)}</p> : null}
    </div>
  );
}
