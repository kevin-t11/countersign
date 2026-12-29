import { getConfig, type Live } from "./config.ts";
import { one, openDb, run, tx, type Db } from "./db.ts";
import { sha256 } from "./ids.ts";
import { recordDelivery } from "./messages.ts";
import { ready } from "./providers/ready.ts";
import { simulator } from "./providers/simulator.ts";
import { telnyx } from "./providers/telnyx.ts";
import type { Carrier } from "./providers/types.ts";
import { seed } from "./seed.ts";
import { startWorker } from "./worker.ts";

const shared = globalThis as typeof globalThis & { countersignDb?: Db; countersignCarrier?: Carrier; countersignWorker?: () => Promise<void> };

/** Live data gets its own file, so made-up demo people are never beside real ones. */
export const databasePath = () => process.env.DATABASE_PATH ?? (getConfig() ? "data/live.db" : "data/countersign.db");

export function getDb(): Db {
  if (!shared.countersignDb) {
    const live = getConfig();
    const db = openDb(databasePath());
    if (live) keepOnlyOwnKey(db, live);
    else if (process.env.DEMO !== "off") seed(db);
    shared.countersignDb = db;
  }
  return shared.countersignDb;
}

/** Only the key from the settings works in live mode. The demo key is printed in public, so it must never open real sending. */
function keepOnlyOwnKey(db: Db, live: Live) {
  if (one(db, "select 1 from customers where id = 'bella-salon' and from_number = '+15125550100'")) {
    throw new Error(`${databasePath()} holds demo data. Set DATABASE_PATH to a new file for real texts.`);
  }
  tx(db, () => {
    run(db, "delete from api_keys");
    run(db, "insert into api_keys (hash, hint, created_at) values (?, ?, ?)", sha256(live.ownApiKey), `…${live.ownApiKey.slice(-4)}`, Date.now());
  });
}

/**
 * The last check before a real phone rings. While a safe list is set, a text to
 * any other phone stops here, whichever page, API call or integration it came from.
 */
export function guard(carrier: Carrier, safeList: ReadonlySet<string> | null): Carrier {
  if (!safeList) return carrier;
  return {
    ...carrier,
    async send(texts) {
      const allowed = texts.filter((text) => safeList.has(text.to));
      const stopped = texts.filter((text) => !safeList.has(text.to));
      const sent = allowed.length > 0 ? await carrier.send(allowed) : [];
      return [...sent, ...stopped.map(({ id }) => ({ id, outcome: "rejected" as const, reason: "not_on_safe_list" }))];
    },
  };
}

export const telnyxWebhook = (live: Live) => (live.publicUrl ? `${live.publicUrl}/v1/carrier/telnyx` : null);

export function getCarrier(): Carrier {
  if (!shared.countersignCarrier) {
    const live = getConfig();
    const db = getDb();
    shared.countersignCarrier = !live
      ? simulator((id, status, reason) => recordDelivery(db, id, status, reason))
      : guard(
          live.carrier === "telnyx"
            ? telnyx({ apiKey: live.apiKey, profileId: live.profileId, webhookUrl: telnyxWebhook(live), baseUrl: live.baseUrl })
            : ready({ apiKey: live.apiKey, baseUrl: live.baseUrl }),
          live.safeList,
        );
  }
  return shared.countersignCarrier;
}

export function runWorker() {
  if (shared.countersignWorker) return;
  const live = getConfig();
  // With webhooks on, asking is only the backup. Without them it is the only way to hear back, so it starts sooner.
  shared.countersignWorker = startWorker(getDb(), getCarrier(), { firstCheck: live && !live.publicUrl ? 3_000 : 60_000 });
}
