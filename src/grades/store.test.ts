import { describe, expect, it, vi } from "vitest";
import { Prisma, type PrismaClient } from "../generated/prisma/client.js";
import { GradedModelNotFound } from "./errors.js";
import type { GradeBody } from "./request.js";
import { createGradesService } from "./store.js";

// config.ts reads DATABASE_URL on import, through prismaCode's module: the own products' card reads the catalogue
vi.mock("../config.js", () => ({ ConfigError: class extends Error {}, required: () => "" }));

const SEARCH_ID = "3f2b1c9e-7a46-4e0b-9d11-2c5a8f6e1b70";
const BODY: GradeBody = {
  grade: "exact", text: "пляшка 750 мл", hasPhoto: false, model: "gemini-embedding-2/1536", filters: { minStock: 10 }, rank: 3,
  confidencePercent: 70, lists: { "text-text": { rank: 2, similarity: 0.71 } }, conditionMatch: null, matchedCode: null,
};

interface JournalRow {
  searchId: string;
  userId: number;
  results: unknown;
  filters?: unknown;
}

interface GradeRow {
  searchId: string;
  modelId: number;
  userId: number;
  grade: string;
  rank: number;
  confidencePercent: number | null;
  filters?: unknown;
}

// The calls the service makes, on arrays; modelIds: the models in the database
function fakeDb(journal: JournalRow[], grades: GradeRow[], modelIds = [7, 8]) {
  const db = {
    searchJournal: {
      findUnique: ({ where }: { where: { searchId: string } }) =>
        Promise.resolve(journal.find((row) => row.searchId === where.searchId) ?? null),
    },
    resultGrade: {
      upsert: ({ create, update }: { create: GradeRow; update: { grade: string } }) => {
        if (!modelIds.includes(create.modelId)) {
          return Promise.reject(new Prisma.PrismaClientKnownRequestError("foreign key", { code: "P2003", clientVersion: "7" }));
        }
        const row = grades.find((each) => each.searchId === create.searchId && each.modelId === create.modelId
          && each.userId === create.userId);
        if (row) Object.assign(row, update);
        else grades.push({ ...create });
        return Promise.resolve();
      },
      deleteMany: ({ where }: { where: { searchId: string; modelId: number; userId: number } }) => {
        const left = grades.filter((row) => !(row.searchId === where.searchId && row.modelId === where.modelId
          && row.userId === where.userId));
        const count = grades.length - left.length;
        grades.splice(0, grades.length, ...left);
        return Promise.resolve({ count });
      },
    },
  };
  return db as unknown as PrismaClient;
}

const journaled = (userId = 1): JournalRow => ({
  searchId: SEARCH_ID, userId,
  results: [{ modelId: 8, rank: 1, confidencePercent: 90, photos: 3 }, { modelId: 7, rank: 2, confidencePercent: null, photos: 0 }],
});

describe("createGradesService", () => {
  it("takes the place and confidence from the journal, not from the screen", async () => {
    const grades: GradeRow[] = [];
    await createGradesService(fakeDb([journaled()], grades)).set({ searchId: SEARCH_ID, modelId: 7 }, 1, BODY);
    expect(grades).toEqual([expect.objectContaining({ modelId: 7, grade: "exact", rank: 2, confidencePercent: null })]);
  });

  it("keeps with the filters the conditions its results were held to, as the journal has them", async () => {
    const grades: GradeRow[] = [];
    const exact = { ...journaled(), filters: { minStock: 10, exactConditions: ["volumeMl"] } };
    await createGradesService(fakeDb([exact], grades)).set({ searchId: SEARCH_ID, modelId: 7 }, 1, BODY);
    await createGradesService(fakeDb([{ ...journaled(), filters: { minStock: 10 } }], grades)).set({ searchId: SEARCH_ID, modelId: 8 }, 1, BODY);
    expect(grades.map((row) => row.filters)).toEqual([{ minStock: 10, exactConditions: ["volumeMl"] }, { minStock: 10 }]);
  });

  it("keeps the screen's word for a search the journal does not have", async () => {
    const grades: GradeRow[] = [];
    await createGradesService(fakeDb([], grades)).set({ searchId: SEARCH_ID, modelId: 7 }, 1, BODY);
    expect(grades).toEqual([expect.objectContaining({ rank: 3, confidencePercent: 70 })]);
  });

  it.each([
    ["another user's search", journaled(2), 7],
    ["a model the search did not find", journaled(), 9],
    ["a journal row without results", { ...journaled(), results: null }, 7],
  ])("refuses %s and writes nothing", async (_title, row, modelId) => {
    const grades: GradeRow[] = [];
    await expect(createGradesService(fakeDb([row], grades, [7, 8, 9])).set({ searchId: SEARCH_ID, modelId }, 1, BODY))
      .rejects.toThrow(GradedModelNotFound);
    expect(grades).toEqual([]);
  });

  it("changes the grade on a repeat and says a model not in the database is not there", async () => {
    const grades: GradeRow[] = [];
    const service = createGradesService(fakeDb([], grades));
    await service.set({ searchId: SEARCH_ID, modelId: 7 }, 1, BODY);
    await service.set({ searchId: SEARCH_ID, modelId: 7 }, 1, { ...BODY, grade: "wrong" });
    expect(grades).toEqual([expect.objectContaining({ grade: "wrong" })]);
    await expect(service.set({ searchId: SEARCH_ID, modelId: 99 }, 1, BODY)).rejects.toThrow(GradedModelNotFound);
  });

  it("removes this user's grade only, and says when there was none", async () => {
    const grades: GradeRow[] = [];
    const service = createGradesService(fakeDb([], grades));
    await service.set({ searchId: SEARCH_ID, modelId: 7 }, 1, BODY);
    await service.set({ searchId: SEARCH_ID, modelId: 7 }, 2, BODY);
    expect(await service.remove({ searchId: SEARCH_ID, modelId: 7 }, 1)).toBe(true);
    expect(await service.remove({ searchId: SEARCH_ID, modelId: 7 }, 1)).toBe(false);
    expect(grades.map((row) => row.userId)).toEqual([2]);
  });
});
