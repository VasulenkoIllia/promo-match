// The approval of an offer and the confirmations of an order (docs/integrations.md, «Підтвердження»), for every signed-in
// role, as the orders.
//   GET    /api/offers/:offerId/quantities                what the client may choose from: each product's quantities and prices
//   PUT    /api/orders/:orderId/approval                  { offerId, quantities }: this offer, in place of the one before
//   DELETE /api/orders/:orderId/approval                  none, while no confirmation is given
//   GET    /api/orders/:orderId/confirmations             { approved, confirmations, isOutdated }, the newest first; the two
//                                                         above answer with the same
//   GET    /api/orders/:orderId/confirmation              the next confirmation as it would go out now
//   POST   /api/orders/:orderId/confirmation/preview      { deliveryTime, deliveryAddress, comment, version }: the PDF, no number
//   POST   /api/orders/:orderId/confirmations             the same body: gives it its number, 201 { confirmation }
//   GET    /api/confirmations/:confirmationId/pdf         the PDF as it was given
// 400 for a body it cannot take, 404 for what is not there, 409 for an order that gives no confirmation as it is, its text
// starting with the reason (src/confirmations/errors.ts). Behind the login, registered in the signed-in scope of src/app.ts.
// The log has ids and numbers, never a text, a price or a client.
import type { FastifyInstance, FastifyReply } from "fastify";
import { signedInUser } from "../auth/routes.js";
import { pdfLimit, pdfReply } from "../documents/pdf-reply.js";
import { type OfferParams, offerParamsSchema } from "../offers/request.js";
import { OrderNotFound } from "../orders/errors.js";
import { type OrderParams, orderParamsSchema } from "../orders/request.js";
import { ConfirmationConflict, ConfirmationInputError, ConfirmationNotFound } from "./errors.js";
import {
  type ApprovalBody, approvalBodySchema, type ConfirmationBody, confirmationBodySchema, type ConfirmationParams, confirmationParamsSchema, parseDelivery,
} from "./request.js";
import type { ConfirmationsService } from "./store.js";

const BODY_LIMIT_BYTES = 16_384;
const APPROVAL = "/api/orders/:orderId/approval";
const DRAFT = "/api/orders/:orderId/confirmation";
const CONFIRMATIONS = "/api/orders/:orderId/confirmations";
const CREATED = 201;
const OK = 200;

function sendFailure(reply: FastifyReply, error: unknown): FastifyReply {
  if (error instanceof ConfirmationInputError) return reply.code(400).send({ error: error.message });
  if (error instanceof ConfirmationNotFound || error instanceof OrderNotFound) return reply.code(404).send({ error: error.message });
  if (error instanceof ConfirmationConflict) return reply.code(409).send({ error: error.message });
  throw error;
}

async function answer(reply: FastifyReply, work: () => Promise<object>, status = OK): Promise<FastifyReply> {
  try {
    return await reply.code(status).send(await work());
  } catch (error) {
    return sendFailure(reply, error);
  }
}

function registerApprovalRoutes(app: FastifyInstance, service: ConfirmationsService): void {
  app.get<{ Params: OfferParams }>("/api/offers/:offerId/quantities", {
    schema: { params: offerParamsSchema },
  }, (request, reply) => answer(reply, () => service.choices(request.params.offerId)));

  app.put<{ Params: OrderParams; Body: ApprovalBody }>(APPROVAL, {
    bodyLimit: BODY_LIMIT_BYTES, schema: { params: orderParamsSchema, body: approvalBodySchema },
  }, (request, reply) => answer(reply, async () => {
    const { orderId } = request.params;
    const state = await service.approve(orderId, request.body);
    request.log.info({ userId: signedInUser(request).id, orderId, offerId: request.body.offerId }, "offer approved");
    return state;
  }));

  app.delete<{ Params: OrderParams }>(APPROVAL, {
    schema: { params: orderParamsSchema },
  }, (request, reply) => answer(reply, async () => {
    const { orderId } = request.params;
    const state = await service.withdraw(orderId);
    request.log.info({ userId: signedInUser(request).id, orderId }, "offer approval withdrawn");
    return state;
  }));
}

export function registerConfirmationRoutes(app: FastifyInstance, service: ConfirmationsService): void {
  const onRequest = pdfLimit();
  const options = { onRequest, bodyLimit: BODY_LIMIT_BYTES, schema: { params: orderParamsSchema, body: confirmationBodySchema } };

  app.get<{ Params: OrderParams }>(CONFIRMATIONS, {
    schema: { params: orderParamsSchema },
  }, (request, reply) => answer(reply, () => service.confirmations(request.params.orderId)));

  app.get<{ Params: OrderParams }>(DRAFT, {
    schema: { params: orderParamsSchema },
  }, (request, reply) => answer(reply, () => service.draft(request.params.orderId, signedInUser(request).id)));

  app.post<{ Params: OrderParams; Body: ConfirmationBody }>(`${DRAFT}/preview`, options, async (request, reply) => {
    try {
      const pdf = await service.preview(request.params.orderId, parseDelivery(request.body), request.body.version, signedInUser(request).id);
      return pdfReply(reply, "Auftragsbestaetigung-Entwurf", pdf);
    } catch (error) {
      return sendFailure(reply, error);
    }
  });

  app.post<{ Params: OrderParams; Body: ConfirmationBody }>(CONFIRMATIONS, options, (request, reply) => answer(reply, async () => {
    const { orderId } = request.params;
    const userId = signedInUser(request).id;
    const confirmation = await service.issue(orderId, parseDelivery(request.body), request.body.version, userId);
    request.log.info({ userId, orderId, confirmationId: confirmation.id, number: confirmation.number }, "confirmation given");
    return { confirmation };
  }, CREATED));

  app.get<{ Params: ConfirmationParams }>("/api/confirmations/:confirmationId/pdf", { schema: { params: confirmationParamsSchema } }, async (request, reply) => {
    const file = await service.file(request.params.confirmationId);
    return file ? pdfReply(reply, file.number, file.pdf) : reply.code(404).send({ error: "Not Found" });
  });

  registerApprovalRoutes(app, service);
}
