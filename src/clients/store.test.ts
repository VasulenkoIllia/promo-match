import { describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "../generated/prisma/client.js";
import { ClientInputError, ClientNotFound } from "./errors.js";
import type { ClientFields } from "./request.js";
import { createClientsService } from "./store.js";

const STORED: ClientFields = {
  kind: "organisation", salutation: "ms", companyName: "Muster GmbH", firstName: "Anna", lastName: null, street: null,
  postalCode: null, city: "Berlin", country: null, phone: null, email: null, website: null,
};

// One client, id 5, and a series at 1010; records what is written
function fakeDb() {
  const written: { data: unknown }[] = [];
  const counted: unknown[] = [];
  const numbers = vi.fn(() => Promise.resolve({ prefix: "K-", nextNumber: 1011 }));
  const write = (args: { data: unknown }) => {
    written.push({ data: args.data });
    return Promise.resolve(args.data);
  };
  const tx = {
    $queryRaw: () => Promise.resolve([]),
    numbering: { update: numbers },
    client: {
      findUnique: ({ where }: { where: { id: number } }) => Promise.resolve(where.id === 5 ? { ...STORED } : null),
      create: write,
      update: write,
      count: (args: { where: unknown }) => {
        counted.push(args.where);
        return Promise.resolve(0);
      },
      findMany: () => Promise.resolve([]),
    },
  };
  const db = {
    ...tx,
    $transaction: (work: unknown) => (Array.isArray(work) ? Promise.all(work) : (work as (client: typeof tx) => unknown)(tx)),
  } as unknown as PrismaClient;
  return { service: createClientsService(db), written, counted, numbers };
}

describe("createClientsService", () => {
  it("gives a new client the next number, and takes none for one it refuses", async () => {
    const { service, written, numbers } = fakeDb();
    await expect(service.create({ fields: { kind: "person" } })).rejects.toThrow(ClientInputError);
    expect(numbers).not.toHaveBeenCalled();
    await service.create({ fields: { kind: "person", lastName: "Muster" } });
    expect(written[0]?.data).toMatchObject({ number: "K-1010", kind: "person", lastName: "Muster", companyName: null });
  });

  it("puts a change over the stored client, never over its number", async () => {
    const { service, written } = fakeDb();
    await service.change(5, { fields: { city: null } });
    expect(written).toEqual([{ data: { ...STORED, city: null, isArchived: undefined } }]);
    await expect(service.change(5, { fields: { companyName: null } })).rejects.toThrow(ClientInputError);
    await expect(service.change(6, { fields: { city: null } })).rejects.toThrow(ClientNotFound);
    expect(written).toHaveLength(1);
  });

  it("looks for the words as written, % and _ among them, and leaves the archive out", async () => {
    const { service, counted } = fakeDb();
    await service.page({ words: ["50%"], isArchivedShown: false, page: 1 });
    expect(counted[0]).toMatchObject({ isArchived: false, AND: [{ OR: [{ number: { contains: "50\\%" } }, {}, {}, {}, {}, {}, {}, {}, {}, {}, {}] }] });
    await service.page({ words: [], isArchivedShown: true, page: 1 });
    expect(counted[1]).toEqual({ AND: [] });
  });
});
