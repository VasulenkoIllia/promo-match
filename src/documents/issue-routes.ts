// The routes every document made of the offer approved has (docs/integrations.md, «Документи»): what was given, the next
// one as it would go out now, its preview, the giving itself, and the PDF as it was given.
import type { FastifyInstance, FastifyReply } from "fastify";
import { signedInUser } from "../auth/routes.js";
import { OrderNotFound } from "../orders/errors.js";
import { type OrderParams, orderParamsSchema } from "../orders/request.js";
import { DocumentConflict, DocumentInputError, DocumentNotFound } from "./errors.js";
import { pdfLimit, pdfReply } from "./pdf-reply.js";

const MAX_ID = 2_147_483_647;
export const DOCUMENT_BODY_LIMIT_BYTES = 16_384;
const OK = 200;
export const CREATED = 201;

// 400 for what cannot be taken, 404 for what is not there, 409 for an order that gives no document as it is, its text
// starting with the reason
export function sendFailure(reply: FastifyReply, error: unknown): FastifyReply {
  if (error instanceof DocumentInputError) return reply.code(400).send({ error: error.message });
  if (error instanceof DocumentNotFound || error instanceof OrderNotFound) return reply.code(404).send({ error: error.message });
  if (error instanceof DocumentConflict) return reply.code(409).send({ error: error.message });
  throw error;
}

export async function answer(reply: FastifyReply, work: () => Promise<object>, status = OK): Promise<FastifyReply> {
  try {
    return await reply.code(status).send(await work());
  } catch (error) {
    return sendFailure(reply, error);
  }
}

// A document given, as the client has it
export interface DocumentFile {
  number: string;
  pdf: Buffer;
}

// What the store of a kind of document does for its routes. OrderNotFound: no such order; DocumentConflict: as it is, the
// order gives no such document
export interface GivingService<Terms, Head> {
  // The next one, as it would go out now
  draft(orderId: number, userId: number): Promise<object>;
  // version: of the draft the user has seen. The same PDF without a number, which it does not take
  preview(orderId: number, terms: Terms, version: string, userId: number): Promise<Buffer>;
  issue(orderId: number, terms: Terms, version: string, userId: number): Promise<Head>;
}

export interface IssueService<Terms, Head> extends GivingService<Terms, Head> {
  // Those given, the newest first, and whether there may be a next one
  given(orderId: number): Promise<object>;
  file(id: number): Promise<DocumentFile | null>;
}

interface DocumentKind<Body, Terms> {
  // In the addresses: /api/orders/:orderId/<one> is the next one, …/<many> and /api/<many>/:id/pdf those given
  one: string;
  many: string;
  // Of the document in the answer that gives it
  key: string;
  // The name of a preview's file, in German
  draftName: string;
  bodySchema: object;
  parse: (body: Body) => Terms;
}

export const fileParamsSchema = {
  type: "object", required: ["documentId"], properties: { documentId: { type: "integer", minimum: 1, maximum: MAX_ID } },
} as const;

// The next document of a kind: its draft, its preview and the giving. Behind the login, registered in the signed-in scope of
// src/app.ts. The log has ids and numbers, never a text, a price or a client
export function registerGivingRoutes<Body extends { version: string }, Terms, Head extends { id: number; number: string }>(
  app: FastifyInstance, service: GivingService<Terms, Head>, { one, many, key, draftName, bodySchema, parse }: DocumentKind<Body, Terms>,
): void {
  const draft = `/api/orders/:orderId/${one}`;
  const options = { onRequest: pdfLimit(), bodyLimit: DOCUMENT_BODY_LIMIT_BYTES, schema: { params: orderParamsSchema, body: bodySchema } };

  app.get<{ Params: OrderParams }>(draft, { schema: { params: orderParamsSchema } }, (request, reply) =>
    answer(reply, () => service.draft(request.params.orderId, signedInUser(request).id)));

  app.post<{ Params: OrderParams }>(`${draft}/preview`, options, async (request, reply) => {
    // Of the shape the schema above lets through
    const body = request.body as Body;
    try {
      return pdfReply(reply, draftName, await service.preview(request.params.orderId, parse(body), body.version, signedInUser(request).id));
    } catch (error) {
      return sendFailure(reply, error);
    }
  });

  app.post<{ Params: OrderParams }>(`/api/orders/:orderId/${many}`, options, (request, reply) => answer(reply, async () => {
    const body = request.body as Body;
    const { orderId } = request.params;
    const userId = signedInUser(request).id;
    const head = await service.issue(orderId, parse(body), body.version, userId);
    request.log.info({ userId, orderId, documentId: head.id, number: head.number }, `${one} given`);
    return { [key]: head };
  }, CREATED));
}

// All of a kind: the next one, as above, those given, and each as its PDF
export function registerIssueRoutes<Body extends { version: string }, Terms, Head extends { id: number; number: string }>(
  app: FastifyInstance, service: IssueService<Terms, Head>, kind: DocumentKind<Body, Terms>,
): void {
  const { many } = kind;
  registerGivingRoutes(app, service, kind);

  app.get<{ Params: OrderParams }>(`/api/orders/:orderId/${many}`, { schema: { params: orderParamsSchema } }, (request, reply) =>
    answer(reply, () => service.given(request.params.orderId)));

  app.get<{ Params: { documentId: number } }>(`/api/${many}/:documentId/pdf`, { schema: { params: fileParamsSchema } }, async (request, reply) => {
    const file = await service.file(request.params.documentId);
    return file ? pdfReply(reply, file.number, file.pdf) : reply.code(404).send({ error: "Not Found" });
  });
}
