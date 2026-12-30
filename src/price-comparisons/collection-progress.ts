// How far the pages of a collection are (docs/integrations.md, «Збір для порівняння»), out of what the collection service
// last said of their orders (src/competitors/price-orders.ts). Pure: no read of the service is made for it.
import type { OrderProgress } from "../competitors/price-orders.js";

const SECOND_MS = 1_000;
// This app's own reason beside the service's: orders that are not the run's have every place of the site, or its products
export const SITE_TAKEN = "site_taken";

// A page ordered and not over. progress: null until the service has said something of its order
export interface OpenPage {
  createdAtMs: number;
  progress: OrderProgress | null;
}

export interface SiteNow {
  // How many pages these are: the others of the site wait in the service
  pages: number;
  // The prices read and expected of the pages being read this moment
  done: number;
  expected: number;
  isExpectedFinal: boolean;
  // How much of those pages that is, in pages: 1.5 of three
  pagesDone: number;
}

// Why none of a site's pages is being read though some are to be. reason: SITE_TAKEN, or the service's own word: queue for
// other pages of the site ahead, this run's too, worker, cooldown until resumeAfter, or one of a newer service
export type SiteHold = NonNullable<OrderProgress["waiting"]>;

// null: nothing is being read, or how far it is is not known yet
export function siteNow(open: OpenPage[]): SiteNow | null {
  const read = open.flatMap(({ progress }) => (progress?.phase === "collecting" && progress.expected > 0 ? [progress] : []));
  if (!read.length) return null;
  return {
    pages: read.length,
    done: read.reduce((sum, { done }) => sum + done, 0),
    expected: read.reduce((sum, { expected }) => sum + expected, 0),
    isExpectedFinal: read.every(({ isExpectedFinal }) => isExpectedFinal),
    pagesDone: read.reduce((sum, { done, expected }) => sum + Math.min(1, done / expected), 0),
  };
}

// null: a page of it is being read, or why it waits is not known
export function siteHold(open: OpenPage[]): SiteHold | null {
  if (open.some(({ progress }) => progress?.phase === "collecting")) return null;
  return open.find(({ progress }) => progress?.waiting)?.progress?.waiting ?? null;
}

export interface SitePages {
  open: OpenPage[];
  // To be ordered yet
  waiting: number;
  // How long each page that brought prices took from its order
  tookMs: number[];
  // How many pages of the site the run may have ordered at once: those other orders leave it
  places: number;
}

// When the last page of a site may end, as the service itself counts it: each page to be ordered takes the place that is
// free first, for as long as a page of this run takes there. null: nothing to count by
export function siteEndMs({ open, waiting, tookMs, places }: SitePages, nowMs: number): number | null {
  const ends: number[] = [];
  for (const { progress } of open) {
    if (!progress?.estimatedFinishAt) return null;
    ends.push(Math.max(nowMs, Date.parse(progress.estimatedFinishAt)));
  }
  if (!waiting) return Math.max(nowMs, ...ends);
  const samples = [...tookMs, ...open.map(({ createdAtMs }, index) => (ends[index] ?? nowMs) - createdAtMs)];
  const free = [...ends, ...Array.from({ length: places - ends.length }, () => nowMs)];
  if (!samples.length || !free.length) return null;
  const pageMs = samples.reduce((sum, ms) => sum + ms, 0) / samples.length;
  for (let page = 0; page < waiting; page += 1) {
    const soonest = free.indexOf(Math.min(...free));
    free[soonest] = (free[soonest] ?? nowMs) + pageMs;
  }
  return Math.max(...free);
}

// Until the last site ends, as they are collected beside each other; null: one of them cannot be told
export function secondsLeft(sites: SitePages[], nowMs: number): number | null {
  let lastMs: number | null = null;
  for (const site of sites) {
    if (!site.open.length && !site.waiting) continue;
    const endMs = siteEndMs(site, nowMs);
    if (endMs === null) return null;
    lastMs = Math.max(lastMs ?? nowMs, endMs);
  }
  return lastMs === null ? null : Math.ceil((lastMs - nowMs) / SECOND_MS);
}
