// The offers API (docs/integrations.md, «Пропозиції»), for every signed-in role, as the orders.
//   GET   /api/orders/:orderId/offer                             the next offer as it would go out now
//   PATCH /api/orders/:orderId/offer/items/:itemId               { title?, description?, features?, printNote?, link? }: null,
//                                                                as the order or the catalogue has it; "", none
//   PUT   /api/orders/:orderId/offer/items/:itemId/photos        { photos: [{ photoId } or { ownId }] }, the main one first
//   POST  /api/orders/:orderId/offer/items/:itemId/photos        { image: data URL of a JPEG or PNG }: 201, the last one
//   GET   /api/orders/:orderId/offer/items/:itemId/photos/<id>.jpg   a photo the user added
//   POST  /api/orders/:orderId/offer/preview                     { validUntil, productionTime, version }: the PDF, no number
//   POST  /api/orders/:orderId/offers                            the same body: gives the offer its number, 201 { offer }
//   GET   /api/orders/:orderId/offers                            { offers }, the newest first
//   GET   /api/offers/:offerId/pdf                               the PDF as it was given
// A change answers with the draft after it. 400 for a body it cannot take, 404 for what is not there, 409 for an order that
// gives no offer as it is, its text starting with the reason (src/offers/errors.ts). Behind the login, registered in the
// signed-in scope of src/app.ts. The log has ids, numbers and field names, never a text, a price or a client.
import type { FastifyInstance, FastifyReply } from "fastify";
import { signedInUser } from "../auth/routes.js";
import { today } from "../documents/days.js";
import { pdfLimit, pdfReply } from "../documents/pdf-reply.js";
import { OrderNotFound } from "../orders/errors.js";
import { type OrderItemParams, orderItemParamsSchema, type OrderParams, orderParamsSchema } from "../orders/request.js";
import { OfferConflict, OfferInputError, OfferNotFound } from "./errors.js";
import { makeOwnPhoto } from "./pictures.js";
import {
  addPhotoBodySchema, changeTextBodySchema, choosePhotosBodySchema, type OfferBody, offerBodySchema, type OfferParams, offerParamsSchema,
  type OfferPhotoParams, offerPhotoParamsSchema, parseTerms, parseTextChange, PHOTO_BODY_LIMIT_BYTES, type PhotoChoice, type TextChange,
} from "./request.js";
import type { OffersService } from "./store.js";

const BODY_LIMIT_BYTES = 32_768;
const DRAFT = "/api/orders/:orderId/offer";
const ITEM = `${DRAFT}/items/:itemId`;
const OFFERS = "/api/orders/:orderId/offers";
const CREATED = 201;
const OK = 200;

function sendFailure(reply: FastifyReply, error: unknown): FastifyReply {
  if (error instanceof OfferInputError) return reply.code(400).send({ error: error.message });
  if (error instanceof OfferNotFound || error instanceof OrderNotFound) return reply.code(404).send({ error: error.message });
  if (error instanceof OfferConflict) return reply.code(409).send({ error: error.message });
  throw error;
}

async function answer(reply: FastifyReply, work: () => Promise<object>, status = OK): Promise<FastifyReply> {
  try {
    return await reply.code(status).send(await work());
  } catch (error) {
    return sendFailure(reply, error);
  }
}

function registerItemRoutes(app: FastifyInstance, service: OffersService): void {
  app.patch<{ Params: OrderItemParams; Body: TextChange }>(ITEM, {
    bodyLimit: BODY_LIMIT_BYTES, schema: { params: orderItemParamsSchema, body: changeTextBodySchema },
  }, (request, reply) => answer(reply, async () => {
    const userId = signedInUser(request).id;
    const draft = await service.changeTexts(request.params, parseTextChange(request.body), userId);
    request.log.info({ userId, ...request.params, fields: Object.keys(request.body) }, "offer texts changed");
    return draft;
  }));

  app.put<{ Params: OrderItemParams; Body: { photos: PhotoChoice[] } }>(`${ITEM}/photos`, {
    bodyLimit: BODY_LIMIT_BYTES, schema: { params: orderItemParamsSchema, body: choosePhotosBodySchema },
  }, (request, reply) => answer(reply, async () => {
    const userId = signedInUser(request).id;
    const draft = await service.choosePhotos(request.params, request.body.photos, userId);
    request.log.info({ userId, ...request.params, photos: request.body.photos.length }, "offer photos chosen");
    return draft;
  }));

  app.post<{ Params: OrderItemParams; Body: { image: string } }>(`${ITEM}/photos`, {
    bodyLimit: PHOTO_BODY_LIMIT_BYTES, schema: { params: orderItemParamsSchema, body: addPhotoBodySchema },
  }, (request, reply) => answer(reply, async () => {
    const userId = signedInUser(request).id;
    const { image } = request.body;
    const jpeg = await makeOwnPhoto(Buffer.from(image.slice(image.indexOf(",") + 1), "base64"));
    const draft = await service.addPhoto(request.params, jpeg, userId);
    request.log.info({ userId, ...request.params, bytes: jpeg.length }, "offer photo added");
    return draft;
  }, CREATED));

  app.get<{ Params: OfferPhotoParams }>(`${ITEM}/photos/:file`, {
    schema: { params: offerPhotoParamsSchema },
  }, async (request, reply) => {
    const { orderId, itemId, file } = request.params;
    const jpeg = await service.ownPhoto({ orderId, itemId }, Number.parseInt(file, 10));
    if (!jpeg) return reply.code(404).send({ error: "Not Found" });
    return reply.header("content-type", "image/jpeg").header("x-content-type-options", "nosniff").send(jpeg);
  });
}

export function registerOfferRoutes(app: FastifyInstance, service: OffersService): void {
  const onRequest = pdfLimit();

  app.get<{ Params: OrderParams }>(DRAFT, {
    schema: { params: orderParamsSchema },
  }, (request, reply) => answer(reply, () => service.draft(request.params.orderId, signedInUser(request).id)));

  app.post<{ Params: OrderParams; Body: OfferBody }>(`${DRAFT}/preview`, {
    onRequest, bodyLimit: BODY_LIMIT_BYTES, schema: { params: orderParamsSchema, body: offerBodySchema },
  }, async (request, reply) => {
    try {
      const pdf = await service.preview(request.params.orderId, parseTerms(request.body, today()), request.body.version, signedInUser(request).id);
      return pdfReply(reply, "Angebot-Entwurf", pdf);
    } catch (error) {
      return sendFailure(reply, error);
    }
  });

  app.post<{ Params: OrderParams; Body: OfferBody }>(OFFERS, {
    onRequest, bodyLimit: BODY_LIMIT_BYTES, schema: { params: orderParamsSchema, body: offerBodySchema },
  }, (request, reply) => answer(reply, async () => {
    const { orderId } = request.params;
    const userId = signedInUser(request).id;
    const offer = await service.issue(orderId, parseTerms(request.body, today()), request.body.version, userId);
    request.log.info({ userId, orderId, offerId: offer.id, number: offer.number }, "offer given");
    return { offer };
  }, CREATED));

  app.get<{ Params: OrderParams }>(OFFERS, {
    schema: { params: orderParamsSchema },
  }, (request, reply) => answer(reply, async () => ({ offers: await service.offers(request.params.orderId) })));

  app.get<{ Params: OfferParams }>("/api/offers/:offerId/pdf", { schema: { params: offerParamsSchema } }, async (request, reply) => {
    const file = await service.file(request.params.offerId);
    return file ? pdfReply(reply, file.number, file.pdf) : reply.code(404).send({ error: "Not Found" });
  });

  registerItemRoutes(app, service);
}
