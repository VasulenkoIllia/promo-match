import { describe, expect, it, vi } from "vitest";
import { ConfigError } from "../config.js";
import type { PrismaClient } from "../generated/prisma/client.js";
import { runUsers } from "./users.js";

// config.ts reads DATABASE_URL on import; the commands need only the expected database's name, here none
vi.mock("../config.js", () => ({ ConfigError: class extends Error {}, required: () => "", config: {} }));

interface UserRow {
  login: string;
  role: "admin" | "manager";
  isActive: boolean;
  createdAt: Date;
}

interface SessionRow {
  login: string;
  tokenHash: string;
}

// The calls of the commands that read no password, on arrays
function fakeDb(users: UserRow[], sessions: SessionRow[]) {
  const db = {
    $queryRaw: () => Promise.resolve([{ name: "promo_match" }]),
    $transaction: (work: Promise<unknown>[]) => Promise.all(work),
    appUser: {
      updateMany: ({ where, data }: { where: { login: string }; data: Partial<UserRow> }) => {
        const rows = users.filter((user) => user.login === where.login);
        for (const row of rows) Object.assign(row, data);
        return Promise.resolve({ count: rows.length });
      },
      findMany: () => Promise.resolve([...users].sort((a, b) => a.login.localeCompare(b.login))),
    },
    userSession: {
      deleteMany: ({ where }: { where: { user: { login: string } } }) => {
        const left = sessions.filter((row) => row.login !== where.user.login);
        const count = sessions.length - left.length;
        sessions.splice(0, sessions.length, ...left);
        return Promise.resolve({ count });
      },
    },
  };
  return db as unknown as PrismaClient;
}

function state() {
  const createdAt = new Date("2026-11-01T10:00:00Z");
  const users: UserRow[] = [
    { login: "worker", role: "manager", isActive: true, createdAt },
    { login: "boss", role: "admin", isActive: true, createdAt },
  ];
  const sessions: SessionRow[] = [{ login: "worker", tokenHash: "w1" }, { login: "boss", tokenHash: "b1" }];
  return { users, sessions, db: fakeDb(users, sessions) };
}

describe("runUsers", () => {
  it("disables a user and ends their sessions only, reading the login as the sign-in does", async () => {
    const { users, sessions, db } = state();
    const lines: string[] = [];
    await runUsers(db, ["disable", " Worker "], (line) => lines.push(line));
    expect(users.find((user) => user.login === "worker")?.isActive).toBe(false);
    expect(sessions).toEqual([{ login: "boss", tokenHash: "b1" }]);
    expect(lines.at(-1)).toBe("disabled worker, its sessions ended");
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
