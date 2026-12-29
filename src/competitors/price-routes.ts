// A competitor's prices on request (docs/integrations.md, «Збір цін на запит»; owner's decision 2026-12-23).
//   GET  /api/catalog/models/:modelId/prices?following=  { canCollect, form, order, failure, prices }: what the form offers, the
//                                        order still going and the prices of the last one; 404 for a product that is not
//                                        a competitor's. following: createdAt of the order the screen follows, which
//                                        leaves the prices out until that order ends, as the screen has them
//   POST /api/catalog/models/:modelId/prices  { quantities, isSiteQuantities, printOptions, isRenewed? }: orders a
//                                        collection, unless one of the product is going, and answers as GET; 400 for no
//                                        quantity, a product that cannot be collected, or a kind of
//                                        printing where the site's cannot be picked
// Behind the login, registered in the signed-in scope of src/app.ts: both roles, as many as they want (owner's decision
// 2026-12-23). Every new collection visits the competitor's site and cannot be cancelled.
import type { FastifyInstance } from "fastify";
import type { PriceOrdersService } from "./price-orders.js";
import { PriceRequestError, priceRequestSchema, type PriceRequestBody } from "./price-request.js";

const BODY_LIMIT_BYTES = 16_384;
const PATH = "/api/catalog/models/:modelId/prices";
const NOT_FOUND = { error: "no such model of a competitor" };

interface ModelParams {
  modelId: number;
}

const modelParamsSchema = {
  type: "object", required: ["modelId"], properties: { modelId: { type: "integer", minimum: 1, maximum: 2_147_483_647 } },
} as const;
const readQuerySchema = { type: "object", properties: { following: { type: "string", maxLength: 40 } } } as const;

export function registerPriceRoutes(app: FastifyInstance, service: PriceOrdersService): void {
  app.get<{ Params: ModelParams; Querystring: { following?: string } }>(PATH, {
    schema: { params: modelParamsSchema, querystring: readQuerySchema },
  }, async (request, reply) => await service.read(request.params.modelId, request.query.following) ?? reply.code(404).send(NOT_FOUND));

  app.post<{ Params: ModelParams; Body: PriceRequestBody }>(PATH, {
    bodyLimit: BODY_LIMIT_BYTES, schema: { params: modelParamsSchema, body: priceRequestSchema },
  }, async (request, reply) => {
    try {
      return await service.order(request.params.modelId, request.body) ?? await reply.code(404).send(NOT_FOUND);
    } catch (error) {
      if (error instanceof PriceRequestError) return reply.code(400).send({ error: error.message });
      throw error;
    }
  });
}
