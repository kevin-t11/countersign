import assert from "node:assert/strict";
import { test } from "node:test";
import { revokeConsent } from "../src/server/consent.ts";
import { all, one } from "../src/server/db.ts";
import { getProof, receiveText, sendBulk, sendText } from "../src/server/messages.ts";
import { ApiError, type Message } from "../src/server/types.ts";
import { agree, NOON, person, REMINDER_WORDING, SALON, SALON_NUMBER, setup } from "./helpers.ts";

const reminder = (to: string) => ({ to, body: "Your haircut at Bella Salon is tomorrow at 3 PM.", kind: "reminders" });
const count = (db: Parameters<typeof sendText>[0]) => one<{ n: number }>(db, "select count(*) as n from messages")!.n;

test("a text without a record is refused, says why, and costs nothing", () => {
  const { db } = setup();
  const answer = sendText(db, SALON, reminder(person(1)), "k1", NOON);
  assert.equal(answer.status, 403);
  assert.equal(answer.body.error_code, "consent_missing");
  assert.match(String(answer.body.fix), /POST \/v1\/consent/);
  assert.equal(one<Message>(db, "select * from messages")!.price_micros, 0);
});

test("consent_attested: true changes nothing. Only a record does", () => {
  const { db } = setup();
  const claim = { ...reminder(person(1)), consent_attested: true };
  assert.equal(sendText(db, SALON, claim, null, NOON).body.error_code, "consent_missing");
});

test("a text carries the record that allowed it", () => {
  const { db } = setup();
  const { event } = agree(db, person(1));
  const answer = sendText(db, SALON, reminder(person(1)), "k1", NOON);
  assert.equal(answer.status, 200);
  const { message_id, consent_id } = answer.body.data as { message_id: string; consent_id: string };
  assert.equal(consent_id, event.id);
  const proof = getProof(db, SALON, message_id);
  assert.equal(proof.consent!.wording, REMINDER_WORDING);
  assert.equal(proof.intact, true);
});

test("a retry with the same key sends once; the same key for another text is an error", () => {
  const { db } = setup();
  agree(db, person(1));
  const first = sendText(db, SALON, reminder(person(1)), "k1", NOON);
  const again = sendText(db, SALON, reminder(person(1)), "k1", NOON + 5_000);
  assert.deepEqual(again.body, first.body);
  assert.equal(again.replayed, true);
  assert.throws(() => sendText(db, SALON, { ...reminder(person(1)), body: "Different" }, "k1", NOON), (error: ApiError) => error.code === "idempotency_key_reused");
  assert.equal(count(db), 1);
});

test("one customer's records never cover another customer's texts", async () => {
  const { db } = setup();
  const { addCustomer } = await import("./helpers.ts");
  addCustomer(db, "harbor-auto", "+15125550200");
  agree(db, person(1));
  assert.equal(sendText(db, "harbor-auto", reminder(person(1)), null, NOON).body.error_code, "consent_missing");
});

test("a STOP reply blocks the next text and shows in the log", () => {
  const { db } = setup();
  agree(db, person(1));
  assert.equal(receiveText(db, { from: person(1), to: SALON_NUMBER, body: " Stop. " }, NOON).optedOut, true);
  assert.equal(receiveText(db, { from: person(2), to: SALON_NUMBER, body: "Can we stop by at 4?" }, NOON).optedOut, false);
  assert.equal(sendText(db, SALON, reminder(person(1)), null, NOON).body.error_code, "opted_out");
});

test("a list with gaps sends to the people who agreed and lists the rest", () => {
  const { db } = setup();
  for (let n = 1; n <= 6; n += 1) agree(db, person(n));
  revokeConsent(db, { customerId: SALON, phone: person(6), source: "reply", note: "STOP" }, NOON);
  const answer = sendBulk(db, SALON, { recipients: [1, 2, 3, 3, 4, 5, 6, 7].map(person).concat("not a number"), body: "See you soon", kind: "reminders" }, NOON);
  const data = answer.body.data as { queued: number; refused: { to: string; error_code: string }[]; invalid: string[] };
  assert.equal(data.queued, 5);
  assert.deepEqual(data.refused.map((item) => item.error_code), ["opted_out", "consent_missing"]);
  assert.deepEqual(data.invalid, ["not a number"]);
  assert.equal(all(db, "select 1 from messages").length, 7);
});

test("a marketing text gets a STOP line when it has none", () => {
  const { db } = setup();
  agree(db, person(1), "marketing");
  const answer = sendText(db, SALON, { to: person(1), body: "20% off color this week.", kind: "marketing" }, null, NOON);
  assert.equal((answer.body.data as { sent_body: string }).sent_body, "20% off color this week. Reply STOP to opt out.");
});
