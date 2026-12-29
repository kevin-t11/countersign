import { getConfig, type Live } from "./config.ts";
import { one, openDb, run, tx, type Db } from "./db.ts";
import { sha256 } from "./ids.ts";
import { recordDelivery } from "./messages.ts";
import { ready } from "./providers/ready.ts";
import { simulator } from "./providers/simulator.ts";
import { telnyx } from "./providers/telnyx.ts";
import { recordLeg } from "./calls.ts";
import { ProviderError, type Carrier, type Handoff } from "./providers/types.ts";
import { formatPhone } from "../lib/format.ts";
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
 * The last check before a real phone rings. While a safe list is set, a text,
 * email or call to anyone else stops here, whichever page or API call it came from.
 */
export function guard(carrier: Carrier, safeList: ReadonlySet<string> | null): Carrier {
  if (!safeList) return carrier;
  const only = <T extends { id: string; to: string }>(send: (items: T[]) => Promise<Handoff[]>) => async (items: T[]): Promise<Handoff[]> => {
    const allowed = items.filter((item) => safeList.has(item.to));
    const stopped = items.filter((item) => !safeList.has(item.to));
    const sent = allowed.length > 0 ? await send(allowed) : [];
    return [...sent, ...stopped.map(({ id }) => ({ id, outcome: "rejected" as const, reason: "not_on_safe_list" }))];
  };
  const check = (...phones: string[]) => {
    const stranger = phones.find((phone) => !safeList.has(phone));
    if (stranger) throw new ProviderError(`${formatPhone(stranger)} isn't on your safe list, so it won't ring. Add it to SAFE_LIST first.`);
  };
  const { onboarding, email, calls } = carrier;
  return {
    ...carrier,
    send: only(carrier.send),
    email: email && { ...email, send: only(email.send) },
    onboarding: onboarding && { ...onboarding, forwardCalls: async (id, phone) => (check(phone), onboarding.forwardCalls(id, phone)) },
    calls: calls && {
      ...calls,
      ringTeam: async (call) => (check(call.to, call.person), calls.ringTeam(call)),
      ringPerson: async (call) => (check(call.to), calls.ringPerson(call)),
    },
  };
}

export const telnyxWebhook = (live: Live) => (live.publicUrl ? `${live.publicUrl}/v1/carrier/telnyx` : null);

export function getCarrier(): Carrier {
  if (!shared.countersignCarrier) {
    const live = getConfig();
    const db = getDb();
    const demo: Carrier = simulator({
      onReport: (id, status, reason) => recordDelivery(db, id, status, reason),
      onLeg: (event) => void recordLeg(db, demo.calls!, event),
    });
    shared.countersignCarrier = !live ? demo
      : guard(
          live.carrier === "telnyx"
            ? telnyx({ apiKey: live.apiKey, profileId: live.profileId, webhookUrl: telnyxWebhook(live), callAppId: live.callAppId, baseUrl: live.baseUrl })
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
