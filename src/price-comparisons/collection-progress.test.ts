import { describe, expect, it } from "vitest";
import type { OrderProgress } from "../competitors/price-orders.js";
import { type OpenPage, secondsLeft, siteEndMs, siteHold, siteNow, type SitePages } from "./collection-progress.js";

const NOW_MS = Date.parse("2026-12-30T10:00:00Z");
const SECOND_MS = 1_000;

// endsIn: seconds from now; null: the service gives no end
function page(progress: Partial<OrderProgress> | null = {}, endsIn: number | null = 60, orderedAgo = 60): OpenPage {
  return {
    createdAtMs: NOW_MS - orderedAgo * SECOND_MS,
    progress: progress && {
      phase: "collecting", done: 8, expected: 24, isExpectedFinal: true, waiting: null,
      estimatedFinishAt: endsIn === null ? null : new Date(NOW_MS + endsIn * SECOND_MS).toISOString(), ...progress,
    },
  };
}
const queued = (reason: string, endsIn: number | null = null) => page({ phase: "queued", done: 0, waiting: { reason, resumeAfter: null } }, endsIn);

const site = (changes: Partial<SitePages> = {}): SitePages => ({ open: [], waiting: 0, tookMs: [], places: 5, ...changes });
const left = (...sites: SitePages[]) => secondsLeft(sites, NOW_MS);

describe("siteNow", () => {
  it("adds up the prices of the pages being read, and their parts as pages", () => {
    expect(siteNow([page(), page({ done: 12, expected: 24 })])).toEqual({ pages: 2, done: 20, expected: 48, isExpectedFinal: true, pagesDone: 8 / 24 + 0.5 });
    expect(siteNow([page(), page({ isExpectedFinal: false })])?.isExpectedFinal).toBe(false);
    expect(siteNow([page(), queued("queue"), queued("queue")])).toMatchObject({ pages: 1, done: 8, expected: 24 });
    // More read than was expected is one page all the same
    expect(siteNow([page({ done: 30 })])?.pagesDone).toBe(1);
  });

  it("knows nothing of pages that wait, have only begun, or whose order was not read yet", () => {
    expect(siteNow([queued("queue"), page({ done: 0, expected: 0 }), page(null)])).toBeNull();
    expect(siteNow([])).toBeNull();
  });
});

describe("siteHold", () => {
  it("gives the service's reason only while no page of the site is being read", () => {
    expect(siteHold([page(null), queued("worker")])).toEqual({ reason: "worker", resumeAfter: null });
    expect(siteHold([queued("queue"), page()])).toBeNull();
    expect(siteHold([page(null)])).toBeNull();
  });
});

describe("the time left", () => {
  it("is of the last page ordered when none waits, and never less than now", () => {
    expect(left(site({ open: [page({}, 60), page({}, 90)] }))).toBe(90);
    expect(left(site({ open: [page({}, -20)] }))).toBe(0);
  });

  it("gives the pages not ordered yet the places as they come free, each for the time a page takes", () => {
    // Two places, taken for 60 and 90 s; a page takes 100 s: the three end at 160, 190 and 260
    const sites = site({ places: 2, open: [page({}, 60, 40), page({}, 90, 10)], waiting: 3, tookMs: [100_000] });
    expect(left(sites)).toBe(260);
    // One more place is free, and other orders take none of it
    expect(left({ ...sites, places: 3 })).toBe(190);
  });

  it("counts by the pages collected before when nothing is ordered this moment", () => {
    expect(left(site({ waiting: 7, tookMs: [20_000, 40_000] }))).toBe(60);
  });

  it("is of the slowest site, as they are collected beside each other", () => {
    expect(left(site({ open: [page({}, 60)] }), site({ open: [page({}, 300)] }), site())).toBe(300);
  });

  it("is not told with nothing to count by", () => {
    expect(left()).toBeNull();
    expect(left(site())).toBeNull();
    expect(left(site({ waiting: 3 }))).toBeNull();
    // Other orders have every place of the site
    expect(left(site({ waiting: 3, tookMs: [20_000], places: 0 }))).toBeNull();
    // One site has no collector yet, so its end, and the whole run's, is not known
    expect(left(site({ open: [page()] }), site({ open: [queued("worker")] }))).toBeNull();
    expect(siteEndMs(site({ open: [page(null)] }), NOW_MS)).toBeNull();
  });
});
