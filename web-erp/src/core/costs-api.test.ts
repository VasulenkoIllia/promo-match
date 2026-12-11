import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "./api";
import { type AiCosts, fetchAiCosts } from "./costs-api";

const COSTS: AiCosts = {
  month: "2026-12", totalUsd: "29.27", actions: [], entries: [], isComplete: true,
  account: { totalUsd: "100.00", paidUsd: "20.00", dueUsd: "80.00", overpaidUsd: "0.00" },
  monthStatus: { kind: "unpaid" },
  payments: [{ id: 1, paidOn: "2026-12-11", usd: "20.00" }],
};

function answerWith(body: unknown) {
  vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(new Response(JSON.stringify(body), {
    status: 200, headers: { "content-type": "application/json" },
  }))));
}

async function failureOf(promise: Promise<unknown>) {
  const error: unknown = await promise.catch((caught: unknown) => caught);
  if (!(error instanceof ApiError)) throw new Error(`expected an ApiError, got ${String(error)}`);
  return error.failure;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("fetchAiCosts", () => {
  it("gives the month's answer with the account and the payments", async () => {
    answerWith(COSTS);
    await expect(fetchAiCosts("2026-12", new AbortController().signal)).resolves.toEqual(COSTS);
  });

  it.each([
    ["no account", { ...COSTS, account: undefined }],
    ["an account without what is due", { ...COSTS, account: { ...COSTS.account, dueUsd: undefined } }],
    ["an amount of the account that is a number", { ...COSTS, account: { ...COSTS.account, paidUsd: 20 } }],
    ["no payments", { ...COSTS, payments: undefined }],
  ])("takes an answer with %s for none of its server", async (_name, body) => {
    answerWith(body);
    expect(await failureOf(fetchAiCosts("2026-12", new AbortController().signal))).toEqual({ kind: "bad-answer" });
  });
});
