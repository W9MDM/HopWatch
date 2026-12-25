import mysql from "mysql2/promise";
import { readFileSync } from "node:fs";
import { loadConfig } from "../config/load.ts";

// Shared MySQL pool. The Next app, ingest, and worker each create their own pool
// in their own process; MySQL is the only channel between them (spec §2).

let pool: mysql.Pool | null = null;

/** Run in order on every new connection; see the "connection" handler in getPool(). */
export const ALIGN_COLLATION_SQL = [
  "SET @hw_names = CONCAT('SET NAMES utf8mb4 COLLATE ', @@collation_database)",
  "PREPARE hw_names FROM @hw_names",
  "EXECUTE hw_names",
  "DEALLOCATE PREPARE hw_names",
];

export function getPool(): mysql.Pool {
  if (pool) return pool;
  const cfg = loadConfig();
  if (cfg.database.mode !== "mysql") {
    throw new Error(`database.mode='${cfg.database.mode}' is not supported yet (Phase 1 targets MySQL)`);
  }
  const m = cfg.database.mysql;
  const useSocket = m.socket_path.length > 0;
  pool = mysql.createPool({
    ...(useSocket ? { socketPath: m.socket_path } : { host: m.host, port: m.port }),
    database: m.database,
    user: m.user,
    password: m.password,
    connectionLimit: m.pool.max,
    waitForConnections: true,
    // DATETIME columns are UTC; disable driver tz translation and treat as strings.
    timezone: "Z",
    dateStrings: true,
    // JSON columns come back as raw strings, not pre-parsed objects. MariaDB stores JSON as
    // LONGTEXT, and mysql2 >= 3.23 auto-parses any column it detects as JSON, returning a JS
    // array/object. This whole codebase was written against the older behavior and JSON.parse()s
    // these columns itself (topics, forward_rule targets/channels/events, route, evidence, ...),
    // so auto-parsing fed JSON.parse an already-parsed value: it threw and the catch swallowed it
    // to an empty default. That silently emptied every broker's subscribe topics on restart and
    // took MQTT ingest to zero. Keeping JSON as strings restores the one representation the code
    // expects everywhere.
    jsonStrings: true,
    supportBigNumbers: true,
    bigNumberStrings: false,
    ssl: m.tls.enabled
      ? {
          ca: m.tls.ca_file ? readFileSync(m.tls.ca_file) : undefined,
          rejectUnauthorized: m.tls.reject_unauthorized,
        }
      : undefined,
  });
  // Match every connection charset variable to the database default collation, which is what every
  // migration's tables were created with. mysql2 connects as utf8mb4_unicode_ci while MariaDB tables
  // are utf8mb4_general_ci, and an expression built from a bound parameter (CONCAT(?, ':', n.node_id))
  // that disagrees with a column defeats index use: the auto-welcome dedup read ~4M rows every tick.
  //
  // All of them together, never collation_connection alone. Literals take collation_connection but
  // bound parameters take the collation of character_set_client, so moving only one makes every query
  // that mixes the two in one expression (NULLIF(?, ''), HEX(x) LIKE ?) fail with "Illegal mix of
  // collations". v0.3.39 did exactly that, and ingest dropped every NodeInfo until v0.3.50.
  // Only SET NAMES moves them together. It takes no expression, hence the PREPARE; the collation is
  // read from the server so a MySQL 8 install (utf8mb4_0900_ai_ci) matches its own tables too. All
  // the statements are queued here, before the pool hands the connection to its first caller.
  pool.on("connection", (conn) => {
    const c = conn as unknown as { query: (sql: string, cb: (err: Error | null) => void) => void };
    for (const sql of ALIGN_COLLATION_SQL) {
      c.query(sql, (err) => {
        if (err) console.error(`[db] could not align connection collation: ${err.message}`);
      });
    }
  });
  return pool;
}

/** Convenience query helper returning typed rows. */
export async function query<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
  const [rows] = await getPool().execute(sql, params as (string | number | null)[]);
  return rows as T[];
}

export async function closePool(): Promise<void> {
  if (pool) {
    await pool.end();
    pool = null;
  }
}

/**
 * Clamp a row limit for interpolation after `LIMIT`, tolerating garbage.
 *
 * `Math.min(Math.max(x, 1), n)` is NaN-transparent (`Math.max(NaN, 1)` is NaN), so a request like
 * `?limit=abc` reached the SQL text as the literal `LIMIT NaN`. mysql2 then threw a parse error at
 * prepare time and the route's catch returned HTTP 503 with the MySQL message, which is both the
 * wrong status for bad client input and an echo of the server's SQL to the caller. Every paging
 * clamp in this layer goes through here instead.
 */
export function clampLimit(value: unknown, max: number, fallback = max): number {
  const dflt = Math.min(Math.max(Math.floor(fallback), 1), max);
  // An absent or blank parameter means "use the default", not "one row": `?limit=` and a missing
  // `?limit` should behave the same, and Number("") is 0, which would otherwise clamp to 1.
  if (value === null || value === undefined || value === "") return dflt;
  if (typeof value !== "number" && typeof value !== "string") return dflt;
  const n = Math.floor(Number(value));
  if (!Number.isFinite(n)) return dflt;
  return Math.min(Math.max(n, 1), max);
}
