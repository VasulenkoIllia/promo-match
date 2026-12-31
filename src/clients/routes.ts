// The clients API (docs/integrations.md, «Документи»), for every signed-in role, as «Наш склад».
//   POST  /api/clients/page        { text?, isArchivedShown?, page? }: a page of 50, the newest first. A POST, as the text
//                                  looked for is personal data, which a URL would leave in the logs of a proxy
//   POST  /api/clients             { kind, ... }: 201 with the client and the number it was given; 400 without a name
//   PATCH /api/clients/:clientId   the fields to change, isArchived among them; 200 with the client, 400, 404
// Behind the login, registered in the signed-in scope of src/app.ts. The log names a client by id only.
import type { FastifyInstance, FastifyReply } from "fastify";
import { signedInUser } from "../auth/routes.js";
import { ClientInputError, ClientNotFound } from "./errors.js";
import {
  changeClientBodySchema, type ClientBody, type ClientParams, clientParamsSchema, type ClientsPageBody, clientsPageBodySchema,
  newClientBodySchema, parseClientChange, parseClientsQuery,
} from "./request.js";
import type { ClientsService } from "./store.js";

// Ten texts of 200 characters at four bytes each, with the rest
const BODY_LIMIT_BYTES = 16_384;

function sendFailure(reply: FastifyReply, error: unknown): FastifyReply {
  if (error instanceof ClientInputError) return reply.code(400).send({ error: error.message });
  if (error instanceof ClientNotFound) return reply.code(404).send({ error: error.message });
  throw error;
}

export function registerClientRoutes(app: FastifyInstance, service: ClientsService): void {
  app.post<{ Body: ClientsPageBody }>("/api/clients/page", {
    bodyLimit: BODY_LIMIT_BYTES, schema: { body: clientsPageBodySchema },
  }, async (request, reply) => {
    try {
      return await service.page(parseClientsQuery(request.body));
    } catch (error) {
      return sendFailure(reply, error);
    }
  });

  app.post<{ Body: ClientBody }>("/api/clients", {
    bodyLimit: BODY_LIMIT_BYTES, schema: { body: newClientBodySchema },
  }, async (request, reply) => {
    try {
      const client = await service.create(parseClientChange(request.body));
      request.log.info({ userId: signedInUser(request).id, clientId: client.id }, "client made");
      return await reply.code(201).send(client);
    } catch (error) {
      return sendFailure(reply, error);
    }
  });

  app.patch<{ Params: ClientParams; Body: ClientBody }>("/api/clients/:clientId", {
    bodyLimit: BODY_LIMIT_BYTES, schema: { params: clientParamsSchema, body: changeClientBodySchema },
  }, async (request, reply) => {
    const { clientId } = request.params;
    try {
      const client = await service.change(clientId, parseClientChange(request.body));
      request.log.info({ userId: signedInUser(request).id, clientId, fields: Object.keys(request.body) }, "client changed");
      return client;
    } catch (error) {
      return sendFailure(reply, error);
    }
  });
}
