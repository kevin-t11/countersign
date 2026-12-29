import assert from "node:assert/strict";
import { after, test } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { handleTelnyx } from "../src/server/carrier-events.ts";
import { readConfig } from "../src/server/config.ts";
import { decide, grantConsent, publishWording, verifyLog } from "../src/server/consent.ts";
import { one, openDb, run, type Db } from "../src/server/db.ts";
import { sendText } from "../src/server/messages.ts";
import { addCustomer, addOwnNumber, advance, buyNumber, getRegistration, listNumbers, lookNow, register, searchNumbers, setTestMode } from "../src/server/onboarding.ts";
import { countMessages } from "../src/server/queries.ts";
import { isFromTelnyx, telnyx } from "../src/server/providers/telnyx.ts";
import { ProviderError, type Carrier } from "../src/server/providers/types.ts";
import { guard } from "../src/server/runtime.ts";
import { ApiError, type Message } from "../src/server/types.ts";
import { askAboutMessages, claim, dispatch } from "../src/server/worker.ts";
import { agree, NOON, person, REMINDER_WORDING, SALON, SALON_NUMBER, setup, tempPath } from "./helpers.ts";
import { telnyxMock } from "./telnyx-mock.ts";

const mocks: ReturnType<typeof telnyxMock>[] = [];
after(() => mocks.forEach((mock) => mock.close()));

async function live() {
  const mock = telnyxMock();
  mocks.push(mock);
  const carrier = telnyx({ apiKey: "KEY_TEST", profileId: "profile-1", webhookUrl: "https://app.example/v1/carrier/telnyx", baseUrl: await mock.listen() });
  return { mock, carrier, steps: carrier.onboarding! };
}
const code = (expected: string) => (error: unknown) => error instanceof ApiError && error.code === expected;
const message = (db: Db) => one<Message & { carrier_id: string; check_at: number | null }>(db, "select * from messages order by created_at desc limit 1")!;

const BUSINESS = {
  legalName: "Bella Salon LLC", brandName: "Bella Salon", ein: "12-3456789", vertical: "PROFESSIONAL", street: "100 Congress Ave", city: "Austin",
  state: "tx", zip: "78701", phone: "(512) 555-0100", email: "owner@bella.example", website: "https://bella.example",
};
const SAMPLES = ["Your appointment is tomorrow at 3 PM. Reply STOP to opt out.", "20% off color through Sunday. Reply STOP to opt out."];

