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
//   GET    /api/confirmations/:documentId/pdf             the PDF as it was given
// The statuses, the log and the last five: src/documents/issue-routes.ts.
import type { FastifyInstance } from "fastify";
import { signedInUser } from "../auth/routes.js";
import { answer, DOCUMENT_BODY_LIMIT_BYTES, registerIssueRoutes } from "../documents/issue-routes.js";
import { type OfferParams, offerParamsSchema } from "../offers/request.js";
import { type OrderParams, orderParamsSchema } from "../orders/request.js";
import { type ApprovalBody, approvalBodySchema, type ConfirmationBody, confirmationBodySchema, parseDelivery } from "./request.js";
import type { ConfirmationsService } from "./store.js";

const APPROVAL = "/api/orders/:orderId/approval";

export function registerConfirmationRoutes(app: FastifyInstance, service: ConfirmationsService): void {
  registerIssueRoutes(app, service, {
    one: "confirmation", many: "confirmations", key: "confirmation", draftName: "Auftragsbestaetigung-Entwurf", bodySchema: confirmationBodySchema,
    parse: (body: ConfirmationBody) => parseDelivery(body),
  });

  app.get<{ Params: OfferParams }>("/api/offers/:offerId/quantities", {
    schema: { params: offerParamsSchema },
  }, (request, reply) => answer(reply, () => service.choices(request.params.offerId)));

  app.put<{ Params: OrderParams; Body: ApprovalBody }>(APPROVAL, {
    bodyLimit: DOCUMENT_BODY_LIMIT_BYTES, schema: { params: orderParamsSchema, body: approvalBodySchema },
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
