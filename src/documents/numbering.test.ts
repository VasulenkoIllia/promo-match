import { describe, expect, it } from "vitest";
import type { Prisma } from "../generated/prisma/client.js";
import { DocumentSettingsError } from "./errors.js";
import { type Series, setSeries, takeNumber } from "./numbering.js";

// One series held in memory; highest is what the numbers given with its prefix came to
function fakeTransaction(series: Series, highest: number | null = null) {
  const row = { ...series };
  const tx = {
    $queryRaw: () => Promise.resolve([{ highest }]),
    numbering: {
      findUniqueOrThrow: () => Promise.resolve({ ...row }),
      update: ({ data }: { data: { prefix?: string; nextNumber?: number | { increment: number } } }) => {
        if (data.prefix !== undefined) row.prefix = data.prefix;
        if (typeof data.nextNumber === "number") row.nextNumber = data.nextNumber;
        else if (data.nextNumber) row.nextNumber += data.nextNumber.increment;
        return Promise.resolve({ ...row });
      },
    },
  } as unknown as Prisma.TransactionClient;
  return { tx, row };
}

describe("takeNumber", () => {
  it("gives the next number with its prefix and moves on", async () => {
    const { tx, row } = fakeTransaction({ prefix: "AN-", nextNumber: 1003 });
    expect(await takeNumber(tx, "offer")).toBe("AN-1003");
    expect(await takeNumber(tx, "offer")).toBe("AN-1004");
    expect(row.nextNumber).toBe(1005);
  });
});

describe("setSeries", () => {
  it("changes what it is given and keeps the rest", async () => {
    const { tx, row } = fakeTransaction({ prefix: "RE-", nextNumber: 1000 });
    await setSeries(tx, "invoice", { nextNumber: 1017 });
    expect(row).toEqual({ prefix: "RE-", nextNumber: 1017 });
    await setSeries(tx, "invoice", { prefix: "R-" });
    expect(row).toEqual({ prefix: "R-", nextNumber: 1017 });
  });

  it("refuses a client number given already, so none is given twice", async () => {
    const { tx, row } = fakeTransaction({ prefix: "", nextNumber: 1010 }, 1009);
    await expect(setSeries(tx, "client", { nextNumber: 1009 })).rejects.toThrow(DocumentSettingsError);
    expect(row.nextNumber).toBe(1010);
    // An offer's as much as a client's
    await expect(setSeries(tx, "offer", { nextNumber: 1009 })).rejects.toThrow("offer: number 1009 is given already");
    for (const kind of ["order_confirmation", "delivery_note", "invoice"] as const) {
      await expect(setSeries(tx, kind, { nextNumber: 1009 })).rejects.toThrow(`${kind}: number 1009 is given already`);
    }
    await setSeries(tx, "client", { nextNumber: 1010 });
    await setSeries(tx, "client", { nextNumber: 2000 });
    expect(row.nextNumber).toBe(2000);
  });
});
