import assert from "node:assert/strict";
import { after, test } from "node:test";
import { askAboutCalls, getCall, setTeamPhone, startCall, talked } from "../src/server/calls.ts";
import { handleTelnyx } from "../src/server/carrier-events.ts";
import { grantConsent, revokeConsent } from "../src/server/consent.ts";
import { one, run, type Db } from "../src/server/db.ts";
import { advance, buyNumber } from "../src/server/onboarding.ts";
import { telnyx } from "../src/server/providers/telnyx.ts";
import { guard } from "../src/server/runtime.ts";
import { ApiError } from "../src/server/types.ts";
import { MARKETING_WORDING, NOON, person, SALON, SALON_NUMBER, setup } from "./helpers.ts";
import { telnyxMock } from "./telnyx-mock.ts";

const mocks: ReturnType<typeof telnyxMock>[] = [];
after(() => mocks.forEach((mock) => mock.close()));

const TEAM = "+15125550111";
const PRIYA = person(1);
const code = (expected: string) => (error: unknown) => error instanceof ApiError && error.code === expected;

async function ready() {
  const mock = telnyxMock();
  mocks.push(mock);
  const carrier = telnyx({ apiKey: "KEY_TEST", profileId: "p", webhookUrl: "https://app.example/v1/carrier/telnyx", callAppId: "app-1", baseUrl: await mock.listen() });
  const { db } = setup();
  await setTeamPhone(db, null, SALON, "(512) 555-0111");
  const call = (input = {}, at = NOON) => startCall(db, carrier.calls!, SALON, { to: PRIYA, kind: "reminders", ...input }, at);
  let count = 0;
  /** What Telnyx sends back about one half of a call, using the state it was given when that half was dialed. */
  const event = (leg: 0 | 1, type: string, extra = {}, at = NOON) => {
    const dialed = mock.calls("POST", "/calls")[leg];
    const row = one<{ team_leg: string; person_leg: string }>(db, "select team_leg, person_leg from calls order by rowid desc limit 1")!;
    return handleTelnyx(db, carrier, { data: {
      id: `c${++count}`, event_type: type, payload: { client_state: dialed.body.client_state, call_control_id: leg === 0 ? row.team_leg : row.person_leg, ...extra },
    } }, at);
  };
  const pressOne = (at = NOON) => event(0, "call.gather.ended", { status: "valid", digits: "1" }, at);
  const hangUps = () => mock.hits.filter((hit) => hit.path.endsWith("/actions/hangup")).map((hit) => decodeURIComponent(hit.path.split("/")[2]));
  const last = () => getCall(db, one<{ id: string }>(db, "select id from calls order by rowid desc limit 1")!.id)!;
  return { mock, carrier, db, call, event, pressOne, hangUps, last };
}

test("the team's phone rings first, and the person's only after someone presses 1", async () => {
  const { mock, call, event, pressOne, last } = await ready();
  await call();
  const [team] = mock.calls("POST", "/calls");
  assert.deepEqual([team.body.to, team.body.from, team.body.connection_id], [TEAM, SALON_NUMBER, "app-1"]);
  await event(0, "call.answered");
  assert.equal(mock.calls("POST", "/calls").length, 1);
  const ask = mock.hits.find((hit) => hit.path.endsWith("/gather_using_speak"))!;
  assert.match(String(ask.body.payload), /Press 1 to connect/);

  await pressOne();
  const second = mock.calls("POST", "/calls")[1];
  assert.deepEqual([second.body.to, second.body.link_to, second.body.bridge_on_answer], [PRIYA, last().team_leg, true]);
  assert.equal(last().status, "ringing_person");
  await event(1, "call.answered", {}, NOON + 10_000);
  await event(1, "call.hangup", { hangup_cause: "normal_clearing" }, NOON + 100_000);
  assert.deepEqual([last().status, talked(last())], ["done", 90_000]);
});

test("a voicemail on the team's side never gets connected to a customer", async () => {
  const { mock, call, event, hangUps, last } = await ready();
  await call();
  await event(0, "call.answered");
  await event(0, "call.gather.ended", { status: "timeout", digits: "" });
  assert.equal(mock.calls("POST", "/calls").length, 1);
  assert.deepEqual([last().status, last().reason], ["missed", "team_no_answer"]);
  assert.deepEqual(hangUps(), [last().team_leg]);
});

test("if either side gives up, the other phone stops too", async () => {
  const one = await ready();
  await one.call();
  await one.pressOne();
  await one.event(0, "call.hangup", { hangup_cause: "normal_clearing" });
  assert.deepEqual([one.last().reason, one.hangUps()], ["team_hung_up", [one.last().person_leg]]);

  const two = await ready();
  await two.call();
  await two.pressOne();
  await two.event(1, "call.hangup", { hangup_cause: "user_busy" });
  assert.deepEqual([two.last().reason, two.hangUps()], ["busy", [two.last().team_leg]]);
});

