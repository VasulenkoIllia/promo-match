// Our details, the defaults of a document and the series of numbers (docs/integrations.md, «Документи»), the admin's
// alone (the admin scope of src/app.ts):
//   GET   /api/admin/document-settings   { settings, numbering }
//   PATCH /api/admin/document-settings   { settings?, numbering? }: those changed, the rest stay; 200 with all of them,
//                                        400 for a value out of its range, a wrong IBAN or a number given already, a line for
//                                        each series that has
// The log names the fields saved, never their values: they are bank details.
import type { FastifyInstance } from "fastify";
import { signedInUser } from "../auth/routes.js";
import { NumberedKind } from "../generated/prisma/enums.js";
import { DocumentSettingsError } from "./errors.js";
import { MAX_NEXT_NUMBER, MAX_PREFIX_CHARS } from "./numbering.js";
import { type DocumentSettingsChange, type DocumentSettingsService, parseSettingsChange, SETTING_TEXTS } from "./settings.js";

const MAX_TEXT_CHARS = 200;
const MAX_VAT_PERCENT = 100;
const MAX_MARKUP_PERCENT = 1_000;
const MAX_DAYS = 365;
const BODY_LIMIT_BYTES = 32_768;
const PATH = "/api/admin/document-settings";
// No NUL: Postgres text cannot hold it
const TEXT = { type: ["string", "null"], maxLength: MAX_TEXT_CHARS, pattern: "^[^\\u0000]*$" };

const SERIES = {
  type: "object",
  additionalProperties: false,
  properties: {
    // It goes into file names and payment references: no spaces, nothing a bank's form refuses
    prefix: { type: ["string", "null"], maxLength: MAX_PREFIX_CHARS, pattern: "^[A-Za-z0-9/._-]*$" },
    nextNumber: { type: "integer", minimum: 1, maximum: MAX_NEXT_NUMBER },
  },
};

const changeBodySchema = {
  type: "object",
  additionalProperties: false,
  minProperties: 1,
  properties: {
    settings: {
      type: "object",
      additionalProperties: false,
      properties: {
        ...Object.fromEntries(SETTING_TEXTS.map((key) => [key, TEXT])),
        // null is let through to parseSettingsChange, which refuses it, here and in a prefix: Fastify would make a plain
        // number 0 and a plain text empty, a VAT of 0 % saved without a word
        vatPercent: { type: ["number", "null"], minimum: 0, maximum: MAX_VAT_PERCENT },
        markupPercent: { type: ["number", "null"], minimum: 0, maximum: MAX_MARKUP_PERCENT },
        prepaymentPercent: { type: ["integer", "null"], minimum: 1, maximum: 100 },
        offerValidDays: { type: ["integer", "null"], minimum: 1, maximum: MAX_DAYS },
        paymentDays: { type: ["integer", "null"], minimum: 0, maximum: MAX_DAYS },
      },
    },
    numbering: {
      type: "object",
      additionalProperties: false,
      properties: Object.fromEntries(Object.values(NumberedKind).map((kind) => [kind, SERIES])),
    },
  },
};

// In the admin scope
export function registerDocumentSettingsRoutes(app: FastifyInstance, service: DocumentSettingsService): void {
  app.get(PATH, () => service.read());

  app.patch<{ Body: DocumentSettingsChange }>(PATH, {
    bodyLimit: BODY_LIMIT_BYTES, schema: { body: changeBodySchema },
  }, async (request, reply) => {
    const { settings = {}, numbering = {} } = request.body;
    const admin = signedInUser(request);
    try {
      const saved = await service.save(parseSettingsChange(request.body), admin.id);
      request.log.info({ userId: admin.id, settings: Object.keys(settings), numbering }, "document settings saved");
      return saved;
    } catch (error) {
      if (error instanceof DocumentSettingsError) return reply.code(400).send({ error: error.message });
      throw error;
    }
  });
}
