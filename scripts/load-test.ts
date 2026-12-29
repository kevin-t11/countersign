/**
 * How many texts can one machine take in and hand over?
 * Runs the real gate, the real claim and a carrier that answers at once.
 *   bun run load
 */
import { mkdtempSync, rmSync } from "node:fs";
import { cpus, tmpdir } from "node:os";
import { join } from "node:path";
import type { Carrier } from "../src/server/providers/types.ts";
import { grantInTx, verifyLog } from "../src/server/consent.ts";
import { one, openDb, run, tx } from "../src/server/db.ts";
import { MAX_BULK, sendBulk, sendText } from "../src/server/messages.ts";
import { claim, dispatch } from "../src/server/worker.ts";

const TEXTS = Number(process.argv[2] ?? 100_000);
const CUSTOMERS = 20;
const NOON = Date.parse("2026-11-18T18:00:00Z");
const folder = mkdtempSync(join(tmpdir(), "countersign-load-"));
const db = openDb(join(folder, "load.db"));
const phoneOf = (n: number) => `+1512${200 + Math.floor(n / 10_000)}${String(n % 10_000).padStart(4, "0")}`;

function measure(name: string, count: number, work: () => void) {
  const start = performance.now();
  work();
  report(name, count, performance.now() - start);
}
function report(name: string, count: number, ms: number) {
  const rate = Math.round(count / (ms / 1_000));
  console.log(`${name.padEnd(42)} ${count.toLocaleString("en-US").padStart(9)} in ${(ms / 1_000).toFixed(2).padStart(6)} s ${rate.toLocaleString("en-US").padStart(10)} a second`);
}

const perCustomer = TEXTS / CUSTOMERS;
const customers = Array.from({ length: CUSTOMERS }, (_, n) => `customer-${n}`);
customers.forEach((id, n) => {
  run(db, "insert into customers (id, name, from_number, texts_per_second, created_at) values (?, ?, ?, ?, ?)", id, id, phoneOf(n), 500, NOON);
  run(db, "insert into phone_numbers (phone, customer_id, status, link, created_at) values (?, ?, 'active', 'linked', ?)", phoneOf(n), id, NOON);
});

console.log(`${cpus().length} cores, ${TEXTS.toLocaleString("en-US")} texts, ${CUSTOMERS} customers, one process\n`);

measure("Consent records written", TEXTS, () => {
  for (const customerId of customers) {
    for (let from = 0; from < perCustomer; from += 1_000) {
      tx(db, () => {
        for (let n = from; n < from + 1_000; n += 1) {
          grantInTx(db, {
            customerId, phone: phoneOf(n), kind: "reminders", source: "web_form", ip: "203.0.113.7",
            pageUrl: "https://example.com/book", wording: "I agree to get reminders by text. Reply STOP to opt out.",
          }, NOON);
        }
      });
    }
  }
});

measure("Texts checked and queued, one per call", 5_000, () => {
  for (let n = 0; n < 5_000; n += 1) sendText(db, customers[0], { to: phoneOf(n % perCustomer), body: "Hello", kind: "reminders" }, `key-${n}`, NOON);
});
db.exec("delete from messages; delete from idempotency_keys");

measure(`Texts checked and queued, ${MAX_BULK.toLocaleString("en-US")} per call`, TEXTS, () => {
  for (const customerId of customers) {
    for (let from = 0; from < perCustomer; from += MAX_BULK) {
      const recipients = Array.from({ length: MAX_BULK }, (_, n) => phoneOf(from + n));
      sendBulk(db, customerId, { recipients, body: "See you tomorrow at 3 PM.", kind: "reminders" }, NOON);
    }
  }
});

const instant: Carrier = { name: "instant", send: async (texts) => texts.map(({ id }) => ({ id, outcome: "accepted" })) };
const start = performance.now();
for (let now = NOON; ; now += 1_000) {
  const texts = claim(db, now);
  if (texts.length === 0) break;
  await dispatch(db, instant, texts);
}
report("Texts checked again and handed to a carrier", TEXTS, performance.now() - start);

measure("Records re-hashed to prove the log is intact", perCustomer, () => {
  if (!verifyLog(db, customers[0]).ok) throw new Error("log is broken");
});

const sent = one<{ n: number }>(db, "select count(*) as n from messages where status = 'sent' and consent_event_id is not null")!.n;
console.log(`\n${sent.toLocaleString("en-US")} texts sent, each with a consent record.`);
db.close();
rmSync(folder, { recursive: true });
