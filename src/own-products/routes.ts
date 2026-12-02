// The own products API of stages 6 and 9 (docs/integrations.md, «Наш склад»).
//   GET    /api/own-products                             the products not archived, each with its linked models
//   POST   /api/own-products                             { name, code? }
//   GET    /api/own-products/links?modelIds=1&modelIds=2 the links of these models to products not archived, for the
//                                                        marks on result cards
//   PUT    /api/own-products/:ownProductId/links/:modelId { type }; a repeat of the pair sets its type
//   DELETE /api/own-products/:ownProductId/links/:modelId
//   GET    /api/own-products/page?text&category&links&isArchivedShown&order&page  a page of 48 with covers and counts
//   GET    /api/own-products/:ownProductId               the card: linked models as the catalogue shows them, suggestions
//   PATCH  /api/own-products/:ownProductId               { name?, code?, description?, category?, coverModelId?,
//                                                        isArchived? }: the card after the change
// Behind the login, registered in the signed-in scope of src/app.ts. Cross-site requests come without the cookie
// (SameSite=Strict, src/auth/session.ts) and are refused by Sec-Fetch-Site (src/auth/routes.ts); the body schemas take
// no form, and PUT and DELETE need a preflight that the server, with no CORS, does not answer.
import type { FastifyInstance, FastifyReply } from "fastify";
import { SearchTimedOut } from "../search/errors.js";
import { OwnProductExists, OwnProductInputError, OwnProductNotFound } from "./errors.js";
import {
  type ChangeBody, changeBodySchema, type LinkBody, linkBodySchema, type LinkParams, linkParamsSchema, type ModelLinksQuery,
  modelLinksQuerySchema, type OwnProductBody, ownProductBodySchema, type PageQuery, pageQuerySchema, parseChange,
  parseOwnProduct, parsePageQuery, type ProductParams, productParamsSchema,
} from "./request.js";
import type { OwnProductsService } from "./store.js";

const LINK_PATH = "/api/own-products/:ownProductId/links/:modelId";

function sendFailure(reply: FastifyReply, error: unknown): FastifyReply {
  if (error instanceof OwnProductInputError) return reply.code(400).send({ error: error.message });
  if (error instanceof OwnProductExists) return reply.code(409).send({ error: error.message });
  if (error instanceof OwnProductNotFound) return reply.code(404).send({ error: error.message });
  // The linked models' prices and stock are read as the catalogue reads them, with its bound (src/catalog/store.ts)
  if (error instanceof SearchTimedOut) return reply.code(504).send({ error: "the own products took too long" });
  throw error;
}

const NO_PRODUCT = { error: "no such own product" };

export function registerOwnProductRoutes(app: FastifyInstance, service: OwnProductsService): void {
  app.get("/api/own-products", () => service.list());

  app.post<{ Body: OwnProductBody }>("/api/own-products", {
    schema: { body: ownProductBodySchema },
  }, async (request, reply) => {
    try {
      return await reply.code(201).send(await service.create(parseOwnProduct(request.body)));
    } catch (error) {
      return sendFailure(reply, error);
    }
  });

  app.get<{ Querystring: ModelLinksQuery }>("/api/own-products/links", {
    schema: { querystring: modelLinksQuerySchema },
  }, async (request) => ({ links: await service.linksOfModels(request.query.modelIds) }));

  app.put<{ Params: LinkParams; Body: LinkBody }>(LINK_PATH, {
    schema: { params: linkParamsSchema, body: linkBodySchema },
  }, async (request, reply) => {
    const { ownProductId, modelId } = request.params;
    const { type } = request.body;
    try {
      await service.link(ownProductId, modelId, type);
      return { ownProductId, modelId, type };
    } catch (error) {
      return sendFailure(reply, error);
    }
  });

  app.delete<{ Params: LinkParams }>(LINK_PATH, {
    schema: { params: linkParamsSchema },
  }, async (request) => {
    const { ownProductId, modelId } = request.params;
    return { isRemoved: await service.unlink(ownProductId, modelId) };
  });

  app.get<{ Querystring: PageQuery }>("/api/own-products/page", {
    schema: { querystring: pageQuerySchema },
  }, async (request, reply) => {
    try {
      return await service.page(parsePageQuery(request.query));
    } catch (error) {
      return sendFailure(reply, error);
    }
  });

  app.get<{ Params: ProductParams }>("/api/own-products/:ownProductId", {
    schema: { params: productParamsSchema },
  }, async (request, reply) => {
    try {
      return await service.card(request.params.ownProductId) ?? await reply.code(404).send(NO_PRODUCT);
    } catch (error) {
      return sendFailure(reply, error);
    }
  });

  app.patch<{ Params: ProductParams; Body: ChangeBody }>("/api/own-products/:ownProductId", {
    schema: { params: productParamsSchema, body: changeBodySchema },
  }, async (request, reply) => {
    const id = request.params.ownProductId;
    try {
      await service.change(id, parseChange(request.body));
      return await service.card(id) ?? await reply.code(404).send(NO_PRODUCT);
    } catch (error) {
      return sendFailure(reply, error);
    }
  });
}
