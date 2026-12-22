import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";

/**
 * DATABASE_URL is optional for the Astra Desk demo:
 * the main page runs a fully client-side paper simulation and never
 * touches the database. The legacy /api/* routes that still use Drizzle
 * will only fail when actually called without a reachable Postgres.
 * Creating a Pool does not open a connection, so importing this module
 * is safe at build time without DATABASE_URL.
 */
const databaseUrl =
  process.env.DATABASE_URL ?? "postgresql://postgres:postgres@127.0.0.1:5432/app_db";

const globalForDb = globalThis as typeof globalThis & {
  __arenaNextJsPostgresqlPool?: Pool;
};

export const pool =
  globalForDb.__arenaNextJsPostgresqlPool ??
  new Pool({
    connectionString: databaseUrl,
  });

if (process.env.NODE_ENV !== "production") {
  globalForDb.__arenaNextJsPostgresqlPool = pool;
}

export const db = drizzle(pool);
