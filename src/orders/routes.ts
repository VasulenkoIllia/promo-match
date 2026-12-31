// The orders API (docs/integrations.md, «Замовлення»), for every signed-in role, as «Клієнти».
//   POST   /api/orders/page                                         { text?, status?, page? }: a page of 50, the newest first.
//                                                                   A POST, as the text looked for may be a client's name
//   POST   /api/orders                                              { clientId }: 201 with the order
//   GET    /api/orders/:orderId                                     the order with its products, prices and sums
//   PATCH  /api/orders/:orderId                                     { clientId?, status? }
//   POST   /api/orders/:orderId/items                               { ownProductId?, modelId?, sku?, quantities }: 201
//   PATCH  /api/orders/:orderId/items/:itemId                       { discountPercent }
//   DELETE /api/orders/:orderId/items/:itemId
//   POST   /api/orders/:orderId/items/:itemId/quantities            { quantity }: 201
//   PATCH  /api/orders/:orderId/items/:itemId/quantities/:quantityId   those to change (src/orders/request.ts)
//   POST   /api/orders/:orderId/items/:itemId/quantities/:quantityId/list-price   the supplier's price as it is now, no body
//   DELETE /api/orders/:orderId/items/:itemId/quantities/:quantityId
// Every change answers with the whole order, computed anew. 400 for a body it cannot take, 404 for what is not there, 409
// for what the order does not take as it is. Behind the login, registered in the signed-in scope of src/app.ts. The log
// names orders by id and fields by name, never a price or a client.
import type { FastifyInstance, FastifyReply } from "fastify";
import { signedInUser } from "../auth/routes.js";
import { OrderConflict, OrderInputError, OrderNotFound } from "./errors.js";
import {
  changeItemBodySchema, changeOrderBodySchema, changeQuantityBodySchema, type ItemChange, newItemBodySchema, type NewItemBody,
  newOrderBodySchema, newQuantityBodySchema, type OrderChange, type OrderItemParams, orderItemParamsSchema, type OrderParams,
  orderParamsSchema, type OrderQuantityParams, orderQuantityParamsSchema, type OrdersPageBody, ordersPageBodySchema, parseItemChange,
  parseNewItem, parseOrdersQuery, parseQuantityChange, type QuantityChange,
} from "./request.js";
import type { OrdersService } from "./store.js";

const BODY_LIMIT_BYTES = 8_192;
const PATH = "/api/orders";
const ITEM = `${PATH}/:orderId/items/:itemId`;
const QUANTITY = `${ITEM}/quantities/:quantityId`;
const CREATED = 201;
const OK = 200;

function sendFailure(reply: FastifyReply, error: unknown): FastifyReply {
  if (error instanceof OrderInputError) return reply.code(400).send({ error: error.message });
  if (error instanceof OrderNotFound) return reply.code(404).send({ error: error.message });
  if (error instanceof OrderConflict) return reply.code(409).send({ error: error.message });
  throw error;
}

async function answer(reply: FastifyReply, work: () => Promise<object>, status = OK): Promise<FastifyReply> {
  try {
    return await reply.code(status).send(await work());
  } catch (error) {
    return sendFailure(reply, error);
  }
}

function registerItemRoutes(app: FastifyInstance, service: OrdersService): void {
  app.post<{ Params: OrderParams; Body: NewItemBody }>(`${PATH}/:orderId/items`, {
    bodyLimit: BODY_LIMIT_BYTES, schema: { params: orderParamsSchema, body: newItemBodySchema },
  }, (request, reply) => answer(reply, async () => {
    const { orderId } = request.params;
    const order = await service.addItem(orderId, parseNewItem(request.body));
    request.log.info({ userId: signedInUser(request).id, orderId }, "order product added");
    return order;
  }, CREATED));

  app.patch<{ Params: OrderItemParams; Body: ItemChange }>(ITEM, {
    bodyLimit: BODY_LIMIT_BYTES, schema: { params: orderItemParamsSchema, body: changeItemBodySchema },
  }, (request, reply) => answer(reply, async () => {
    const order = await service.changeItem(request.params, parseItemChange(request.body));
    request.log.info({ userId: signedInUser(request).id, ...request.params, fields: Object.keys(request.body) }, "order product changed");
    return order;
  }));

  app.delete<{ Params: OrderItemParams }>(ITEM, { schema: { params: orderItemParamsSchema } }, (request, reply) => answer(reply, async () => {
    const order = await service.removeItem(request.params);
    request.log.info({ userId: signedInUser(request).id, ...request.params }, "order product removed");
    return order;
  }));
}

