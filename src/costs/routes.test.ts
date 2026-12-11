import { afterEach, describe, expect, it } from "vitest";
import { buildApp } from "../app.js";
import type { AuthOptions } from "../auth/routes.js";
import type { SessionUser } from "../auth/store.js";
import type { ClientCosts, CostsService } from "./store.js";

const SESSIONS = new Map<string, SessionUser>([
  ["admin", { id: 1, login: "boss", role: "admin" }],
  ["manager", { id: 2, login: "worker", role: "manager" }],
]);
const auth: AuthOptions = {
  isCookieSecure: false,
  service: {
    signIn: () => Promise.resolve(null),
    userOfSession: (token) => Promise.resolve(SESSIONS.get(token) ?? null),
    signOut: () => Promise.resolve(),
  },
};
const COSTS: ClientCosts = {
  month: "2026-12", totalUsd: "0.00069", actions: [{ action: "search_vectors", provider: "gemini", count: 1, usd: "0.00036" }],
  entries: [{ id: 7, at: new Date("2026-12-01T10:00:00Z"), action: "search_vectors", provider: "gemini", usd: "0.00036" }],
  isComplete: true,
  account: { totalUsd: "100.00", paidUsd: "20.00", dueUsd: "80.00", overpaidUsd: "0.00" },
  monthStatus: { kind: "partial", leftUsd: "50.73" },
  payments: [{ id: 3, paidOn: "2026-12-11", usd: "20.00" }],
};

let app: ReturnType<typeof buildApp> | undefined;

afterEach(async () => {
  await app?.close();
  app = undefined;
});

function getAs(session: string, query: string) {
  const asked: string[] = [];
  const service: CostsService = {
    clientCosts: (month) => {
      asked.push(month);
      return Promise.resolve(COSTS);
    },
  };
  app = buildApp({ auth, costs: service });
  const response = app.inject({ method: "GET", url: `/api/admin/ai-costs?${query}`, headers: { cookie: `session=${session}` } });
  return { response, asked };
}

describe("GET /api/admin/ai-costs", () => {
  it("gives the admin the month's amounts with the markup, and nothing they are made of", async () => {
    const { response, asked } = getAs("admin", "month=2026-12");
    expect((await response).statusCode).toBe(200);
    expect(asked).toEqual(["2026-12"]);
    expect((await response).json()).toEqual({ ...COSTS, entries: [{ ...COSTS.entries[0], at: "2026-12-01T10:00:00.000Z" }] });
  });

  it("refuses a manager", async () => {
    const { response, asked } = getAs("manager", "month=2026-12");
    expect((await response).statusCode).toBe(403);
    expect(asked).toEqual([]);
  });

  it.each([
    ["no month", ""],
    ["a month that is none", "month=2026-13"],
    ["a day instead of a month", "month=2026-12-01"],
    ["a field it does not know", "month=2026-12&markup=1"],
  ])("refuses %s", async (_name, query) => {
    const { response, asked } = getAs("admin", query);
    expect((await response).statusCode).toBe(400);
    expect(asked).toEqual([]);
  });
});
