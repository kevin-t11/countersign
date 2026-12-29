import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { test } from "node:test";
import type { Carrier, Outgoing } from "../src/server/providers/types.ts";
import { revokeConsent } from "../src/server/consent.ts";
import { all, one, openDb, run, type Db } from "../src/server/db.ts";
import { sendBulk, sendText } from "../src/server/messages.ts";
import { claim, dispatch, releaseExpired } from "../src/server/worker.ts";
import { addCustomer, agree, NOON, person, SALON, setup } from "./helpers.ts";

const reminder = (to: string) => ({ to, body: "See you tomorrow at 3 PM.", kind: "reminders" });
const status = (db: Db, to: string) => one<{ status: string; reason: string | null }>(db, "select status, reason from messages where to_number = ?", to);

test("someone who replies STOP while their text waits doesn't get it", () => {
  const { db } = setup();
  agree(db, person(1));
  agree(db, person(2));
  sendText(db, SALON, reminder(person(1)), null, NOON);
  sendText(db, SALON, reminder(person(2)), null, NOON);
  revokeConsent(db, { customerId: SALON, phone: person(1), source: "reply", note: "STOP" }, NOON + 100);
  assert.deepEqual(claim(db, NOON + 200).map((text) => text.to), [person(2)]);
  assert.deepEqual({ ...status(db, person(1)) }, { status: "refused", reason: "stopped_while_waiting" });
});

test("a queue that backs up into the night waits for morning", () => {
  const { db } = setup();
  agree(db, person(1));
  sendText(db, SALON, reminder(person(1)), null, NOON);
  const night = Date.parse("2026-11-19T04:00:00Z");
  assert.equal(claim(db, night).length, 0);
  assert.equal(one<{ send_after: number }>(db, "select send_after from messages")!.send_after, Date.parse("2026-11-19T15:00:00Z"));
  assert.equal(claim(db, Date.parse("2026-11-19T15:00:01Z")).length, 1);
});

test("a big campaign stays under its limit and doesn't hold up anyone else", () => {
  const { db } = setup(5);
  addCustomer(db, "harbor-auto", "+15125550200", 5);
  for (let n = 1; n <= 40; n += 1) agree(db, person(n));
  agree(db, person(99), "reminders", NOON - 1_000, "harbor-auto");
  sendBulk(db, SALON, { recipients: Array.from({ length: 40 }, (_, n) => person(n + 1)), body: "Hello", kind: "reminders" }, NOON);
  sendText(db, "harbor-auto", reminder(person(99)), null, NOON);

  const first = claim(db, NOON);
  assert.equal(first.filter((text) => text.customer_id === SALON).length, 5);
  assert.equal(first.filter((text) => text.customer_id === "harbor-auto").length, 1);
  assert.equal(claim(db, NOON + 500).length, 0);

  // Someone else becoming ready mid-second must not give the big campaign an extra turn.
  addCustomer(db, "peak-fitness", "+15125550300", 5);
  agree(db, person(98), "reminders", NOON - 1_000, "peak-fitness");
  sendText(db, "peak-fitness", reminder(person(98)), null, NOON);
  assert.deepEqual(claim(db, NOON + 600).map((text) => text.customer_id), ["peak-fitness"]);
  assert.equal(claim(db, NOON + 1_000).length, 5);
});

test("a worker that dies mid-send hands the same message id over again", async () => {
  const { db } = setup();
  agree(db, person(1));
  sendText(db, SALON, reminder(person(1)), null, NOON);
  const [lost] = claim(db, NOON);
  assert.equal(releaseExpired(db, NOON + 30_000), 0);
  assert.equal(releaseExpired(db, NOON + 61_000), 1);
  const [again] = claim(db, NOON + 62_000);
  assert.equal(again.id, lost.id);
});

test("a carrier outage is retried, then given up on without a charge", async () => {
  const { db } = setup();
  agree(db, person(1));
  sendText(db, SALON, reminder(person(1)), null, NOON);
  const down: Carrier = { name: "down", send: async (texts) => texts.map(({ id }) => ({ id, outcome: "retry", reason: "http_503" })) };
  for (let attempt = 1; attempt <= 5; attempt += 1) {
    run(db, "update messages set send_after = 0 where status = 'queued'");
    const texts = claim(db, NOON + attempt * 2_000);
    assert.equal(texts.length, 1);
    await dispatch(db, down, texts);
    assert.equal(status(db, person(1))!.status, attempt < 5 ? "queued" : "failed");
  }
  assert.equal(one<{ price_micros: number }>(db, "select price_micros from messages")!.price_micros, 0);
});

test("four worker processes on one database send every text exactly once", async () => {
  const { db, path } = setup(300);
  const people = Array.from({ length: 1_000 }, (_, n) => `+1512${200 + Math.floor(n / 10_000)}${String(n).padStart(4, "0")}`);
  for (const phone of people) agree(db, phone);
  sendBulk(db, SALON, { recipients: people, body: "Hello", kind: "reminders" }, NOON);

  const sent = (await Promise.all(Array.from({ length: 4 }, () => new Promise<Outgoing[]>((resolve, reject) => {
    const child = fork(new URL("./claim-loop.ts", import.meta.url), [path, String(NOON)], { execArgv: ["--no-warnings"] });
    child.once("message", (texts) => resolve(texts as Outgoing[]));
    child.once("error", reject);
  })))).flat();

  assert.equal(sent.length, 1_000);
  assert.equal(new Set(sent.map((text) => text.id)).size, 1_000);
  assert.equal(all(openDb(path), "select 1 from messages where status = 'sent'").length, 1_000);
});
