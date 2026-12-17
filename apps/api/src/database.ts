import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { mkdir, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import pg from "pg";

type Row = Record<string, unknown>;
type Parameter = string | number | null;
type Connection = {
  all(sql: string, values?: Parameter[]): Promise<Row[]>;
  run(sql: string, values?: Parameter[]): Promise<void>;
};

const migrations = await Promise.all(["001_initial.sql", "002_payment_outcomes.sql", "003_password_recovery.sql", "004_email_verification.sql", "005_service_actions.sql", "006_retention.sql", "007_saved_services.sql"].map(async name => ({
  version: name.slice(0, 3), sql: await readFile(resolve("database/migrations", name), "utf8"),
})));
let connection: Connection;
let close: () => Promise<void>;
let health: () => Promise<void>;
let transaction: <T>(work: (connection: Connection) => Promise<T>) => Promise<T>;

if (process.env.DATABASE_URL) {
  const url = new URL(process.env.DATABASE_URL);
  // Explicit TLS options must not be replaced by URL sslmode flags.
  for (const key of ["sslmode", "sslcert", "sslkey", "sslrootcert"]) url.searchParams.delete(key);
  const pool = new pg.Pool({
    connectionString: url.toString(),
    max: 5, connectionTimeoutMillis: 10_000, idleTimeoutMillis: 30_000,
    ssl: { rejectUnauthorized: true, ...(process.env.DATABASE_CA_CERT ? { ca: process.env.DATABASE_CA_CERT.replaceAll("\\n", "\n") } : {}) },
    options: "-c search_path=gestor_servicios -c statement_timeout=15000",
  });
  pool.on("error", () => console.error(JSON.stringify({ event: "database_connection_error" })));
  const postgresSql = (sql: string) => { let index = 0; return sql.replaceAll("?", () => `$${++index}`); };
  function useClient(client: pg.Pool | pg.PoolClient): Connection {
    return {
      all: async (sql, values = []) => (await client.query(postgresSql(sql), values)).rows,
      run: async (sql, values = []) => { await client.query(postgresSql(sql), values); },
    };
  }
  connection = useClient(pool);
  transaction = async work => {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const result = await work(useClient(client));
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally { client.release(); }
  };
  await transaction(async client => {
    await client.run("SELECT pg_advisory_xact_lock(728149201)");
    await client.run("CREATE SCHEMA IF NOT EXISTS gestor_servicios");
    await client.run("REVOKE ALL ON SCHEMA gestor_servicios FROM PUBLIC");
    await client.run("CREATE TABLE IF NOT EXISTS schema_migrations (version TEXT PRIMARY KEY, applied_at TEXT NOT NULL)");
    for (const migration of migrations) {
      const existing = await client.all("SELECT version FROM schema_migrations WHERE version = ?", [migration.version]);
      if (existing.length === 0) {
        await client.run(migration.sql);
        await client.run("INSERT INTO schema_migrations VALUES (?, ?)", [migration.version, new Date().toISOString()]);
      }
    }
  });
  close = () => pool.end();
  health = async () => { await pool.query("SELECT 1"); };
} else {
  if (process.env.NODE_ENV === "production") throw new Error("DATABASE_URL is required in production. SQLite is local only.");
  const directory = resolve(process.env.DATA_DIRECTORY || ".local-data");
  await mkdir(directory, { recursive: true });
  const sqlite = new DatabaseSync(resolve(directory, "gestor.sqlite"));
  sqlite.exec("PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;");
  sqlite.exec("CREATE TABLE IF NOT EXISTS schema_migrations (version TEXT PRIMARY KEY, applied_at TEXT NOT NULL)");
  sqlite.exec("BEGIN IMMEDIATE");
  try {
    for (const migration of migrations) {
      if (!sqlite.prepare("SELECT version FROM schema_migrations WHERE version = ?").get(migration.version)) {
        sqlite.exec(migration.sql);
        sqlite.prepare("INSERT INTO schema_migrations VALUES (?, ?)").run(migration.version, new Date().toISOString());
      }
    }
    sqlite.exec("COMMIT");
  } catch (error) { sqlite.exec("ROLLBACK"); throw error; }
  const direct: Connection = {
    all: async (sql, values = []) => sqlite.prepare(sql).all(...values as SQLInputValue[]),
    run: async (sql, values = []) => { sqlite.prepare(sql).run(...values as SQLInputValue[]); },
  };
  // Serialize operations so a second request cannot join an active SQLite transaction.
  let queue: Promise<unknown> = Promise.resolve();
  function exclusive<T>(work: () => Promise<T>): Promise<T> {
    const result = queue.then(work);
    queue = result.catch(() => undefined);
    return result;
  }
  connection = {
    all: (sql, values) => exclusive(() => direct.all(sql, values)),
    run: (sql, values) => exclusive(() => direct.run(sql, values)),
  };
  transaction = work => exclusive(async () => {
    sqlite.exec("BEGIN IMMEDIATE");
    try { const result = await work(direct); sqlite.exec("COMMIT"); return result; }
    catch (error) { sqlite.exec("ROLLBACK"); throw error; }
  });
  close = async () => { await queue; sqlite.close(); };
  health = async () => { await connection.all("SELECT 1"); };
}

export const databaseMode = process.env.DATABASE_URL ? "postgres" : "sqlite";
export const database = {
  prepare(sql: string) {
    return {
      get: async (...values: Parameter[]) => (await connection.all(sql, values))[0],
      all: (...values: Parameter[]) => connection.all(sql, values),
      run: (...values: Parameter[]) => connection.run(sql, values),
    };
  },
  transaction, close, health,
};
