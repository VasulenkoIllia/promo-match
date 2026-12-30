// The words of «Зібрати всі ціни» (comparisons/CollectPrices.tsx): what a collection would ask for and how far one is,
// from i18n comparisons.collect. Pure.
import type { ApiFailure } from "./api";
import { comparisonErrorText } from "./comparison-text";
import type { CollectionRun, CollectionSite, SiteToCollect } from "./comparisons-api";
import { priceFailureText } from "./prices-text";
import { type ErrorText, errorTextFor } from "./text";
import type { Words } from "./words";

const NOTHING_TO_COLLECT = 409;
// Of one reason; the rest are counted
const MAX_LISTED_FAILURES = 5;

// The pages a press would ask for: of the sites that can be collected now
export const pagesOf = (sites: SiteToCollect[]): number => sites.reduce((sum, site) => sum + (site.canCollect ? site.pages : 0), 0);

// «Site: 16 сторінок, до 2 хв на кожен тираж сторінки»
export function siteToCollectText({ t, format }: Words, { pages, pace, canCollect }: SiteToCollect, name: string): string {
  return t("comparisons.collect.site", {
    name, pages: t("comparisons.collect.pages", { count: pages, formatted: format.number(pages) }),
    time: t(canCollect ? `comparisons.collect.time.${pace}` : "comparisons.collect.cannot"),
  });
}

// «зібрано 3 з 16, замовлено 3, чекає 10»
export function siteProgressText({ t, format }: Words, site: CollectionSite, isStopped: boolean): string {
  const counted = ([key, count]: readonly ["collecting" | "waiting" | "unsent" | "failed", number]) =>
    (count ? [t(`comparisons.collect.${key}`, { formatted: format.number(count) })] : []);
  return [
    t("comparisons.collect.done", { done: format.number(site.done), pages: format.number(site.pages) }),
    ...counted(["collecting", site.collecting]), ...counted([isStopped ? "unsent" : "waiting", site.waiting]), ...counted(["failed", site.failures.length]),
  ].join(", ");
}

// How many pages have come to their end, with prices or without
export const endedPages = ({ sites }: Pick<CollectionRun, "sites">): number => sites.reduce((sum, site) => sum + site.done + site.failures.length, 0);

export function collectionPercent(run: Pick<CollectionRun, "sites">): number {
  const pages = run.sites.reduce((sum, site) => sum + site.pages, 0);
  return pages ? Math.floor((endedPages(run) / pages) * 100) : 0;
}

export interface FailureGroup {
  reason: string;
  // The first ones, then how many more there are; null: all are named
  products: { modelId: number; name: string }[];
  more: string | null;
}

// A site's failures by their words, as a whole site may fail for one reason
export function failureGroups(words: Words, { failures }: Pick<CollectionSite, "failures">): FailureGroup[] {
  const groups = new Map<string, CollectionSite["failures"]>();
  for (const failure of failures) {
    const reason = priceFailureText(words, failure.reason);
    groups.set(reason, [...groups.get(reason) ?? [], failure]);
  }
  return [...groups].map(([reason, own]) => {
    const rest = own.length - MAX_LISTED_FAILURES;
    return {
      reason: words.t("comparisons.collect.failure", { reason }),
      products: own.slice(0, MAX_LISTED_FAILURES).map(({ modelId, name }) => ({ modelId, name })),
      more: rest > 0 ? words.t("comparisons.collect.moreFailures", { formatted: words.format.number(rest) }) : null,
    };
  });
}

export function collectionErrorText(failure: ApiFailure): ErrorText {
  return failure.kind === "status" && failure.status === NOTHING_TO_COLLECT
    ? { ...comparisonErrorText(failure), message: ({ t }) => t("comparisons.collect.errors.409") } : comparisonErrorText(failure);
}

export const collectionErrorOf = (error: unknown): ErrorText => errorTextFor(error, collectionErrorText);
