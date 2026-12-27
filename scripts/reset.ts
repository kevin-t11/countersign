/** Deletes the demo database and fills a new one. Stop the server first. */
import { rmSync } from "node:fs";
import { getDb } from "../src/server/runtime.ts";

const path = process.env.DATABASE_PATH ?? "data/countersign.db";
for (const suffix of ["", "-wal", "-shm"]) rmSync(path + suffix, { force: true });
getDb().close();
console.log(`Fresh demo data in ${path}.`);
