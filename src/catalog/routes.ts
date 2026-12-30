// The catalogue API of stage 7 (docs/integrations.md, «Каталог»; decision 2026-11-29).
//   POST /api/catalog                    { filters?, text?, price?, offers?, isInactiveShown?, scope?, order?, page? }: a page of
//                                        48 models with the count of all that pass; 400 for a source or shared
//                                        category not known, more than 5 words, a price range upside down;
//                                        429 past 60 pages a minute for one user, 504 for a read past 4 s
//   GET  /api/catalog/models/:modelId    one model's card; 404 for none
//   GET  /api/catalog/models/:modelId/matches  { competitors, suppliers, removed }: the products matched by code, EAN or
//                                        hand with a supplier's model or a competitor's product (stage 8), and those a
//                                        person took off; empty lists for none
//   PUT  /api/catalog/models/:modelId/matches/:matchedModelId  { isSame }: a person's word that the two are the same
//                                        product or are not (owner's decisions 2026-12-30), then the matches as above;
//                                        400 unless one is a competitor's and the other a supplier's, 404 for one not
//                                        there or off sale, 409 for one with 20 pairs
// Behind the login, registered in the signed-in scope of src/app.ts: both roles. No paid call and no vectors.
import type { FastifyInstance } from "fastify";
import { RateLimiter } from "../auth/rate-limit.js";
import { signedInUser } from "../auth/routes.js";
import { MatchesFull, MatchInputError, MatchNotFound } from "../competitors/match-errors.js";
import { SearchInputError, SearchTimedOut } from "../search/errors.js";
import { type CatalogBody, catalogBodySchema, parseCatalogBody } from "./request.js";
import type { CatalogService } from "./store.js";

// The filters of 50 categories with their paths, and the rest
const BODY_LIMIT_BYTES = 65_536;
// A person turns a page a second at most; past this a user's pages wait, so a few of them cannot hold the database's
// connections (each page reads on two at once)
const DEFAULT_PAGES_PER_MINUTE = 60;
const MINUTE_MS = 60_000;

interface ModelParams {
  modelId: number;
}

interface PairParams extends ModelParams {
  matchedModelId: number;
}

interface DecisionBody {
  isSame: boolean;
}

const ID = { type: "integer", minimum: 1, maximum: 2_147_483_647 } as const;

const modelParamsSchema = { type: "object", required: ["modelId"], properties: { modelId: ID } } as const;

const pairParamsSchema = {
  type: "object", required: ["modelId", "matchedModelId"], properties: { modelId: ID, matchedModelId: ID },
} as const;

// enum without type: a null or a "false" is refused, not coerced to a word that takes the pair off for everyone
const decisionBodySchema = {
  type: "object", additionalProperties: false, required: ["isSame"], properties: { isSame: { enum: [true, false] } },
} as const;

export function registerCatalogRoutes(app: FastifyInstance, service: CatalogService,
  pagesPerMinute = DEFAULT_PAGES_PER_MINUTE): void {
  const limiter = new RateLimiter(pagesPerMinute, MINUTE_MS);

  app.post<{ Body: CatalogBody }>("/api/catalog", {
    bodyLimit: BODY_LIMIT_BYTES, schema: { body: catalogBodySchema },
    onRequest: async (request, reply) => {
      const userId = signedInUser(request).id;
      const waitSeconds = limiter.take(String(userId));
      if (waitSeconds === null) return;
      request.log.warn({ userId, waitSeconds }, "catalogue refused: too many pages in a minute");
      await reply.code(429).header("retry-after", waitSeconds).send({ error: "too many pages in a minute" });
    },
  }, async (request, reply) => {
    try {
      return await service.page(parseCatalogBody(request.body));
    } catch (error) {
      if (error instanceof SearchInputError) return reply.code(400).send({ error: error.message });
      if (error instanceof SearchTimedOut) return reply.code(504).send({ error: "the catalogue page took too long" });
      throw error;
    }
  });

  app.get<{ Params: ModelParams }>("/api/catalog/models/:modelId", {
    schema: { params: modelParamsSchema },
  }, async (request, reply) => {
    const model = await service.model(request.params.modelId);
    return model ?? reply.code(404).send({ error: "no such model" });
  });

  app.get<{ Params: ModelParams }>("/api/catalog/models/:modelId/matches", {
    schema: { params: modelParamsSchema },
  }, async (request) => service.matches(request.params.modelId));

  app.put<{ Params: PairParams; Body: DecisionBody }>("/api/catalog/models/:modelId/matches/:matchedModelId", {
    schema: { params: pairParamsSchema, body: decisionBodySchema },
  }, async (request, reply) => {
    const { modelId, matchedModelId } = request.params;
    try {
      return await service.decide(modelId, matchedModelId, request.body.isSame);
    } catch (error) {
      if (error instanceof MatchInputError) return reply.code(400).send({ error: error.message });
      if (error instanceof MatchNotFound) return reply.code(404).send({ error: error.message });
      if (error instanceof MatchesFull) return reply.code(409).send({ error: error.message });
      throw error;
    }
  });
}
