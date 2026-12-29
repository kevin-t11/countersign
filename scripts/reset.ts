/** Deletes the demo database and fills a new one. Stop the server first. */
import { rmSync } from "node:fs";
import { getConfig } from "../src/server/config.ts";
import { databasePath, getDb } from "../src/server/runtime.ts";

if (getConfig()) {
  console.error("Live mode is on, so this database holds real records. Nothing was deleted.");
  process.exit(1);
}
const path = databasePath();
for (const suffix of ["", "-wal", "-shm"]) rmSync(path + suffix, { force: true });
getDb().close();
console.log(`Fresh demo data in ${path}.`);
