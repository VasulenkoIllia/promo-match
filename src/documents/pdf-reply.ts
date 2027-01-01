// How the routes of the documents answer with a PDF, and how many a user may have drawn in a minute (docs/integrations.md,
// «Документи»).
import type { FastifyReply, FastifyRequest } from "fastify";
import { RateLimiter } from "../auth/rate-limit.js";
import { signedInUser } from "../auth/routes.js";

// Of one user and one kind of document, previews and those given together: each is drawn in the memory of the only copy
// of the app
const PDFS_PER_MINUTE = 20;
const MINUTE_MS = 60_000;

// inline: the browser shows it, and saves it under its number. A prefix may have a slash, which no file name has
export const pdfReply = (reply: FastifyReply, name: string, pdf: Buffer): FastifyReply => reply
  .header("content-type", "application/pdf").header("x-content-type-options", "nosniff")
  .header("content-disposition", `inline; filename="${name.replaceAll("/", "-")}.pdf"`).send(pdf);

// The onRequest hook of every route that draws a PDF of this kind
export function pdfLimit(): (request: FastifyRequest, reply: FastifyReply) => Promise<void> {
  const limiter = new RateLimiter(PDFS_PER_MINUTE, MINUTE_MS);
  return async (request, reply) => {
    const userId = signedInUser(request).id;
    const waitSeconds = limiter.take(String(userId));
    if (waitSeconds === null) return;
    request.log.warn({ userId, waitSeconds }, "document refused: too many PDFs in a minute");
    await reply.code(429).header("retry-after", waitSeconds).send({ error: "too many PDFs in a minute" });
  };
}