test("events that come twice or late change nothing, and nobody is dialed twice", async () => {
  const { mock, call, event, pressOne, last, hangUps } = await ready();
  await call();
  await Promise.all([pressOne(), pressOne()]);
  assert.equal(mock.calls("POST", "/calls").length, 2);
  await event(1, "call.hangup", { hangup_cause: "timeout" });
  await event(0, "call.hangup", { hangup_cause: "normal_clearing" });
  assert.equal(last().reason, "no_answer");
  // The person picked up in the same moment. The call is over, so their phone is let go.
  const before = hangUps().length;
  await event(1, "call.answered");
  assert.deepEqual([last().status, hangUps().length], ["missed", before + 1]);
});

test("someone who said stop isn't called, even when they say it while the team's phone rings", async () => {
  const { mock, db, call, pressOne, last } = await ready();
  await call();
  revokeConsent(db, { customerId: SALON, phone: PRIYA, source: "reply", note: "STOP" }, NOON);
  await pressOne();
  assert.equal(mock.calls("POST", "/calls").length, 1);
  assert.deepEqual([last().status, last().reason], ["refused", "opted_out"]);
  await assert.rejects(call(), code("opted_out"));
  assert.equal(mock.calls("POST", "/calls").length, 1);
});

test("a sales call needs a yes that mentions calls", async () => {
  const { db, call } = await ready();
  const yes = (wording: string) => grantConsent(db, { customerId: SALON, phone: PRIYA, kind: "marketing", source: "paper", note: "Signed", wording }, NOON - 1);
  await assert.rejects(call({ kind: "marketing" }), code("consent_missing"));
  yes(MARKETING_WORDING);
  await assert.rejects(call({ kind: "marketing" }), code("calls_not_agreed"));
  yes(`${MARKETING_WORDING} Questions? Call us or call (512) 555-0100.`);
  await assert.rejects(call({ kind: "marketing" }), code("calls_not_agreed"));
  yes("I agree to get offers by text or phone call from Bella Salon. Agreeing is not a condition of purchase.");
  assert.equal((await call({ kind: "marketing" })).status, "ringing_team");
});

test("nobody's phone rings at night, and one phone takes one call at a time", async () => {
  const { mock, call, last } = await ready();
  await assert.rejects(call({}, NOON + 12 * 3_600_000), code("outside_hours"));
  assert.equal(last().status, "refused");
  const results = await Promise.allSettled([call(), call()]);
  assert.deepEqual(results.map((result) => result.status).sort(), ["fulfilled", "rejected"]);
  assert.equal(mock.calls("POST", "/calls").length, 1);
});

test("the safe list is checked for both phones before either rings", async () => {
  const { mock, carrier, db } = await ready();
  for (const list of [[TEAM], [PRIYA]]) {
    await assert.rejects(startCall(db, guard(carrier, new Set(list)).calls!, SALON, { to: PRIYA, kind: "reminders" }, NOON), /safe list/);
  }
  assert.equal(mock.calls("POST", "/calls").length, 0);
  await startCall(db, guard(carrier, new Set([TEAM, PRIYA])).calls!, SALON, { to: PRIYA, kind: "reminders" }, NOON);
  assert.equal(mock.calls("POST", "/calls").length, 1);
});

test("a call whose ending got lost is closed, so the phone isn't blocked for good", async () => {
  const { mock, carrier, db, call, last } = await ready();
  await call();
  await askAboutCalls(db, carrier.calls!, NOON + 61_000);
  assert.equal(last().status, "ringing_team");
  mock.state.aliveLegs.clear();
  await askAboutCalls(db, carrier.calls!, NOON + 130_000);
  assert.equal(last().status, "missed");
  await call({}, NOON + 140_000);
});

test("calling back reaches the team, on the numbers they have and the ones they buy later", async () => {
  const { mock, carrier, db } = await ready();
  const steps = carrier.onboarding!;
  const forwards = (db: Db) => (void db, mock.hits.filter((hit) => hit.path.endsWith("/voice")).map((hit) => (hit.body.call_forwarding as { forwards_to: string }).forwards_to));
  run(db, "update phone_numbers set provider_id = 'own-1'");
  await setTeamPhone(db, steps, SALON, "(512) 555-0122");
  assert.deepEqual(forwards(db), ["+15125550122"]);
  await buyNumber(db, steps, SALON, "+15125550171", NOON);
  await advance(db, steps, NOON);
  assert.deepEqual(forwards(db), ["+15125550122", "+15125550122"]);
  await assert.rejects(setTeamPhone(db, steps, SALON, SALON_NUMBER), code("calls_itself"));
});

test("without a voice app or a public address, calling is off instead of half working", async () => {
  const base = { apiKey: "k", profileId: "p" };
  assert.equal(telnyx({ ...base, webhookUrl: null, callAppId: "app-1" }).calls, undefined);
  assert.equal(telnyx({ ...base, webhookUrl: "https://app.example/x", callAppId: null }).calls, undefined);
});
