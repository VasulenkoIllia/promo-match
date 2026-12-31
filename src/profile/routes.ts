// «Мій акаунт» (docs/integrations.md, «Документи»): the signed-in user's own name and photo for the documents. Nobody's
// but their own: the user is the session's, never a parameter.
//   GET    /api/profile                      { name, photoUrl }
//   PUT    /api/profile                      { name }; null or blank clears it
//   PUT    /api/profile/photo                { image: data URL of a JPEG or PNG }; 400 when it cannot be used
//   DELETE /api/profile/photo
//   GET    /api/profile/photo/<sha256>.jpg   the photo; 404 for another one
// Behind the login, registered in the signed-in scope of src/app.ts.
import type { FastifyInstance } from "fastify";
import { signedInUser } from "../auth/routes.js";
import { ProfileInputError } from "./errors.js";
import { PROFILE_PHOTO_PATH, type ProfileService } from "./store.js";

const MAX_NAME_CHARS = 100;
// The screen sends a JPEG of at most 1024 px a side, a few hundred kilobytes
const PHOTO_BODY_LIMIT_BYTES = 4 * 1024 * 1024;
const PHOTO_CACHE = "private, max-age=31536000, immutable";

const nameBodySchema = {
  type: "object",
  additionalProperties: false,
  required: ["name"],
  properties: { name: { type: ["string", "null"], maxLength: MAX_NAME_CHARS, pattern: "^[^\\u0000]*$" } },
} as const;

const photoBodySchema = {
  type: "object",
  additionalProperties: false,
  required: ["image"],
  properties: { image: { type: "string", pattern: "^data:image/(?:jpeg|png);base64,[A-Za-z0-9+/]+={0,2}$" } },
} as const;

const photoParamsSchema = {
  type: "object", required: ["file"], properties: { file: { type: "string", pattern: "^[0-9a-f]{64}\\.jpg$" } },
} as const;

export function registerProfileRoutes(app: FastifyInstance, service: ProfileService): void {
  app.get("/api/profile", (request) => service.read(signedInUser(request).id));

  app.put<{ Body: { name: string | null } }>("/api/profile", { schema: { body: nameBodySchema } }, (request) =>
    service.saveName(signedInUser(request).id, request.body.name?.replaceAll(/\s+/g, " ").trim() || null));

  app.put<{ Body: { image: string } }>("/api/profile/photo", {
    bodyLimit: PHOTO_BODY_LIMIT_BYTES, schema: { body: photoBodySchema },
  }, async (request, reply) => {
    const { image } = request.body;
    try {
      return await service.savePhoto(signedInUser(request).id, Buffer.from(image.slice(image.indexOf(",") + 1), "base64"));
    } catch (error) {
      if (error instanceof ProfileInputError) return reply.code(400).send({ error: error.message });
      throw error;
    }
  });

  app.delete("/api/profile/photo", (request) => service.removePhoto(signedInUser(request).id));

  app.get<{ Params: { file: string } }>(`${PROFILE_PHOTO_PATH}:file`, {
    schema: { params: photoParamsSchema },
    // After the scope's own no-store: a photo has a name of its own, so the browser keeps it, for this user only
    onSend: (_request, reply, payload, done) => {
      if (reply.statusCode === 200) void reply.header("cache-control", PHOTO_CACHE);
      done(null, payload);
    },
  }, async (request, reply) => {
    const bytes = await service.photo(signedInUser(request).id, request.params.file.replace(".jpg", ""));
    if (!bytes) return reply.code(404).send({ error: "Not Found" });
    return reply.header("content-type", "image/jpeg").header("x-content-type-options", "nosniff").send(bytes);
  });
}
