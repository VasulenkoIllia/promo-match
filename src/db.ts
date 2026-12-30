import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "./generated/prisma/client.js";

const CONNECT_TIMEOUT_MS = 5_000;
// pg's default is 10, and one search with 4 photos reads up to 10 lists at once (src/search/search.ts, readLists):
// a second such search would wait for a connection. Each process has a pool of its own, far under Postgres's 100.
const POOL_MAX_CONNECTIONS = 20;
// Prisma's default is 2 s, counted while the process is busy too: the first search after a restart reads the names of
// every competitor (src/search/name-match-store.ts), and its lists gave up with P2028 on prod (2026-12-30). A search
// has 40 s (src/search/routes.ts), and a transaction once begun keeps Prisma's own 5 s.
const TRANSACTION_MAX_WAIT_MS = 15_000;

// A driver error may quote the connection string: jobs scrub this password from what they print
export function databasePassword(databaseUrl: string): string {
  return URL.canParse(databaseUrl) ? decodeURIComponent(new URL(databaseUrl).password) : "";
}

// onError gets errors of idle pooled connections (database restart, dropped network);
// without it they would crash the process or go unseen
export function createPrisma(databaseUrl: string, onError: (error: Error) => void): PrismaClient {
  const adapter = new PrismaPg(
    { connectionString: databaseUrl, connectionTimeoutMillis: CONNECT_TIMEOUT_MS, max: POOL_MAX_CONNECTIONS },
    { onPoolError: onError, onConnectionError: onError },
  );
  return new PrismaClient({ adapter, transactionOptions: { maxWait: TRANSACTION_MAX_WAIT_MS } });
}