function registerQuantityRoutes(app: FastifyInstance, service: OrdersService): void {
  app.post<{ Params: OrderItemParams; Body: { quantity: number } }>(`${ITEM}/quantities`, {
    bodyLimit: BODY_LIMIT_BYTES, schema: { params: orderItemParamsSchema, body: newQuantityBodySchema },
  }, (request, reply) => answer(reply, async () => {
    const order = await service.addQuantity(request.params, request.body.quantity);
    request.log.info({ userId: signedInUser(request).id, ...request.params }, "order quantity added");
    return order;
  }, CREATED));

  app.patch<{ Params: OrderQuantityParams; Body: QuantityChange }>(QUANTITY, {
    bodyLimit: BODY_LIMIT_BYTES, schema: { params: orderQuantityParamsSchema, body: changeQuantityBodySchema },
  }, (request, reply) => answer(reply, async () => {
    const order = await service.changeQuantity(request.params, parseQuantityChange(request.body));
    request.log.info({ userId: signedInUser(request).id, ...request.params, fields: Object.keys(request.body) }, "order quantity changed");
    return order;
  }));

  app.post<{ Params: OrderQuantityParams }>(`${QUANTITY}/list-price`, {
    schema: { params: orderQuantityParamsSchema },
  }, (request, reply) => answer(reply, async () => {
    const order = await service.takeListPrice(request.params);
    request.log.info({ userId: signedInUser(request).id, ...request.params }, "order price list read");
    return order;
  }));

  app.delete<{ Params: OrderQuantityParams }>(QUANTITY, {
    schema: { params: orderQuantityParamsSchema },
  }, (request, reply) => answer(reply, async () => {
    const order = await service.removeQuantity(request.params);
    request.log.info({ userId: signedInUser(request).id, ...request.params }, "order quantity removed");
    return order;
  }));
}

export function registerOrderRoutes(app: FastifyInstance, service: OrdersService): void {
  app.post<{ Body: OrdersPageBody }>(`${PATH}/page`, {
    bodyLimit: BODY_LIMIT_BYTES, schema: { body: ordersPageBodySchema },
  }, (request, reply) => answer(reply, async () => service.page(parseOrdersQuery(request.body))));

  app.post<{ Body: { clientId: number } }>(PATH, {
    bodyLimit: BODY_LIMIT_BYTES, schema: { body: newOrderBodySchema },
  }, (request, reply) => answer(reply, async () => {
    const order = await service.create(request.body.clientId);
    request.log.info({ userId: signedInUser(request).id, orderId: order.id }, "order made");
    return order;
  }, CREATED));

  app.get<{ Params: OrderParams }>(`${PATH}/:orderId`, {
    schema: { params: orderParamsSchema },
  }, (request, reply) => answer(reply, () => service.order(request.params.orderId)));

  app.patch<{ Params: OrderParams; Body: OrderChange }>(`${PATH}/:orderId`, {
    bodyLimit: BODY_LIMIT_BYTES, schema: { params: orderParamsSchema, body: changeOrderBodySchema },
  }, (request, reply) => answer(reply, async () => {
    const { orderId } = request.params;
    const order = await service.change(orderId, request.body);
    request.log.info({ userId: signedInUser(request).id, orderId, fields: Object.keys(request.body) }, "order changed");
    return order;
  }));

  registerItemRoutes(app, service);
  registerQuantityRoutes(app, service);
}
