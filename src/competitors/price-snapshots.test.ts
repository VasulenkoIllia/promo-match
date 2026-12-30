import { describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "../generated/prisma/client.js";
import { gridAnswer } from "./price-fixture.js";
import { readGrid, snapshotsOf } from "./price-snapshots.js";

const COLLECTED_AT = new Date("2026-12-29T10:00:00Z");

describe("snapshotsOf", () => {
  it("gives each product's snapshots the newest first, one that answered two orders once", async () => {
    const rows = [[10, 5], [10, 5], [10, 2], [20, 7]].map(([modelId, snapshotId]) => ({ modelId, snapshotId }));
    const db = { $queryRaw: vi.fn(() => Promise.resolve(rows)) } as unknown as PrismaClient;
    expect([...await snapshotsOf(db, [10, 20, 30], [250])]).toEqual([[10, [5, 2]], [20, [7]]]);
  });

  it("asks nothing for no products", async () => {
    const queryRaw = vi.fn();
    expect((await snapshotsOf({ $queryRaw: queryRaw }, [], [250])).size).toBe(0);
    expect(queryRaw).not.toHaveBeenCalled();
  });
});

describe("readGrid", () => {
  const dbWith = (grid: unknown) => ({
    competitorPriceSnapshot: { findUniqueOrThrow: () => Promise.resolve({ id: 1, modelId: 10, collectedAt: COLLECTED_AT, isComplete: true, grid }) },
  }) as unknown as PrismaClient;

  it("reads a kept grid with its date", async () => {
    const read = await readGrid(dbWith(gridAnswer()), 1, { error: vi.fn() });
    expect(read).toMatchObject({ modelId: 10, isComplete: true, collectedAt: "2026-12-29T10:00:00.000Z" });
    expect(read.grid?.cells).toHaveLength(5);
  });

  it("says which grid cannot be read, in the log too", async () => {
    const error = vi.fn();
    expect(await readGrid(dbWith({ ...gridAnswer(), currency: null }), 1, { error })).toEqual({ modelId: 10, grid: null });
    expect(error).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ modelId: 10, snapshotId: 1 }), expect.any(String));
  });
});
