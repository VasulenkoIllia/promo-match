// The reminders of an invoice not paid in time (docs/integrations.md, «Нагадування про оплату»), for every signed-in role, as the
// invoices. Those given stand with their invoice in GET /api/orders/:orderId/invoices.
//   POST /api/invoices/:invoiceId/reminder/preview   { level, left }: the next one and what is left, as seen: the PDF, no number
//   POST /api/invoices/:invoiceId/reminders          the same body: gives it its number, 201 with the invoices of the order
//   GET  /api/reminders/:documentId/pdf              the PDF as it was given
// The statuses: src/documents/issue-routes.ts. The log has ids and numbers, never a sum or a client.
import type { FastifyInstance } from "fastify";
import { signedInUser } from "../auth/routes.js";
import { answer, CREATED, DOCUMENT_BODY_LIMIT_BYTES, fileParamsSchema, sendFailure } from "../documents/issue-routes.js";
import { pdfLimit, pdfReply } from "../documents/pdf-reply.js";
import { type InvoiceParams, invoiceParamsSchema } from "../invoices/request.js";
import { type ReminderBody, reminderBodySchema } from "./request.js";
import type { RemindersService } from "./store.js";

export function registerReminderRoutes(app: FastifyInstance, service: RemindersService): void {
  const options = { onRequest: pdfLimit(), bodyLimit: DOCUMENT_BODY_LIMIT_BYTES, schema: { params: invoiceParamsSchema, body: reminderBodySchema } };

  app.post<{ Params: InvoiceParams; Body: ReminderBody }>("/api/invoices/:invoiceId/reminder/preview", options, async (request, reply) => {
    try {
      return pdfReply(reply, "Zahlungserinnerung-Entwurf", await service.preview(request.params.invoiceId, request.body, signedInUser(request).id));
    } catch (error) {
      return sendFailure(reply, error);
    }
  });

  app.post<{ Params: InvoiceParams; Body: ReminderBody }>("/api/invoices/:invoiceId/reminders", options, (request, reply) => answer(reply, async () => {
    const { invoiceId } = request.params;
    const userId = signedInUser(request).id;
    const { id, number, state } = await service.issue(invoiceId, request.body, userId);
    request.log.info({ userId, invoiceId, documentId: id, number }, "reminder given");
    return state;
  }, CREATED));

  app.get<{ Params: { documentId: number } }>("/api/reminders/:documentId/pdf", { schema: { params: fileParamsSchema } }, async (request, reply) => {
    const file = await service.file(request.params.documentId);
    return file ? pdfReply(reply, file.number, file.pdf) : reply.code(404).send({ error: "Not Found" });
  });
}
