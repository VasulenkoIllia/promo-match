// The competitors' discount on an order placed online (src/competitors/online-discount.ts), on «Постачальники»:
//   GET /api/competitors/online-discounts                    { competitors }: every signed-in user, those of the database
//                                                            that give one
//   PUT /api/admin/competitors/:code/online-discount         { percent }: the admin's alone (the admin scope of
//                                                            src/app.ts); 200 with the saved one, 400 for a percent out
//                                                            of range, 404 for a competitor that gives none
// The prices shown take a new percent at once: nothing is stored with it.
import type { FastifyInstance } from "fastify";
import { signedInUser } from "../auth/routes.js";
import { MAX_DISCOUNT_PERCENT } from "../suppliers/discounts.js";
import { type CodeParams, codeParamsSchema } from "../suppliers/settings-routes.js";
import type { OnlineDiscountService } from "./online-discount.js";

const SAVE_BODY_LIMIT_BYTES = 1_024;

// enum without type: a null is refused, not coerced to 0, which would turn the discount off
const PERCENTS = Array.from({ length: MAX_DISCOUNT_PERCENT + 1 }, (_, percent) => percent);
const saveBodySchema = {
  type: "object", additionalProperties: false, required: ["percent"], properties: { percent: { enum: PERCENTS } },
} as const;

// In the signed-in scope
export function registerOnlineDiscountRoutes(app: FastifyInstance, service: OnlineDiscountService): void {
  app.get("/api/competitors/online-discounts", async () => ({ competitors: await service.list() }));
}

// In the admin scope
export function registerAdminOnlineDiscountRoutes(app: FastifyInstance, service: OnlineDiscountService): void {
  app.put<{ Params: CodeParams; Body: { percent: number } }>("/api/admin/competitors/:code/online-discount", {
    bodyLimit: SAVE_BODY_LIMIT_BYTES, schema: { params: codeParamsSchema, body: saveBodySchema },
  }, async (request, reply) => {
    const admin = signedInUser(request);
    const { code } = request.params;
    const { percent } = request.body;
    const saved = await service.save(code, percent, admin.id);
    if (!saved) return reply.code(404).send({ error: "no such online discount" });
    request.log.info({ userId: admin.id, code, percent }, "online discount saved");
    return saved;
  });
}
