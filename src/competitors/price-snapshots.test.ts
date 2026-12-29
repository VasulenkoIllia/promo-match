import { describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "../generated/prisma/client.js";
import { gridAnswer } from "./price-fixture.js";
import { lastGrids } from "./price-snapshots.js";

const COLLECTED_AT = new Date("2026-12-29T10:00:00Z");

function fakeDb(snapshotIds: number[], gridOf: (id: number) => unknown = () => gridAnswer()) {
  const queryRaw = vi.fn(() => Promise.resolve(snapshotIds.map((snapshotId) => ({ snapshotId }))));
  const findSnapshot = vi.fn(({ where: { id } }: { where: { id: number } }) =>
    Promise.resolve({ id, modelId: id * 10, collectedAt: COLLECTED_AT, isComplete: id === 1, grid: gridOf(id) }));
  return { db: { $queryRaw: queryRaw, competitorPriceSnapshot: { findUniqueOrThrow: findSnapshot } } as unknown as PrismaClient, queryRaw, findSnapshot };
}

describe("lastGrids", () => {
  it("reads one grid at a time, the next only when the reader is done with the one before", async () => {
    const { db, findSnapshot } = fakeDb([1, 2]);
    const reads: unknown[] = [];
    for await (const last of lastGrids(db, [10, 20, 30], { error: vi.fn() })) {
      reads.push(last.grid && [last.modelId, last.isComplete, last.collectedAt, last.grid.cells.length]);
      expect(findSnapshot).toHaveBeenCalledTimes(reads.length);
    }
    expect(reads).toEqual([[10, true, "2026-12-29T10:00:00.000Z", 5], [20, false, "2026-12-29T10:00:00.000Z", 5]]);
  });

  it("says which grid cannot be read, in the log too, and goes on to the next", async () => {
    const { db } = fakeDb([1, 2], (id) => (id === 1 ? { ...gridAnswer(), currency: null } : gridAnswer()));
    const error = vi.fn();
    const reads: [number, boolean][] = [];
    for await (const { modelId, grid } of lastGrids(db, [10, 20], { error })) reads.push([modelId, grid !== null]);
    expect(reads).toEqual([[10, false], [20, true]]);
    expect(error).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ modelId: 10, snapshotId: 1 }), expect.any(String));
  });

  it("asks nothing for no products", async () => {
    const { db, queryRaw } = fakeDb([]);
    expect((await lastGrids(db, [], { error: vi.fn() }).next()).done).toBe(true);
    expect(queryRaw).not.toHaveBeenCalled();
  });
});
