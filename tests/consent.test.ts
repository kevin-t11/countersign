import assert from "node:assert/strict";
import { test } from "node:test";
import { decide, grantConsent, publishWording, revokeConsent, verifyLog } from "../src/server/consent.ts";
import { one, run } from "../src/server/db.ts";
import { ApiError } from "../src/server/types.ts";
import { agree, MARKETING_WORDING, NOON, person, REMINDER_WORDING, SALON, setup } from "./helpers.ts";

const DAY = 86_400_000;
const refusal = (db: Parameters<typeof decide>[0], phone: string, kind: "reminders" | "marketing") => {
  const decision = decide(db, SALON, phone, kind);
  return decision.ok ? "allowed" : decision.code;
};
const code = (expected: string) => (error: unknown) => error instanceof ApiError && error.code === expected;

test("a yes covers only the kind of text the person was asked about", () => {
  const { db } = setup();
  assert.equal(refusal(db, person(1), "reminders"), "consent_missing");
  agree(db, person(1), "reminders");
  assert.equal(refusal(db, person(1), "reminders"), "allowed");
  assert.equal(refusal(db, person(1), "marketing"), "consent_wrong_kind");
});

test("each source has to bring its own proof", () => {
  const { db } = setup();
  const base = { customerId: SALON, phone: person(2), kind: "reminders" as const };
  assert.throws(() => grantConsent(db, { ...base, source: "web_form", wording: REMINDER_WORDING }, NOON), (error: ApiError) => {
    assert.deepEqual(error.extra.missing, ["page_url", "ip"]);
    return error.code === "proof_incomplete";
  });
  assert.throws(() => grantConsent(db, { ...base, source: "import", wording: REMINDER_WORDING, note: "Mindbody export" }, NOON), code("proof_incomplete"));
  assert.throws(() => grantConsent(db, { ...base, source: "keyword", wording: REMINDER_WORDING, note: "JOIN", happenedAt: NOON + DAY }, NOON), code("happened_in_future"));
  assert.equal(one<{ n: number }>(db, "select count(*) as n from consent_events")!.n, 0);
});

test("STOP ends every kind, and only the person can undo it", () => {
  const { db } = setup();
  const phone = person(3);
  agree(db, phone, "reminders");
  agree(db, phone, "marketing");
  revokeConsent(db, { customerId: SALON, phone, source: "reply", note: "STOP" }, NOON);
  assert.equal(refusal(db, phone, "reminders"), "opted_out");
  assert.equal(refusal(db, phone, "marketing"), "opted_out");

  const old = agree(db, phone, "reminders", NOON - 2 * DAY);
  assert.deepEqual([old.open, old.why], [false, "stopped_later"]);

  const sheet = grantConsent(db, {
    customerId: SALON, phone, kind: "reminders", source: "import", wording: REMINDER_WORDING, note: "customers.csv", happenedAt: NOON + 1_000,
  }, NOON + DAY);
  assert.deepEqual([sheet.open, sheet.why], [false, "import_after_stop"]);
  assert.equal(refusal(db, phone, "reminders"), "opted_out");

  assert.equal(agree(db, phone, "reminders", NOON + DAY).open, true);
  assert.equal(refusal(db, phone, "reminders"), "allowed");
  assert.equal(refusal(db, phone, "marketing"), "opted_out");
});

test("STOP from someone with no record still blocks a later import", () => {
  const { db } = setup();
  revokeConsent(db, { customerId: SALON, phone: person(4), source: "reply", note: "stop" }, NOON);
  const result = grantConsent(db, {
    customerId: SALON, phone: person(4), kind: "marketing", source: "import", wording: MARKETING_WORDING, note: "list.csv", happenedAt: NOON + 1,
  }, NOON + 2);
  assert.equal(result.open, false);
});

test("the log can't be edited, and an edit around the lock is found", () => {
  const { db } = setup();
  for (let n = 10; n < 30; n += 1) agree(db, person(n));
  assert.throws(() => run(db, "update consent_events set happened_at = 0"), /append-only/);
  assert.throws(() => run(db, "delete from consent_events"), /append-only/);
  assert.deepEqual({ ...verifyLog(db, SALON), head: "" }, { ok: true, events: 20, head: "", brokenAt: null });

  db.exec("drop trigger consent_events_no_update");
  run(db, "update consent_events set wording = 'I agree to everything' where seq = 8");
  assert.equal(verifyLog(db, SALON).brokenAt, 8);
});

test("a deleted row is found too", () => {
  const { db } = setup();
  for (let n = 10; n < 20; n += 1) agree(db, person(n));
  db.exec("drop trigger consent_events_no_delete; pragma foreign_keys = off");
  run(db, "delete from consent_events where seq = 4");
  assert.equal(verifyLog(db, SALON).brokenAt, 5);
});

test("a record keeps the sentence the person saw after the wording changes", () => {
  const { db, wording } = setup();
  const { event } = grantConsent(db, {
    customerId: SALON, phone: person(5), kind: "reminders", source: "web_form", wordingId: wording.reminders.id, ip: "203.0.113.7", pageUrl: "https://bella.example/book",
  }, NOON);
  const next = publishWording(db, SALON, "reminders", `${REMINDER_WORDING} Message rates may apply.`, NOON + 1);
  assert.equal(next.version, 2);
  assert.equal(event.wording, REMINDER_WORDING);
  assert.throws(() => run(db, "update wordings set body = 'x'"), /append-only/);
  assert.throws(() => publishWording(db, SALON, "marketing", "Get deals from Bella Salon by text. Reply STOP to opt out."), code("wording_incomplete"));
});
