// The delivery notes of an order (docs/integrations.md, «Накладні»), for every signed-in role, as the orders.
//   GET  /api/orders/:orderId/delivery-notes            { deliveryNotes, isOutdated, isReady }, the newest first
//   GET  /api/orders/:orderId/delivery-note             the next one as it would go out now
//   POST /api/orders/:orderId/delivery-note/preview     { deliveryAddress, version }: the PDF, no number
//   POST /api/orders/:orderId/delivery-notes            the same body: gives it its number, 201 { deliveryNote }
//   GET  /api/delivery-notes/:documentId/pdf            the PDF as it was given
// The statuses and the log: src/documents/issue-routes.ts.
import type { FastifyInstance } from "fastify";
import { registerIssueRoutes } from "../documents/issue-routes.js";
import { parseAddress } from "../documents/request.js";
import { type DeliveryNoteBody, deliveryNoteBodySchema } from "./request.js";
import type { DeliveryNotesService } from "./store.js";

export function registerDeliveryNoteRoutes(app: FastifyInstance, service: DeliveryNotesService): void {
  registerIssueRoutes(app, service, {
    one: "delivery-note", many: "delivery-notes", key: "deliveryNote", draftName: "Lieferschein-Entwurf", bodySchema: deliveryNoteBodySchema,
    parse: ({ deliveryAddress }: DeliveryNoteBody) => ({ deliveryAddress: parseAddress(deliveryAddress) }),
  });
}