test("live mode won't start until every safeguard is set, and says which are missing", () => {
  assert.equal(readConfig({}), null);
  assert.throws(() => readConfig({ CARRIER: "telnyx" }), (error: Error) =>
    ["TELNYX_API_KEY", "TELNYX_PROFILE_ID", "DASHBOARD_PASSWORD", "API_KEY", "SAFE_LIST"].every((name) => error.message.includes(name)));
  const good = { CARRIER: "telnyx", TELNYX_API_KEY: "KEY", TELNYX_PROFILE_ID: "p", DASHBOARD_PASSWORD: "a long password", API_KEY: "x".repeat(24), SAFE_LIST: "(512) 555-0142, +15125550143" };
  assert.deepEqual([...readConfig(good)!.safeList!], ["+15125550142", "+15125550143"]);
  assert.throws(() => readConfig({ ...good, PUBLIC_URL: "https://app.example" }), /TELNYX_PUBLIC_KEY/);
  assert.throws(() => readConfig({ ...good, SAFE_LIST: "12345" }), /isn't a US phone number/);
  assert.equal(readConfig({ ...good, SAFE_LIST: "", SEND_TO_ANYONE: "yes" })!.safeList, null);
});

test("a new business goes from nothing to its first real text", async () => {
  const { mock, carrier, steps } = await live();
  const db = openDb(":memory:");
  const { id } = addCustomer(db, "Bella Salon", NOON);
  const attempt = () => sendText(db, id, { to: person(1), body: "See you at 3 PM.", kind: "reminders" }, null, NOON);
  assert.throws(attempt, code("number_missing"));

  const [offer] = await searchNumbers(steps, "512");
  assert.deepEqual(offer, { phone: "+15125550171", place: "AUSTIN, TX", upfront: 1, monthly: 1 });
  await buyNumber(db, steps, id, offer.phone, NOON);
  await advance(db, steps, NOON);
  assert.equal(listNumbers(db, id)[0].status, "active");
  assert.throws(attempt, code("registration_missing"));

  await assert.rejects(register(db, steps, id, { business: BUSINESS, samples: SAMPLES }, NOON), code("wording_missing"));
  publishWording(db, id, "reminders", REMINDER_WORDING, NOON);
  await register(db, steps, id, { business: BUSINESS, samples: SAMPLES }, NOON);
  for (let step = 1; step <= 6; step += 1) await advance(db, steps, NOON + step * 6 * 60_000);
  assert.equal(getRegistration(db, id)!.stage, "approved");
  assert.equal(listNumbers(db, id)[0].link, "linked");

  const [brand] = mock.calls("POST", "/10dlc/brand");
  assert.deepEqual([brand.body.ein, brand.body.state, brand.body.phone, brand.body.entityType], ["123456789", "TX", "+15125550100", "PRIVATE_PROFIT"]);
  const [campaign] = mock.calls("POST", "/10dlc/campaignBuilder");
  assert.match(String(campaign.body.messageFlow), /I agree to get appointment reminders/);
  assert.deepEqual(mock.calls("POST", "/10dlc/phone_number_campaigns")[0].body, { phoneNumber: offer.phone, campaignId: one<{ campaign_id: string }>(db, "select campaign_id from registrations")!.campaign_id });

  agree(db, person(1), "reminders", NOON - 1_000, id);
  attempt();
  await dispatch(db, carrier, claim(db, NOON));
  const [sent] = mock.calls("POST", "/messages");
  assert.equal(sent.headers["idempotency-key"], message(db).id);
  assert.deepEqual(sent.body, {
    from: offer.phone, to: person(1), text: "See you at 3 PM.", messaging_profile_id: "profile-1",
    webhook_url: "https://app.example/v1/carrier/telnyx", use_profile_webhooks: false,
  });
  assert.equal(message(db).status, "sent");
});

test("a safe list stops every other phone, and the text never reaches the carrier", async () => {
  const { mock, carrier } = await live();
  const { db } = setup();
  agree(db, person(1));
  agree(db, person(2));
  for (const n of [1, 2]) sendText(db, SALON, { to: person(n), body: "Hello there", kind: "reminders" }, null, NOON);
  await dispatch(db, guard(carrier, new Set([person(1)])), claim(db, NOON));
  assert.deepEqual(mock.calls("POST", "/messages").map((hit) => hit.body.to), [person(1)]);
  const stopped = one<Message>(db, "select * from messages where recipient = ?", person(2))!;
  assert.deepEqual([stopped.status, stopped.reason, stopped.price_micros], ["failed", "not_on_safe_list", 0]);
  const { sent, refused } = countMessages(db, SALON, "text");
  assert.deepEqual([sent, refused], [1, 1]);
});

test("only events Telnyx signed are believed, and an old one can't be sent again", async () => {
  const { mock } = await live();
  const { body, headers } = mock.signed({ data: { id: "e1" } });
  const check = (text: string, extra: Record<string, string> = {}, now?: number) => isFromTelnyx(mock.publicKey, new Headers({ ...headers, ...extra }), text, now);
  assert.equal(check(body), true);
  assert.equal(check(body.replace("e1", "e2")), false);
  assert.equal(check(body, { "telnyx-timestamp": String(Number(headers["telnyx-timestamp"]) + 1) }), false);
  assert.equal(check(body, {}, Date.now() + 6 * 60_000), false);
  assert.equal(check(body, { "telnyx-signature-ed25519": "nonsense" }), false);
  assert.equal(isFromTelnyx(telnyxMock().publicKey, new Headers(headers), body), false);
});

test("delivery reports and STOP replies arrive as events, once each", async () => {
  const { carrier } = await live();
  const { db } = setup();
  agree(db, person(1));
  sendText(db, SALON, { to: person(1), body: "Hello there", kind: "reminders" }, null, NOON);
  await dispatch(db, carrier, claim(db, NOON));
  const finalized = (id: string, status: string, errors: unknown[] = []) =>
    ({ data: { event_type: "message.finalized", id, payload: { id: message(db).carrier_id, to: [{ phone_number: person(1), status }], errors } } });
  assert.equal(await handleTelnyx(db, carrier, finalized("e1", "delivered")), "done");
  assert.equal(message(db).status, "delivered");
  assert.equal(await handleTelnyx(db, carrier, finalized("e1", "delivery_failed")), "repeat");
  await handleTelnyx(db, carrier, finalized("e2", "delivery_failed", [{ code: "40320" }]));
  assert.equal(message(db).status, "delivered");

  const reply = { data: { event_type: "message.received", id: "e3", payload: { from: { phone_number: person(1) }, to: [{ phone_number: SALON_NUMBER }], text: "Stop" } } };
  assert.equal(await handleTelnyx(db, carrier, reply), "done");
  assert.equal(await handleTelnyx(db, carrier, reply), "repeat");
  assert.equal(decide(db, SALON, person(1), "reminders").ok, false);
  assert.equal(one<{ n: number }>(db, "select count(*) as n from consent_events where action = 'revoked'")!.n, 1);
  assert.equal(await handleTelnyx(db, carrier, { data: { event_type: "message.received", id: "e4", payload: { from: { phone_number: person(1) }, to: [{ phone_number: "+15125559999" }], text: "Hi" } } }), "done");
  assert.equal(await handleTelnyx(db, carrier, "nonsense"), "ignored");
});

test("a text nobody reported on is asked about until there is an answer", async () => {
  const { mock, carrier } = await live();
  const { db } = setup();
  agree(db, person(1));
  sendText(db, SALON, { to: person(1), body: "Hello there", kind: "reminders" }, null, NOON);
  await dispatch(db, carrier, claim(db, NOON), 3_000);
  const start = Date.now();
  mock.state.message = "sent";
  assert.equal(await askAboutMessages(db, carrier, start), 0);
  assert.equal(await askAboutMessages(db, carrier, start + 4_000), 1);
  assert.equal(message(db).status, "sent");
  mock.state.message = "delivery_unconfirmed";
  await askAboutMessages(db, carrier, start + 60_000);
  assert.deepEqual([message(db).status, message(db).reason, message(db).check_at], ["sent", "unconfirmed", null]);
});

test("a lost answer is retried with the same key, so the person gets one text", async () => {
  const { mock, carrier } = await live();
  const { db } = setup();
  agree(db, person(1));
  sendText(db, SALON, { to: person(1), body: "Hello there", kind: "reminders" }, null, NOON);
  mock.state.fail = { path: "/messages", status: 0, hangUp: true };
  await dispatch(db, carrier, claim(db, NOON));
  assert.deepEqual([message(db).status, message(db).reason], ["queued", "carrier_no_answer"]);
  mock.state.fail = null;
  run(db, "update messages set send_after = 0");
  await dispatch(db, carrier, claim(db, NOON + 5_000));
  assert.equal(message(db).status, "sent");
  assert.equal(new Set(mock.calls("POST", "/messages").map((hit) => hit.headers["idempotency-key"])).size, 1);
  assert.equal(mock.state.messages.size, 1);
});

test("refusals come back in words someone can use, and cost nothing", async () => {
  const { mock, carrier } = await live();
  const { db } = setup();
  agree(db, person(1));
  sendText(db, SALON, { to: person(1), body: "Hello there", kind: "reminders" }, null, NOON);
  mock.state.fail = { path: "/messages", status: 400, error: { code: "40300", title: "Not registered", detail: "..." } };
  await dispatch(db, carrier, claim(db, NOON));
  assert.deepEqual([message(db).status, message(db).reason, message(db).price_micros], ["failed", "number_not_registered", 0]);
});

test("a number is paid for once, even when the answer is lost", async () => {
  const { mock, steps } = await live();
  const { db } = setup();
  const results = await Promise.allSettled([buyNumber(db, steps, SALON, "+15125550171", NOON), buyNumber(db, steps, SALON, "+15125550171", NOON)]);
  assert.deepEqual(results.map((result) => result.status).sort(), ["fulfilled", "rejected"]);
  assert.equal(mock.calls("POST", "/number_orders").length, 1);

  mock.state.fail = { path: "/number_orders", status: 0, hangUp: true };
  await buyNumber(db, steps, SALON, "+15125550172", NOON);
  mock.state.fail = null;
  mock.state.owned.set("+15125550172", "bought-anyway");
  await advance(db, steps, NOON);
  assert.equal(listNumbers(db, SALON).find((number) => number.phone === "+15125550172")!.status, "active");

  mock.state.fail = { path: "/number_orders", status: 422, error: { code: "85001", title: "Unavailable", detail: "That number was just sold." } };
  await assert.rejects(buyNumber(db, steps, SALON, "+15125550173", NOON), /just sold/);
  assert.equal(listNumbers(db, SALON).some((number) => number.phone === "+15125550173"), false);
});

test("a refused campaign is filed again without paying for the business twice", async () => {
  const { mock, steps } = await live();
  const { db } = setup();
  const file = (at: number) => register(db, steps, SALON, { business: BUSINESS, samples: SAMPLES }, at);
  mock.state.campaign = { campaignStatus: "MNO_REJECTED", failureReasons: "The website doesn't show how people opt in." };
  await file(NOON);
  for (let step = 1; step <= 3; step += 1) await advance(db, steps, NOON + step * 6 * 60_000);
  assert.deepEqual([getRegistration(db, SALON)!.stage, getRegistration(db, SALON)!.reason], ["rejected", "The website doesn't show how people opt in."]);

  mock.state.campaign = { campaignStatus: "MNO_PROVISIONED" };
  await file(NOON + 3_600_000);
  await assert.rejects(file(NOON + 3_600_000), code("already_registered"));
  for (let step = 1; step <= 3; step += 1) await advance(db, steps, NOON + 3_600_000 + step * 6 * 60_000);
  assert.equal(getRegistration(db, SALON)!.stage, "approved");
  assert.equal(mock.calls("POST", "/10dlc/brand").length, 1);
  assert.deepEqual(mock.calls("POST", "/10dlc/campaignBuilder").map((hit) => hit.body.referenceId), [`${SALON}-1`, `${SALON}-2`]);
});

test("a business that doesn't match its tax ID is refused with the reason, and news mid-filing never files twice", async () => {
  const { mock, steps } = await live();
  const { db } = setup();
  mock.state.brand = { status: "OK", identityStatus: "UNVERIFIED" };
  await register(db, steps, SALON, { business: BUSINESS, samples: SAMPLES }, NOON);
  await advance(db, steps, NOON);
  assert.match(getRegistration(db, SALON)!.reason!, /don't match IRS records/);

  mock.state.brand = { status: "OK", identityStatus: "VERIFIED" };
  await register(db, steps, SALON, { business: BUSINESS, samples: SAMPLES }, NOON + 1);
  const slow = { ...steps, fileCampaign: async (campaign: Parameters<typeof steps.fileCampaign>[0]) => {
    lookNow(db, NOON + 2);
    await advance(db, steps, NOON + 3);
    return steps.fileCampaign(campaign);
  } };
  await advance(db, slow, NOON + 2);
  assert.equal(mock.calls("POST", "/10dlc/campaignBuilder").length, 1);
  await assert.rejects(register(db, steps, SALON, { business: { ...BUSINESS, ein: "12", zip: "" }, samples: SAMPLES }), (error: ApiError) => {
    assert.deepEqual(error.extra.fields, ["ein", "zip"]);
    return true;
  });
});

test("test mode lets a number text before registration; a number from elsewhere has to be on the account", async () => {
  const { mock, steps } = await live();
  const db = openDb(":memory:");
  const { id } = addCustomer(db, "Harbor Auto Repair", NOON);
  await assert.rejects(addOwnNumber(db, steps, id, "+15125550180", NOON), code("number_not_owned"));
  mock.state.owned.set("+15125550180", "own-1");
  await addOwnNumber(db, steps, id, "+15125550180", NOON);
  await advance(db, steps, NOON);
  grantConsent(db, { customerId: id, phone: person(1), kind: "reminders", source: "paper", wording: REMINDER_WORDING, note: "Signed", happenedAt: NOON - 1 }, NOON);
  const send = () => sendText(db, id, { to: person(1), body: "Hello there", kind: "reminders" }, null, NOON);
  assert.throws(send, code("registration_missing"));
  await setTestMode(db, steps, id, "+15125550180", true);
  assert.deepEqual(mock.calls("PATCH", "/phone_numbers/own-1/messaging")[0].body, { test_mode: true, messaging_profile_id: "profile-1" });
  assert.equal(send().status, 200);
});

test("a database from the first version opens with its records and customers intact", async () => {
  const { SCHEMA: OLD } = await import("./schema-v0.ts");
  const path = tempPath();
  const old = new DatabaseSync(path);
  old.exec(OLD);
  old.exec(`insert into customers (id, name, from_number, created_at) values ('${SALON}', 'Bella Salon', '${SALON_NUMBER}', 1)`);
  old.close();
  const db = openDb(path);
  agree(db, person(1));
  assert.equal(sendText(db, SALON, { to: person(1), body: "Hello there", kind: "reminders" }, null, NOON).status, 200);
  assert.equal(verifyLog(db, SALON).ok, true);
  assert.deepEqual(db.prepare("pragma foreign_key_check").all(), []);
  db.close();
  assert.equal(one<{ n: number }>(openDb(path), "select count(*) as n from customers")!.n, 1);
});

test("a carrier without onboarding still works with a number bought in its own app", async () => {
  const db = openDb(":memory:");
  const { id } = addCustomer(db, "Peak Fitness", NOON);
  await addOwnNumber(db, null, id, "+13035550100", NOON);
  const sent: string[] = [];
  const carrier: Carrier = { name: "x", send: async (texts) => texts.map((text) => (sent.push(text.to), { id: text.id, outcome: "accepted" as const })) };
  agree(db, person(1), "reminders", NOON - 1, id);
  sendText(db, id, { to: person(1), body: "Hello there", kind: "reminders" }, null, NOON);
  await dispatch(db, carrier, claim(db, NOON));
  assert.deepEqual(sent, [person(1)]);
});

test("a refusal is recognized even when it was made by another copy of the code", () => {
  class Copy extends Error {
    override readonly name = "ProviderError";
    readonly unknown = false;
  }
  assert.ok(new Copy("No.") instanceof ProviderError);
  assert.ok(new ProviderError("No.") instanceof ProviderError);
  assert.ok(!(new Error("No.") instanceof ProviderError));
});
