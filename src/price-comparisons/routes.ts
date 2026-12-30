// The price comparisons API (docs/integrations.md, «Порівняння цін»), for every signed-in role (owner's decision
// 2026-12-29). No paid call, and no visit to a competitor's site but by a collection: the prices are the daily ones and
// those collected before.
//   GET    /api/price-comparisons?isArchivedShown             the comparisons, the last changed first
//   POST   /api/price-comparisons                             { name }
//   GET    /api/price-comparisons/:comparisonId               its products, priced for its quantities and printing
//   PATCH  /api/price-comparisons/:comparisonId               { name?, quantities?, competitors?, printing?,
//                                                             isArchived? }: the comparison after the change
//   PUT    /api/price-comparisons/:comparisonId/items/:modelId  { isPaired?, supplierModelId? }: adds any product, by default
//                                                             with the same one at the competitors and its supplier (of
//                                                             several it answers which, to be asked again with one),
//                                                             else alone
//   PATCH  /api/price-comparisons/:comparisonId/items/:modelId  { isPaired }: the comparison after it
//   DELETE /api/price-comparisons/:comparisonId/items/:modelId
//   PUT    /api/price-comparisons/:comparisonId/items/:modelId/offers/:offerModelId  { isShown }: a competitor's product
//                                                             beside that one, shown or taken off in this comparison
//                                                             alone; the comparison after it
//   GET    /api/price-comparisons/:comparisonId/collection    { run }: the last collection of its prices, by site; null: none
//   POST   /api/price-comparisons/:comparisonId/collection    starts one of every price it lacks, or answers the one going;
//                                                             409 with nothing to collect. Every page visits its site
//   DELETE /api/price-comparisons/:comparisonId/collection    orders no more of it; what is ordered goes on
// Behind the login, registered in the signed-in scope of src/app.ts, and guarded against other sites as the own products
// (src/own-products/routes.ts).
import type { FastifyInstance, FastifyReply } from "fastify";
import { SearchTimedOut } from "../search/errors.js";
import type { PriceCollectionsService } from "./collection.js";
import { AlreadyCompared, ComparisonFull, ComparisonInputError, ComparisonNotFound, NothingToCollect } from "./errors.js";
import {
  changeBodySchema, type ComparisonBody, comparisonBodySchema, type ComparisonChange, type ComparisonParams,
  comparisonParamsSchema, type ItemBody, itemBodySchema, type ItemParams, itemParamsSchema, type ListQuery, listQuerySchema,
  type NewItemBody, newItemBodySchema, type OfferBody, offerBodySchema, type OfferParams, offerParamsSchema, parseChange, parseComparison,
} from "./request.js";
import type { PriceComparisonsService } from "./store.js";

const PATH = "/api/price-comparisons";
const COMPARISON_PATH = `${PATH}/:comparisonId`;
const ITEM_PATH = `${COMPARISON_PATH}/items/:modelId`;
const OFFER_PATH = `${ITEM_PATH}/offers/:offerModelId`;
const COLLECTION_PATH = `${COMPARISON_PATH}/collection`;
const NO_COMPARISON = { error: "no such comparison" };

function sendFailure(reply: FastifyReply, error: unknown): FastifyReply {
  if (error instanceof ComparisonInputError) return reply.code(400).send({ error: error.message });
  if (error instanceof ComparisonNotFound) return reply.code(404).send({ error: error.message });
  if (error instanceof ComparisonFull || error instanceof AlreadyCompared || error instanceof NothingToCollect) {
    return reply.code(409).send({ error: error.message });
  }
  // The products are read as the catalogue reads them, with its bound (src/catalog/store.ts)
  if (error instanceof SearchTimedOut) return reply.code(504).send({ error: "the comparison took too long" });
  throw error;
}

export function registerPriceComparisonRoutes(app: FastifyInstance, service: PriceComparisonsService): void {
  const sendTable = async (id: number, reply: FastifyReply) => await service.table(id) ?? await reply.code(404).send(NO_COMPARISON);

  app.get<{ Querystring: ListQuery }>(PATH, {
    schema: { querystring: listQuerySchema },
  }, (request) => service.list(request.query.isArchivedShown ?? false));

  app.post<{ Body: ComparisonBody }>(PATH, {
    schema: { body: comparisonBodySchema },
  }, async (request, reply) => {
    try {
      return await reply.code(201).send(await service.create(parseComparison(request.body)));
    } catch (error) {
      return sendFailure(reply, error);
    }
  });

  app.get<{ Params: ComparisonParams }>(COMPARISON_PATH, {
    schema: { params: comparisonParamsSchema },
  }, async (request, reply) => {
    try {
      return await sendTable(request.params.comparisonId, reply);
    } catch (error) {
      return sendFailure(reply, error);
    }
  });

  app.patch<{ Params: ComparisonParams; Body: ComparisonChange }>(COMPARISON_PATH, {
    schema: { params: comparisonParamsSchema, body: changeBodySchema },
  }, async (request, reply) => {
    const id = request.params.comparisonId;
    try {
      await service.change(id, parseChange(request.body));
      return await sendTable(id, reply);
    } catch (error) {
      return sendFailure(reply, error);
    }
  });

  app.put<{ Params: ItemParams; Body: NewItemBody | null }>(ITEM_PATH, {
    schema: { params: itemParamsSchema, body: newItemBodySchema },
  }, async (request, reply) => {
    const { comparisonId, modelId } = request.params;
    try {
      return await service.add(comparisonId, modelId, request.body?.isPaired ?? true, request.body?.supplierModelId);
    } catch (error) {
      return sendFailure(reply, error);
    }
  });

  app.patch<{ Params: ItemParams; Body: ItemBody }>(ITEM_PATH, {
    schema: { params: itemParamsSchema, body: itemBodySchema },
  }, async (request, reply) => {
    const { comparisonId, modelId } = request.params;
    try {
      await service.setPaired(comparisonId, modelId, request.body.isPaired);
      return await sendTable(comparisonId, reply);
    } catch (error) {
      return sendFailure(reply, error);
    }
  });

  app.put<{ Params: OfferParams; Body: OfferBody }>(OFFER_PATH, {
    schema: { params: offerParamsSchema, body: offerBodySchema },
  }, async (request, reply) => {
    const { comparisonId, modelId, offerModelId } = request.params;
    try {
      await service.setOffer(comparisonId, modelId, offerModelId, request.body.isShown);
      return await sendTable(comparisonId, reply);
    } catch (error) {
      return sendFailure(reply, error);
    }
  });

  app.delete<{ Params: ItemParams }>(ITEM_PATH, {
    schema: { params: itemParamsSchema },
  }, async (request) => ({ isRemoved: await service.remove(request.params.comparisonId, request.params.modelId) }));
}

export function registerPriceCollectionRoutes(app: FastifyInstance, service: PriceCollectionsService): void {
  const schema = { params: comparisonParamsSchema };

  app.get<{ Params: ComparisonParams }>(COLLECTION_PATH, { schema }, async (request) => ({ run: await service.read(request.params.comparisonId) }));

  app.post<{ Params: ComparisonParams }>(COLLECTION_PATH, { schema }, async (request, reply) => {
    try {
      return { run: await service.start(request.params.comparisonId) };
    } catch (error) {
      return sendFailure(reply, error);
    }
  });

  app.delete<{ Params: ComparisonParams }>(COLLECTION_PATH, { schema }, async (request) => ({ run: await service.stop(request.params.comparisonId) }));
}
