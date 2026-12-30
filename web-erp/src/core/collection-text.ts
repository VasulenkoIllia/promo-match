// The words of «Зібрати всі ціни» (comparisons/CollectPrices.tsx): what a collection would ask for and how far one is,
// from i18n comparisons.collect. Pure.
import type { ApiFailure } from "./api";
import { comparisonErrorText } from "./comparison-text";
import type { CollectionRun, CollectionSite, SiteToCollect } from "./comparisons-api";
import { priceFailureText, waitingText } from "./prices-text";
import { type ErrorText, errorTextFor } from "./text";
import type { Words } from "./words";

const NOTHING_TO_COLLECT = 409;
// Of one reason; the rest are counted
const MAX_LISTED_FAILURES = 5;
// The server's own reason (src/price-comparisons/collection-progress.ts); the others are the collection service's
const SITE_TAKEN = "site_taken";
// Until the run is over
const LAST_PERCENT = 99;
const MINUTE_S = 60;
const HOUR_MIN = 60;
// Longer than this is told in hours
const MAX_MINUTES = 90;

// The pages a press would ask for: of the sites that can be collected now
export const pagesOf = (sites: SiteToCollect[]): number => sites.reduce((sum, site) => sum + (site.canCollect ? site.pages : 0), 0);

// «Site: 16 сторінок, до 2 хв на кожен тираж сторінки»
export function siteToCollectText({ t, format }: Words, { pages, pace, canCollect }: SiteToCollect, name: string): string {
  return t("comparisons.collect.site", {
    name, pages: t("comparisons.collect.pages", { count: pages, formatted: format.number(pages) }),
    time: t(canCollect ? `comparisons.collect.time.${pace}` : "comparisons.collect.cannot"),
  });
}

// «зараз 8 з приблизно 24 цін»
function nowText({ t, format }: Words, { done, expected, isExpectedFinal }: NonNullable<CollectionSite["now"]>): string {
  return t(isExpectedFinal ? "comparisons.collect.now.exact" : "comparisons.collect.now.about", {
    count: expected, done: format.number(done), expected: format.number(expected),
  });
}

// «зібрано 3 з 16, зараз 8 з 24 цін, замовлено 2, чекає 10»: ordered are the pages the service has not begun, or has not
// said how far they are
export function siteProgressText(words: Words, site: CollectionSite, isStopped: boolean): string {
  const { t, format } = words;
  const counted = ([key, count]: readonly ["collecting" | "waiting" | "unsent" | "failed", number]) =>
    (count ? [t(`comparisons.collect.${key}`, { formatted: format.number(count) })] : []);
  return [
    t("comparisons.collect.done", { done: format.number(site.done), pages: format.number(site.pages) }),
    ...(site.now ? [nowText(words, site.now)] : []), ...counted(["collecting", site.collecting - (site.now?.pages ?? 0)]),
    ...counted([isStopped ? "unsent" : "waiting", site.waiting]), ...counted(["failed", site.failures.length]),
  ].join(", ");
}

// Why no page of the site is being read; null: one is, or the reason is not known
export function siteHoldText(words: Words, { hold }: Pick<CollectionSite, "hold">): string | null {
  if (!hold) return null;
  return hold.reason === SITE_TAKEN ? words.t("comparisons.collect.siteBusy") : waitingText(words, hold);
}

// «приблизно ще 4 хв»; null: nothing to count by
export function timeLeftText({ t, format }: Words, { leftSeconds }: Pick<CollectionRun, "leftSeconds">): string | null {
  // undefined: a server brought back to an older version, which this open page still asks
  if (leftSeconds == null) return null;
  if (leftSeconds < MINUTE_S) return t("comparisons.collect.left.moment");
  const minutes = Math.ceil(leftSeconds / MINUTE_S);
  return minutes > MAX_MINUTES ? t("comparisons.collect.left.hours", { formatted: format.number(Math.round(minutes / HOUR_MIN)) })
    : t("comparisons.collect.left.minutes", { formatted: format.number(minutes) });
}

// How many pages have come to their end, with prices or without
export const endedPages = ({ sites }: Pick<CollectionRun, "sites">): number => sites.reduce((sum, site) => sum + site.done + site.failures.length, 0);

// The part read of the pages being collected counts too: on a slow site one page takes minutes
export function collectionPercent(run: Pick<CollectionRun, "sites" | "finishedAt">): number {
  const pages = run.sites.reduce((sum, site) => sum + site.pages, 0);
  const read = run.sites.reduce((sum, site) => sum + (site.now?.pagesDone ?? 0), endedPages(run));
  const percent = pages ? Math.floor((read / pages) * 100) : 0;
  return run.finishedAt === null ? Math.min(LAST_PERCENT, percent) : percent;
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
