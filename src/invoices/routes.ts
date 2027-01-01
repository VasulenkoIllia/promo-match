// The invoice of an order and its payments (docs/integrations.md, «Рахунки й оплати»), for every signed-in role, as the
// orders.
//   GET    /api/orders/:orderId/invoices                       { invoices, isOutdated, isReady }, the newest first; the three of
//                                                              the payments answer with the same
//   GET    /api/orders/:orderId/invoice                        the invoice as it would go out now
//   POST   /api/orders/:orderId/invoice/preview                { deliveredOn, paymentDays, version }: the PDF, no number
//   POST   /api/orders/:orderId/invoices                       the same body: gives it its number, 201 { invoice }
//   GET    /api/invoices/:documentId/pdf                       the PDF as it was given
//   POST   /api/invoices/:invoiceId/payments                   { amount, paidOn, note, paid }: 201; paid: the sum seen before it
//   PUT    /api/invoices/:invoiceId/payments/:paymentId        { amount, paidOn, note, version }: of the payment as seen before it
//   DELETE /api/invoices/:invoiceId/payments/:paymentId?version=…
// The statuses and the log: src/documents/issue-routes.ts. Who changed a payment is in the log, by ids and without the sum.
import type { FastifyInstance } from "fastify";
import { signedInUser } from "../auth/routes.js";
import { today } from "../documents/days.js";
import { answer, CREATED, DOCUMENT_BODY_LIMIT_BYTES, registerIssueRoutes } from "../documents/issue-routes.js";
import {
  type ChangedPaymentBody, type InvoiceBody, invoiceBodySchema, type InvoiceParams, invoiceParamsSchema, type NewPaymentBody, newPaymentBodySchema, parseInvoice, parsePayment,
  paymentBodySchema, type PaymentParams, paymentParamsSchema, type PaymentVersion, paymentVersionSchema,
} from "./request.js";
import type { InvoicesService } from "./store.js";

const PAYMENTS = "/api/invoices/:invoiceId/payments";
const PAYMENT = `${PAYMENTS}/:paymentId`;

export function registerInvoiceRoutes(app: FastifyInstance, service: InvoicesService): void {
  registerIssueRoutes(app, service, {
    one: "invoice", many: "invoices", key: "invoice", draftName: "Rechnung-Entwurf", bodySchema: invoiceBodySchema,
    parse: (body: InvoiceBody) => parseInvoice(body, today()),
  });

  app.post<{ Params: InvoiceParams; Body: NewPaymentBody }>(PAYMENTS, {
    bodyLimit: DOCUMENT_BODY_LIMIT_BYTES, schema: { params: invoiceParamsSchema, body: newPaymentBodySchema },
  }, (request, reply) => answer(reply, async () => {
    const { invoiceId } = request.params;
    const { paymentId, state } = await service.addPayment(invoiceId, parsePayment(request.body, today()), request.body.paid);
    request.log.info({ userId: signedInUser(request).id, invoiceId, paymentId }, "payment added");
    return state;
  }, CREATED));

  app.put<{ Params: PaymentParams; Body: ChangedPaymentBody }>(PAYMENT, {
    bodyLimit: DOCUMENT_BODY_LIMIT_BYTES, schema: { params: paymentParamsSchema, body: paymentBodySchema },
  }, (request, reply) => answer(reply, async () => {
    const state = await service.changePayment(request.params, parsePayment(request.body, today()), request.body.version);
    request.log.info({ userId: signedInUser(request).id, ...request.params }, "payment changed");
    return state;
  }));

  app.delete<{ Params: PaymentParams; Querystring: PaymentVersion }>(PAYMENT, {
    schema: { params: paymentParamsSchema, querystring: paymentVersionSchema },
  }, (request, reply) => answer(reply, async () => {
    const state = await service.removePayment(request.params, request.query.version);
    request.log.info({ userId: signedInUser(request).id, ...request.params }, "payment removed");
    return state;
  }));
}
