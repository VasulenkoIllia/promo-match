// The clients the orders are for (stage 10, docs/integrations.md, «Документи»). Personal data: behind the login only, and
// no error or log line carries a value of it.
import { escapeLike } from "../catalog/request.js";
import { takeNumber } from "../documents/numbering.js";
import type { Prisma, PrismaClient } from "../generated/prisma/client.js";
import { ClientNotFound } from "./errors.js";
import { CLIENT_TEXTS, type ClientChange, type ClientFields, clientFieldsOf, type ClientsQuery } from "./request.js";

export const CLIENTS_PAGE_SIZE = 50;

export interface ClientEntry extends ClientFields {
  id: number;
  number: string;
  isArchived: boolean;
}

export interface ClientsPage {
  total: number;
  page: number;
  pageSize: number;
  items: ClientEntry[];
}

export interface ClientsService {
  // The newest first
  page(query: ClientsQuery): Promise<ClientsPage>;
  // Gives the client its number. ClientInputError: no name
  create(change: ClientChange): Promise<ClientEntry>;
  // ClientNotFound; ClientInputError: the change would leave it with no name
  change(id: number, change: ClientChange): Promise<ClientEntry>;
}

const FIELDS = {
  kind: true, salutation: true, companyName: true, firstName: true, lastName: true,
  street: true, postalCode: true, city: true, country: true, phone: true, email: true, website: true,
} as const satisfies Prisma.ClientSelect;
// A client as ClientEntry; an order's too (src/orders/store.ts)
export const CLIENT_SELECT = { ...FIELDS, id: true, number: true, isArchived: true } as const;

// The word in one of the client's texts or in its number, whatever the case
export function clientHasWord(word: string): Prisma.ClientWhereInput {
  return { OR: (["number", ...CLIENT_TEXTS] as const).map((key) => ({ [key]: { contains: escapeLike(word), mode: "insensitive" } })) };
}

function whereOf({ words, isArchivedShown }: ClientsQuery): Prisma.ClientWhereInput {
  return { ...(isArchivedShown ? {} : { isArchived: false }), AND: words.map(clientHasWord) };
}

export function createClientsService(db: PrismaClient): ClientsService {
  return {
    async page(query) {
      const where = whereOf(query);
      const [total, items] = await db.$transaction([
        db.client.count({ where }),
        db.client.findMany({
          where, select: CLIENT_SELECT, orderBy: { id: "desc" }, skip: (query.page - 1) * CLIENTS_PAGE_SIZE, take: CLIENTS_PAGE_SIZE,
        }),
      ]);
      return { total, page: query.page, pageSize: CLIENTS_PAGE_SIZE, items };
    },

    async create({ fields: given }) {
      // Checked before the transaction: a refused client takes no number and holds no lock
      const fields = clientFieldsOf(null, given);
      return db.$transaction(async (tx) => {
        const number = await takeNumber(tx, "client");
        return tx.client.create({ data: { ...fields, number }, select: CLIENT_SELECT });
      });
    },

    async change(id, { fields, isArchived }) {
      return db.$transaction(async (tx) => {
        // Locked: the name rule is checked against the row the change is put over, not one another save has changed since
        await tx.$queryRaw`SELECT id FROM client WHERE id = ${id} FOR UPDATE`;
        const was = await tx.client.findUnique({ where: { id }, select: FIELDS });
        if (!was) throw new ClientNotFound("no such client");
        return tx.client.update({ where: { id }, data: { ...clientFieldsOf(was, fields), isArchived }, select: CLIENT_SELECT });
      });
    },
  };
}
