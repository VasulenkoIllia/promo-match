// How the competitors are read (src/competitors/settings-service.ts), on «Постачальники»:
//   GET /api/competitors/settings                 { competitors, limits }: every signed-in user, all the competitors the
//                                                 code knows; limits, what a run may cost, and each one's `server`, its
//                                                 source and photo hosts, for an admin, else null
//   PUT /api/admin/competitors/:code/settings     { name, isImportOn, isNightlyEmbedOn, seen: { name, serviceSource,
//                                                 isImportOn, isNightlyEmbedOn } }: all of them, the admin's alone (the
//                                                 admin scope of src/app.ts); 200 with the saved competitor, 400 for a name out of
//                                                 its form or an import without a source, 404 for a competitor that does
//                                                 not exist or is not set up in the database yet, 409 when the
//                                                 switches, the source or a name being changed are no longer as seen
// The source and the photo hosts are never set here. The next job reads the switches; both spend money.
import type { FastifyInstance } from "fastify";
import { signedInUser } from "../auth/routes.js";
import { type CodeParams, codeParamsSchema } from "../suppliers/settings-routes.js";
import {
  CompetitorConflictError, type CompetitorInput, CompetitorInputError, type CompetitorSettingsService, MAX_NAME_CHARS,
} from "./settings-service.js";

const SAVE_BODY_LIMIT_BYTES = 2_048;
const MAX_SOURCE_CHARS = 64;

// enum without type: "false", null or 0 is refused, not coerced into a switch that spends money
const SWITCH = { enum: [true, false] } as const;
const SWITCHES = { isImportOn: SWITCH, isNightlyEmbedOn: SWITCH } as const;
const saveBodySchema = {
  type: "object",
  additionalProperties: false,
  required: ["name", "isImportOn", "isNightlyEmbedOn", "seen"],
  properties: {
    name: { type: "string", minLength: 1, maxLength: MAX_NAME_CHARS },
    ...SWITCHES,
    seen: {
      type: "object", additionalProperties: false, required: ["name", "serviceSource", "isImportOn", "isNightlyEmbedOn"],
      properties: { name: { type: "string" }, serviceSource: { type: ["string", "null"], maxLength: MAX_SOURCE_CHARS }, ...SWITCHES },
    },
  },
} as const;

// In the signed-in scope
export function registerCompetitorSettingsRoutes(app: FastifyInstance, service: CompetitorSettingsService): void {
  app.get("/api/competitors/settings", async (request) => {
    const competitors = await service.list();
    return signedInUser(request).role === "admin" ? { competitors, limits: service.limits }
      : { competitors: competitors.map((each) => ({ ...each, server: null })), limits: null };
  });
}

// In the admin scope
export function registerAdminCompetitorSettingsRoutes(app: FastifyInstance, service: CompetitorSettingsService): void {
  app.put<{ Params: CodeParams; Body: CompetitorInput }>("/api/admin/competitors/:code/settings", {
    bodyLimit: SAVE_BODY_LIMIT_BYTES, schema: { params: codeParamsSchema, body: saveBodySchema },
  }, async (request, reply) => {
    const admin = signedInUser(request);
    const { code } = request.params;
    const { isImportOn, isNightlyEmbedOn } = request.body;
    try {
      const saved = await service.save(code, request.body, admin.id);
      if (!saved) return await reply.code(404).send({ error: "no such competitor set up" });
      request.log.info({ userId: admin.id, code, isImportOn, isNightlyEmbedOn }, "competitor settings saved");
      return saved;
    } catch (error) {
      if (error instanceof CompetitorInputError) return reply.code(400).send({ error: error.message });
      if (error instanceof CompetitorConflictError) return reply.code(409).send({ error: error.message });
      throw error;
    }
  });
}
