// The «Витрати» page's API (docs/integrations.md, «Витрати AI»; owner's decision 2026-12-01), the admin's alone (the
// admin scope of src/app.ts):
//   GET /api/admin/ai-costs?month=YYYY-MM   { month, totalUsd, actions, entries, isComplete, account, monthStatus,
//                                           payments }; the month by Kyiv's calendar, as the owner's report counts it
//                                           (src/costs/report.ts); account and payments of all time, the month's state
//                                           by them, null for a month with nothing to pay (owner's decision 2026-12-11,
//                                           src/costs/balance.ts)
// Each amount is list_usd × the markup of its row. Neither the list price, nor the markup, nor the tokens and photos
// it was priced by reach the browser: with them the client's admin could read the owner's margin (owner's decision
// 2026-12-01). The owner's report with them runs on the server.
import type { FastifyInstance } from "fastify";
import type { CostsService } from "./store.js";

interface MonthQuery {
  month: string;
}

const monthQuerySchema = {
  type: "object", additionalProperties: false, required: ["month"],
  properties: { month: { type: "string", pattern: "^[0-9]{4}-(0[1-9]|1[0-2])$" } },
} as const;

// Registered in the admin scope
export function registerCostRoutes(app: FastifyInstance, service: CostsService): void {
  app.get<{ Querystring: MonthQuery }>("/api/admin/ai-costs", {
    schema: { querystring: monthQuerySchema },
  }, (request) => service.clientCosts(request.query.month));
}
