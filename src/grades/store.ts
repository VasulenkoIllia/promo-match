// The grades of found models (docs/integrations.md, «Оцінки»). The text of a query is kept here for as long as its grade
// (the journal of searches, src/search/journal.ts, keeps it for 90 days), and it goes with the last grade of its search.
import { Prisma, type PrismaClient } from "../generated/prisma/client.js";
import { prismaCode } from "../own-products/store.js";
import { isRecord } from "../suppliers/normalize.js";
import { GradedModelNotFound } from "./errors.js";
import type { GradeBody, GradeParams } from "./request.js";

const FOREIGN_KEY_VIOLATION = "P2003";

export interface GradesService {
  // A repeat for the same search and model sets its grade: there is one row per user
  set(key: GradeParams, userId: number, body: GradeBody): Promise<void>;
  // false: this user had not graded the model in this search
  remove(key: GradeParams, userId: number): Promise<boolean>;
}

// The place and confidence of the model as the search's answer gave them, from its row in the journal, and the conditions
// its results were asked to hold («Лише точні збіги»), under which a place says less: the quality numbers count by them,
// so they come from the server where it kept them. undefined: no row (the journal's write failed
// or has not ended, a search of before the journal or past its 90 days), the screen's word stands. Throws when the search
// is another user's or did not find the model.
async function journaledResult(db: PrismaClient, searchId: string, modelId: number, userId: number):
  Promise<{ rank: number; confidencePercent: number | null; exactConditions?: Prisma.JsonValue } | undefined> {
  const row = await db.searchJournal.findUnique({ where: { searchId }, select: { userId: true, results: true, filters: true } });
  if (!row) return undefined;
  // Another user's search answers as one that is not there
  if (row.userId !== userId) throw new GradedModelNotFound("no such search");
  const found = Array.isArray(row.results)
    ? row.results.find((result) => isRecord(result) && result.modelId === modelId) : undefined;
  if (!isRecord(found) || typeof found.rank !== "number") throw new GradedModelNotFound("the search did not find this model");
  const exactConditions = isRecord(row.filters) ? row.filters.exactConditions : undefined;
  return {
    rank: found.rank, confidencePercent: typeof found.confidencePercent === "number" ? found.confidencePercent : null,
    ...(exactConditions === undefined ? {} : { exactConditions }),
  };
}

export function createGradesService(db: PrismaClient): GradesService {
  return {
    async set({ searchId, modelId }, userId, body) {
      const { grade } = body;
      const journaled = await journaledResult(db, searchId, modelId, userId);
      try {
        await db.resultGrade.upsert({
          where: { searchId_modelId_userId: { searchId, modelId, userId } },
          create: {
            searchId, modelId, userId, grade,
            queryText: body.text ?? null,
            hasPhoto: body.hasPhoto,
            embeddingModel: body.model,
            filters: {
              ...body.filters, ...(journaled?.exactConditions === undefined ? {} : { exactConditions: journaled.exactConditions }),
            } as Prisma.InputJsonObject,
            rank: journaled?.rank ?? body.rank,
            confidencePercent: journaled ? journaled.confidencePercent : body.confidencePercent ?? null,
            lists: body.lists,
            conditionMatch: (body.conditionMatch as Prisma.InputJsonObject | null | undefined) ?? Prisma.DbNull,
            matchedCode: body.matchedCode ?? null,
          },
          update: { grade, gradedAt: new Date() },
        });
      } catch (error) {
        if (prismaCode(error) === FOREIGN_KEY_VIOLATION) throw new GradedModelNotFound("no such model");
        throw error;
      }
    },

    async remove({ searchId, modelId }, userId) {
      const { count } = await db.resultGrade.deleteMany({ where: { searchId, modelId, userId } });
      return count > 0;
    },
  };
}
