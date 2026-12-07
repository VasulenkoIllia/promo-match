// The settings of a supplier's card (docs/integrations.md, «Постачальники»; decisions 2026-11-29, 2026-12-07):
//   PUT /api/admin/suppliers/:code/settings   { isPaused, weekdays, importHour, discountPercent, notes }: all of
//                                             them, the admin's alone (the admin scope of src/app.ts); 200 with the
//                                             card's settings,
//                                             400 for a value out of its range or a discount the supplier does not
//                                             take, 404 for a code no supplier has
// The nightly import reads them at its next start; a new discount makes the prices of the next import.
import type { FastifyInstance } from "fastify";
import { signedInUser } from "../auth/routes.js";
import { MAX_DISCOUNT_PERCENT } from "./discounts.js";
import {
  HOURS_PER_DAY, ISO_WEEKDAYS, MAX_NOTES_CHARS, parseSettings, type SettingsInput, SettingsInputError,
  type SupplierSettingsService,
} from "./settings.js";

export interface CodeParams {
  code: string;
}

// source.code, as the search takes it (src/search/request.ts, SOURCE_CODE)
export const codeParamsSchema = {
  type: "object", required: ["code"], properties: { code: { type: "string", pattern: "^[a-z0-9_-]{1,40}$" } },
} as const;

// Notes of 2000 characters at four bytes each, with the rest
const SAVE_BODY_LIMIT_BYTES = 16_384;

const saveBodySchema = {
  type: "object",
  additionalProperties: false,
  required: ["isPaused", "weekdays", "importHour", "discountPercent", "notes"],
  properties: {
    isPaused: { type: "boolean" },
    weekdays: {
      type: "array", minItems: 1, maxItems: ISO_WEEKDAYS.length,
      items: { type: "integer", minimum: 1, maximum: ISO_WEEKDAYS.length },
    },
    importHour: { type: "integer", minimum: 0, maximum: HOURS_PER_DAY - 1 },
    discountPercent: { type: ["integer", "null"], minimum: 0, maximum: MAX_DISCOUNT_PERCENT },
    // No NUL: Postgres text cannot hold it
    notes: { type: ["string", "null"], maxLength: MAX_NOTES_CHARS, pattern: "^[^\\u0000]*$" },
  },
} as const;

// In the admin scope
export function registerAdminSupplierRoutes(app: FastifyInstance, service: SupplierSettingsService): void {
  app.put<{ Params: CodeParams; Body: SettingsInput }>("/api/admin/suppliers/:code/settings", {
    bodyLimit: SAVE_BODY_LIMIT_BYTES, schema: { params: codeParamsSchema, body: saveBodySchema },
  }, async (request, reply) => {
    const admin = signedInUser(request);
    const { code } = request.params;
    let input: SettingsInput;
    try {
      input = parseSettings(code, request.body);
    } catch (error) {
      if (error instanceof SettingsInputError) return reply.code(400).send({ error: error.message });
      throw error;
    }
    const saved = await service.save(code, input, admin.id);
    if (!saved) return reply.code(404).send({ error: "no such supplier" });
    // The notes are the team's words: their length only
    request.log.info({ userId: admin.id, code, isPaused: input.isPaused, weekdays: input.weekdays,
      importHour: input.importHour, discountPercent: input.discountPercent, notesChars: input.notes?.length ?? 0 },
      "supplier settings saved");
    return saved;
  });
}
