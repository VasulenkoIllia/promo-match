import { Readable } from "node:stream";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ConfigError } from "../config.js";
import type { PrismaClient } from "../generated/prisma/client.js";
import { verifyPassword } from "./password.js";
import { runUsers } from "./users.js";

// config.ts reads DATABASE_URL on import; the commands need only the expected database's name, here none
vi.mock("../config.js", () => ({ ConfigError: class extends Error {}, required: () => "", config: {} }));

interface UserRow {
  id: number;
  login: string;
  passwordHash: string;
  role: "admin" | "manager";
  isActive: boolean;
  createdAt: Date;
}

interface SessionRow {
  userId: number;
  tokenHash: string;
}

interface LinkRow {
  id: number;
  userId: number;
  kind: "invite" | "reset";
  usedAt: Date | null;
  expiresAt: Date;
}

type LinkWhere = Pick<LinkRow, "userId" | "kind" | "usedAt"> & { expiresAt: { gt: Date } };

// The calls of the commands, on arrays
function fakeDb(users: UserRow[], sessions: SessionRow[], links: LinkRow[]) {
  const db = {
    $queryRaw: () => Promise.resolve([{ name: "promo_match" }]),
    $transaction: (work: (tx: unknown) => Promise<unknown>) => work(db),
    appUser: {
      updateManyAndReturn: ({ where, data }: { where: { login: string }; data: Partial<UserRow> }) => {
        const rows = users.filter((user) => user.login === where.login);
        for (const row of rows) Object.assign(row, data);
        return Promise.resolve(rows.map(({ id }) => ({ id })));
      },
      updateMany: ({ where, data }: { where: { login: string }; data: Partial<UserRow> }) => {
        const rows = users.filter((user) => user.login === where.login);
        for (const row of rows) Object.assign(row, data);
        return Promise.resolve({ count: rows.length });
      },
      findMany: () => Promise.resolve([...users].sort((a, b) => a.login.localeCompare(b.login))),
    },
    userSession: {
      deleteMany: ({ where }: { where: { userId: number } }) => {
        const left = sessions.filter((row) => row.userId !== where.userId);
        const count = sessions.length - left.length;
        sessions.splice(0, sessions.length, ...left);
        return Promise.resolve({ count });
      },
    },
    userInvite: {
      updateMany: ({ where, data }: { where: LinkWhere; data: Partial<LinkRow> }) => {
        const rows = links.filter((row) => row.userId === where.userId && row.kind === where.kind && row.usedAt === where.usedAt
          && row.expiresAt > where.expiresAt.gt);
        for (const row of rows) Object.assign(row, data);
        return Promise.resolve({ count: rows.length });
      },
    },
  };
  return db as unknown as PrismaClient;
}

const PASSWORD = "correct horse battery";
const HOUR_MS = 3_600_000;

function state() {
  const createdAt = new Date("2026-11-01T10:00:00Z");
  const expiresAt = new Date(Date.now() + HOUR_MS);
  const users: UserRow[] = [
    { id: 1, login: "worker", role: "manager", passwordHash: "old", isActive: true, createdAt },
    { id: 2, login: "boss", role: "admin", passwordHash: "old", isActive: true, createdAt },
  ];
  const sessions: SessionRow[] = [{ userId: 1, tokenHash: "w1" }, { userId: 2, tokenHash: "b1" }];
  const links: LinkRow[] = [
    { id: 1, userId: 1, kind: "reset", usedAt: null, expiresAt }, { id: 2, userId: 2, kind: "reset", usedAt: null, expiresAt },
  ];
  return { users, sessions, links, db: fakeDb(users, sessions, links) };
}

// The ids of the links the reset page would still take
const usable = (links: LinkRow[]) => links.filter((link) => link.usedAt === null && link.expiresAt > new Date()).map((link) => link.id);

afterEach(() => {
  vi.restoreAllMocks();
});

describe("runUsers", () => {
  it("disables a user and ends their sessions and reset links only, reading the login as the sign-in does", async () => {
    const { users, sessions, links, db } = state();
    const lines: string[] = [];
    await runUsers(db, ["disable", " Worker "], (line) => lines.push(line));
    expect(users.find((user) => user.login === "worker")?.isActive).toBe(false);
    expect(sessions).toEqual([{ userId: 2, tokenHash: "b1" }]);
    expect(usable(links)).toEqual([2]);
    expect(lines.at(-1)).toBe("disabled worker, its sessions and reset links ended");
  });

  // Acceptance 2026-12-31: a link made before the command set a password over the new one, for up to 72 hours
  it("sets a new password and ends the user's sessions and reset links, not another's", async () => {
    const { users, sessions, links, db } = state();
    vi.spyOn(process, "stdin", "get").mockReturnValue(Readable.from([`${PASSWORD}\n`]) as unknown as typeof process.stdin);
    vi.spyOn(process.stderr, "write").mockReturnValue(true);
    const lines: string[] = [];
    await runUsers(db, ["password", "worker"], (line) => lines.push(line));
    expect(await verifyPassword(PASSWORD, users[0]?.passwordHash ?? "")).toBe(true);
    expect(users[1]?.passwordHash).toBe("old");
    expect(sessions).toEqual([{ userId: 2, tokenHash: "b1" }]);
    expect(usable(links)).toEqual([2]);
    expect(lines.at(-1)).toBe("new password for worker, its sessions and reset links ended");
  });

  it("enables a user again", async () => {
    const { users, db } = state();
    Object.assign(users[0] ?? {}, { isActive: false });
    await runUsers(db, ["enable", "worker"], () => undefined);
    expect(users[0]?.isActive).toBe(true);
  });

  it.each([["disable"], ["enable"]])("says when %s has no such user", async (command) => {
    const { db } = state();
    await expect(runUsers(db, [command, "nobody"], () => undefined)).rejects.toThrow('no user "nobody"');
  });

  it("lists the users with their role and state, without the password's hash", async () => {
    const { users, db } = state();
    Object.assign(users[0] ?? {}, { isActive: false });
    const lines: string[] = [];
    await runUsers(db, ["list"], (line) => lines.push(line));
    expect(lines).toEqual([
      "boss admin active since 2026-11-01T10:00:00.000Z",
      "worker manager disabled since 2026-11-01T10:00:00.000Z",
      "2 users",
    ]);
  });

  it.each([
    ["an inherited name", ["constructor", "worker"]],
    ["list with a login", ["list", "x"]],
    ["a command without a login", ["disable"]],
    ["a role where it means nothing", ["disable", "worker", "--role", "admin"]],
    ["an extra word", ["enable", "worker", "again"]],
    ["no command", []],
  ])("answers the usage to %s, touching nothing", async (_title, argv) => {
    const { users, sessions, db } = state();
    await expect(runUsers(db, argv, () => undefined)).rejects.toThrow(ConfigError);
    expect(users.every((user) => user.isActive)).toBe(true);
    expect(sessions).toHaveLength(2);
  });

  it("refuses a role that is not there before reading a password", async () => {
    const { db } = state();
    await expect(runUsers(db, ["add", "new.one", "--role", "owner"], () => undefined)).rejects.toThrow("--role must be one of");
  });
});
