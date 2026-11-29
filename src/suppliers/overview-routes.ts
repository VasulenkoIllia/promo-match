// The «Постачальники» screen's API (docs/integrations.md, «Постачальники»).
//   GET /api/suppliers         per supplier: catalogue, last import, stock, vectors of the default model, shared
//                              categories, when the nightly import reads it
//   GET /api/suppliers/:code   one supplier's card: the same state, its settings, its last 20 runs with the start of a
//                              failed run's error (decision 2026-11-29); 404 for a code no supplier has
// Behind the login, registered in the signed-in scope of src/app.ts: an admin and a manager both see it (decisions
// 2026-11-07 and 2026-11-29). The settings are saved in the admin scope (src/suppliers/settings-routes.ts).
import type { FastifyInstance } from "fastify";
import type { SuppliersService } from "./overview.js";
import { type CodeParams, codeParamsSchema } from "./settings-routes.js";

export function registerSupplierRoutes(app: FastifyInstance, service: SuppliersService): void {
  app.get("/api/suppliers", () => service.overview());

  app.get<{ Params: CodeParams }>("/api/suppliers/:code", { schema: { params: codeParamsSchema } }, async (request, reply) => {
    const card = await service.card(request.params.code);
    return card ?? reply.code(404).send({ error: "no such supplier" });
  });
}
