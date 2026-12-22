/**
 * lib/db.ts — pg Pool singleton
 *
 * Uses individual connection params to avoid URL-parsing issues with
 * special characters in the password. In development, reuses a global
 * pool across hot-reloads. In production, creates one pool per server
 * process.
 */

import { Pool } from "pg";
import { resolvePgConfig } from "./db-config";

declare global {
  var _pgPool: Pool | undefined;
}

export function createPool(config = resolvePgConfig()): Pool {
  if (!config) {
    throw new Error("Missing database env vars: set PGHOST/PGUSER/PGPASSWORD or DATABASE_URL");
  }

  const pool = new Pool({
    host: config.host,
    port: config.port,
    database: config.database,
    user: config.user,
    password: config.password,
    // `ssl: false` only when the connection string opts out via
    // `sslmode=disable` (see lib/db-config.ts) — e.g. the throwaway/CI
    // test-DB container, which has no SSL listener. Every other case keeps
    // today's behavior unchanged.
    ssl: config.ssl === false ? false : { rejectUnauthorized: false },
    // Keep small — Supabase free tier has a 60-connection limit.
    // A singleton is used globally so this is the max for the whole process.
    max: 3,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 10000,
  });
  // pg removes idle connections when the upstream pooler closes them.
  // An unhandled error event would also terminate unrelated in-flight requests.
  pool.on("error", (error: Error & { code?: string }) => {
    console.warn("[db] Idle connection dropped", error.code ?? error.name);
  });
  return pool;
}

export function getPool(): Pool {
  // Always use a singleton — safe in Next.js because each worker process
  // is a single Node.js instance. Prevents exhausting Supabase connections
  // during concurrent static page generation at build time.
  if (!global._pgPool) {
    global._pgPool = createPool();
  }
  return global._pgPool;
}

/** Whether the database answers within five seconds. For the uptime check. */
export async function databaseAnswers(): Promise<boolean> {
  const ping = { text: 'SELECT 1', query_timeout: 5000 };
  return getPool().query(ping).then(() => true, () => false);
}
