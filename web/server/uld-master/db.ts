import { mkdirSync } from 'node:fs';
import path from 'node:path';

/** One statement each. D1 exec treats a newline as the end of the statement. */
const SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS uld_airline_service (station_code TEXT NOT NULL, airline_code TEXT NOT NULL, airline_name TEXT NOT NULL, group_id TEXT NOT NULL, service_code TEXT NOT NULL, complimentary_parking INTEGER NOT NULL DEFAULT 0, complimentary_per_flight INTEGER, updated_at TEXT NOT NULL, PRIMARY KEY (station_code, airline_code, group_id, service_code))`,
  `CREATE INDEX IF NOT EXISTS idx_uld_airline_service_station ON uld_airline_service (station_code, airline_code)`,
  `CREATE TABLE IF NOT EXISTS uld_airline_group_parking (station_code TEXT NOT NULL, airline_code TEXT NOT NULL, group_id TEXT NOT NULL, complimentary_parking INTEGER NOT NULL DEFAULT 0, complimentary_per_flight INTEGER, updated_at TEXT NOT NULL, PRIMARY KEY (station_code, airline_code, group_id))`,
  `CREATE TABLE IF NOT EXISTS uld_airline_group_rate (station_code TEXT NOT NULL, airline_code TEXT NOT NULL, group_id TEXT NOT NULL, rate REAL NOT NULL, currency TEXT NOT NULL DEFAULT 'INR', updated_at TEXT NOT NULL, PRIMARY KEY (station_code, airline_code, group_id))`,
  `CREATE TABLE IF NOT EXISTS uld_airline_monthly_charge (station_code TEXT NOT NULL, airline_code TEXT NOT NULL, charged INTEGER NOT NULL DEFAULT 0, amount REAL, updated_at TEXT NOT NULL, PRIMARY KEY (station_code, airline_code))`,
  `CREATE TABLE IF NOT EXISTS uld_bill_day (station_code TEXT NOT NULL, bill_month TEXT NOT NULL, airline_code TEXT NOT NULL, service_date TEXT NOT NULL, group_id TEXT NOT NULL, qty_in REAL NOT NULL, qty_out REAL NOT NULL, balance REAL NOT NULL, flights REAL, updated_at TEXT NOT NULL, PRIMARY KEY (station_code, bill_month, airline_code, service_date, group_id))`,
  `CREATE INDEX IF NOT EXISTS idx_uld_bill_day_airline ON uld_bill_day (station_code, bill_month, airline_code, service_date)`,
];

export type SqlRow = Record<string, unknown>;

export type SqlStatement = {
  bind: (...values: unknown[]) => SqlStatement;
  all: <T extends SqlRow>() => Promise<{ results: T[] }>;
  first: <T extends SqlRow>() => Promise<T | null>;
  run: () => Promise<{ success: boolean }>;
};

export type SqlDatabase = {
  prepare: (query: string) => SqlStatement;
  exec: (query: string) => Promise<unknown>;
  batch: (statements: SqlStatement[]) => Promise<unknown>;
};

type SqliteStatement = {
  all: (...params: unknown[]) => unknown[];
  get: (...params: unknown[]) => unknown;
  run: (...params: unknown[]) => unknown;
};

type SqliteDatabase = {
  exec: (sql: string) => void;
  prepare: (sql: string) => SqliteStatement;
};

const ready = new WeakMap<object, Promise<void>>();
let localDb: Promise<SqlDatabase> | null = null;

function wrapStatement(statement: SqliteStatement): SqlStatement {
  let params: unknown[] = [];
  const api: SqlStatement = {
    bind(...values) {
      params = values;
      return api;
    },
    async all() {
      return { results: statement.all(...params) as SqlRow[] };
    },
    async first() {
      return (statement.get(...params) as SqlRow | undefined) ?? null;
    },
    async run() {
      statement.run(...params);
      return { success: true };
    },
  };
  return api;
}

function wrapSqlite(database: SqliteDatabase): SqlDatabase {
  return {
    prepare(query) {
      return wrapStatement(database.prepare(query));
    },
    async exec(query) {
      database.exec(query);
    },
    async batch(statements) {
      database.exec('BEGIN');
      try {
        for (const statement of statements) await statement.run();
        database.exec('COMMIT');
      } catch (error) {
        database.exec('ROLLBACK');
        throw error;
      }
    },
  };
}

function loadSqlite(): { DatabaseSync: new (filename: string) => SqliteDatabase } {
  const getBuiltinModule = (process as { getBuiltinModule?: (id: string) => unknown }).getBuiltinModule;
  const sqlite = getBuiltinModule?.('node:sqlite') as
    | { DatabaseSync?: new (filename: string) => SqliteDatabase }
    | undefined;
  if (!sqlite?.DatabaseSync) {
    throw new Error('Local ULD storage is unavailable in this server process.');
  }
  return { DatabaseSync: sqlite.DatabaseSync };
}

async function openLocalDatabase(): Promise<SqlDatabase> {
  const sqlite = loadSqlite();
  const directory = path.join(process.cwd(), '.data');
  mkdirSync(directory, { recursive: true });
  const database = new sqlite.DatabaseSync(path.join(directory, 'uld-master.sqlite'));
  database.exec('PRAGMA journal_mode = WAL;');
  return wrapSqlite(database);
}

function localDatabase(): Promise<SqlDatabase> {
  if (!localDb) {
    localDb = openLocalDatabase().catch((error) => {
      localDb = null;
      throw error;
    });
  }
  return localDb;
}

function isSqlDatabase(binding: unknown): binding is SqlDatabase {
  if (!binding || typeof binding !== 'object') return false;
  const candidate = binding as { prepare?: unknown; exec?: unknown };
  return typeof candidate.prepare === 'function' && typeof candidate.exec === 'function';
}

export async function openUldDatabase(binding: unknown): Promise<SqlDatabase> {
  const database = isSqlDatabase(binding) ? binding : await localDatabase();
  let pending = ready.get(database);
  if (!pending) {
    pending = (async () => {
      for (const sql of SCHEMA_STATEMENTS) await database.prepare(sql).run();
      const columns = await database.prepare(`PRAGMA table_info(uld_airline_group_rate)`).all<{ name: string }>();
      if (!columns.results.some((column) => column.name === 'currency')) {
        await database
          .prepare(`ALTER TABLE uld_airline_group_rate ADD COLUMN currency TEXT NOT NULL DEFAULT 'INR'`)
          .run();
      }
      const serviceTable = await database
        .prepare(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'uld_airline_service'`)
        .first<{ sql: string }>();
      const serviceSql = String(serviceTable?.sql ?? '');
      if (serviceSql && !serviceSql.includes('group_id, service_code')) {
        await database
          .prepare(
            `CREATE TABLE uld_airline_service_next (station_code TEXT NOT NULL, airline_code TEXT NOT NULL, airline_name TEXT NOT NULL, group_id TEXT NOT NULL, service_code TEXT NOT NULL, complimentary_parking INTEGER NOT NULL DEFAULT 0, complimentary_per_flight INTEGER, updated_at TEXT NOT NULL, PRIMARY KEY (station_code, airline_code, group_id, service_code))`,
          )
          .run();
        await database
          .prepare(
            `INSERT INTO uld_airline_service_next (station_code, airline_code, airline_name, group_id, service_code, complimentary_parking, complimentary_per_flight, updated_at) SELECT station_code, airline_code, airline_name, group_id, service_code, complimentary_parking, complimentary_per_flight, updated_at FROM uld_airline_service`,
          )
          .run();
        await database.prepare(`DROP TABLE uld_airline_service`).run();
        await database.prepare(`ALTER TABLE uld_airline_service_next RENAME TO uld_airline_service`).run();
        await database
          .prepare(`CREATE INDEX IF NOT EXISTS idx_uld_airline_service_station ON uld_airline_service (station_code, airline_code)`)
          .run();
      }
    })();
    pending.catch(() => {
      ready.delete(database);
    });
    ready.set(database, pending);
  }
  await pending;
  return database;
}
