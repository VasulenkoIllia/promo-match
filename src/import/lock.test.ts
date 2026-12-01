import { describe, expect, it, vi } from "vitest";
import type { Spend } from "../costs/ledger.js";
import type { PrismaClient } from "../generated/prisma/client.js";
import { finishRun } from "./lock.js";

const vectors: Spend = { action: "catalog_vectors", provider: "gemini", model: "gemini-embedding-2/1536", photos: 3, listUsd: 0.002 };

// Prisma's writes as plain promises; the transaction says how the database answers them together
function fakeDb(transaction: () => Promise<unknown>) {
  const update = vi.fn((args: unknown) => Promise.resolve(args));
  const upsert = vi.fn((args: unknown) => Promise.resolve(args));
  const inTransaction = vi.fn(transaction);
  const db = { syncRun: { update }, aiCost: { upsert }, $transaction: inTransaction } as unknown as PrismaClient;
  return { db, update, upsert, inTransaction };
}

describe("finishRun", () => {
  it("closes the run and writes its paid actions in one transaction", async () => {
    const { db, update, upsert, inTransaction } = fakeDb(() => Promise.resolve([]));
    await finishRun(db, 7, { fetched: 1 }, undefined, { spends: [vectors], markup: 3, log: vi.fn() });
    expect(inTransaction).toHaveBeenCalledOnce();
    expect(update).toHaveBeenCalledOnce();
    expect(upsert.mock.calls[0]?.[0]).toMatchObject({ where: { syncRunId_action: { syncRunId: 7, action: "catalog_vectors" } } });
  });

  it("closes the run alone, with its own error, when the database refuses its costs", async () => {
    const log = vi.fn<(line: string) => void>();
    const { db, update } = fakeDb(() => Promise.reject(new Error("violates check constraint")));
    await finishRun(db, 7, {}, "budget reached", { spends: [vectors], markup: 3, log });
    expect(update).toHaveBeenCalledTimes(2);
    expect(update.mock.calls[1]?.[0]).toMatchObject({ where: { id: 7 }, data: { status: "failed", error: "budget reached" } });
    expect(log.mock.calls[0]?.[0]).toMatch(/sync_run 7: its AI costs were not written.*violates check constraint/);
  });

  it("closes a run that paid for nothing with no transaction", async () => {
    const { db, update, inTransaction } = fakeDb(() => Promise.resolve([]));
    await finishRun(db, 7, {}, undefined, { spends: [{ ...vectors, listUsd: 0 }], markup: 3, log: vi.fn() });
    expect(inTransaction).not.toHaveBeenCalled();
    expect(update).toHaveBeenCalledOnce();
  });
});
