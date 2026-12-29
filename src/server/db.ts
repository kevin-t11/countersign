import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { DatabaseSync, type SQLInputValue, type StatementSync } from "node:sqlite";
import { FILL_FROM_VERSION_0, FROM_VERSION_0, FROM_VERSION_1, SCHEMA, SCHEMA_VERSION } from "./schema.ts";

export type Db = DatabaseSync;

const statements = new WeakMap<Db, Map<string, StatementSync>>();

function prepare(db: Db, sql: string): StatementSync {
  let cache = statements.get(db);
  if (!cache) statements.set(db, (cache = new Map()));
  let statement = cache.get(sql);
  if (!statement) cache.set(sql, (statement = db.prepare(sql)));
  return statement;
}

export function all<T>(db: Db, sql: string, ...params: SQLInputValue[]): T[] {
  return prepare(db, sql).all(...params) as T[];
}

export function one<T>(db: Db, sql: string, ...params: SQLInputValue[]): T | undefined {
  return prepare(db, sql).get(...params) as T | undefined;
}

export function run(db: Db, sql: string, ...params: SQLInputValue[]): number {
  return Number(prepare(db, sql).run(...params).changes);
}

/** Takes the write lock up front, so what is read inside cannot change before it commits. */
export function tx<T>(db: Db, work: () => T): T {
  db.exec("begin immediate");
  try {
    const result = work();
    db.exec("commit");
    return result;
  } catch (error) {
    db.exec("rollback");
    throw error;
  }
}

export function openDb(path: string): Db {
  if (path !== ":memory:") mkdirSync(dirname(resolve(path)), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec("pragma busy_timeout = 5000; pragma journal_mode = wal; pragma synchronous = normal;");
  const { user_version: version } = db.prepare("pragma user_version").get() as { user_version: number };
  const isNew = db.prepare("select 1 from sqlite_master where name = 'customers'").get() === undefined;
  // Replacing a table that others point at needs foreign keys off, which can only be set outside a transaction.
  db.exec("pragma foreign_keys = off");
  tx(db, () => {
    if (!isNew && version < 1) db.exec(FROM_VERSION_0);
    if (!isNew && version < 2) db.exec(FROM_VERSION_1);
    db.exec(SCHEMA);
    if (!isNew && version < 1) db.exec(FILL_FROM_VERSION_0);
    db.exec(`pragma user_version = ${SCHEMA_VERSION}`);
  });
  db.exec("pragma foreign_keys = on");
  return db;
}
