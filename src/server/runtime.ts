import { ready } from "./carriers/ready.ts";
import { simulator } from "./carriers/simulator.ts";
import type { Carrier } from "./carriers/types.ts";
import { openDb, type Db } from "./db.ts";
import { recordDelivery } from "./messages.ts";
import { seed } from "./seed.ts";
import { startWorker } from "./worker.ts";

const shared = globalThis as typeof globalThis & { countersignDb?: Db; countersignWorker?: () => Promise<void> };

/** One connection per process, filled with example data the first time. */
export function getDb(): Db {
  if (!shared.countersignDb) {
    const db = openDb(process.env.DATABASE_PATH ?? "data/countersign.db");
    if (process.env.DEMO !== "off") seed(db);
    shared.countersignDb = db;
  }
  return shared.countersignDb;
}

/** Real texts go out only when someone sets both variables. Otherwise nothing leaves this machine. */
export function pickCarrier(db: Db): Carrier {
  if (process.env.CARRIER === "ready") {
    const apiKey = process.env.READY_API_KEY;
    if (!apiKey) throw new Error("CARRIER=ready needs READY_API_KEY.");
    return ready({ apiKey, baseUrl: process.env.READY_BASE_URL });
  }
  return simulator((id, status, reason) => recordDelivery(db, id, status, reason));
}

export function runWorker() {
  if (shared.countersignWorker) return;
  const db = getDb();
  shared.countersignWorker = startWorker(db, pickCarrier(db));
}
