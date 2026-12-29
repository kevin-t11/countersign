import assert from "node:assert/strict";
import { after, test } from "node:test";
import { handleTelnyx } from "../src/server/carrier-events.ts";
import { decide, grantConsent, verifyLog } from "../src/server/consent.ts";
import { one, run, type Db } from "../src/server/db.ts";
import { checkDueDomains, getEmailDomain, recordsOf, setUpEmail } from "../src/server/email.ts";
import { getProof, sendEmail, sendText, unsubscribe } from "../src/server/messages.ts";
import { countMessages, listMessages, listPeople } from "../src/server/queries.ts";
import { telnyx } from "../src/server/providers/telnyx.ts";
import { guard } from "../src/server/runtime.ts";
import { emailHtml, toE164, toEmail } from "../src/server/text.ts";
import { ApiError, type Message } from "../src/server/types.ts";
import { askAboutMessages, claim, dispatch } from "../src/server/worker.ts";
import { addCustomer, agree, NOON, person, SALON, setup } from "./helpers.ts";
import { telnyxMock } from "./telnyx-mock.ts";

const mocks: ReturnType<typeof telnyxMock>[] = [];
after(() => mocks.forEach((mock) => mock.close()));

const PRIYA = "priya@example.com";
const EMAIL_WORDING = "I agree to get appointment reminders by text and email from Bella Salon. I can unsubscribe at any time.";
const SENDER = { sender: "Hello@BellaSalon.com", replyTo: "maya@gmail.com", postalAddress: "100 Congress Ave, Austin, TX 78701" };
const code = (expected: string) => (error: unknown) => error instanceof ApiError && error.code === expected;

const agreeToEmail = (db: Db, email: string, at = NOON - 1_000, wording = EMAIL_WORDING, customerId = SALON) => grantConsent(db, {
  customerId, phone: email, kind: "reminders", source: "web_form", wording, ip: "203.0.113.7", pageUrl: "https://bella.example/book", happenedAt: at,
}, Math.max(at, NOON - 1_000));

async function ready() {
  const mock = telnyxMock();
  mocks.push(mock);
  const carrier = telnyx({ apiKey: "KEY_TEST", profileId: "profile-1", webhookUrl: "https://app.example/v1/carrier/telnyx", baseUrl: await mock.listen() });
  const { db } = setup();
  await setUpEmail(db, carrier.email!, SALON, SENDER, NOON);
  return { mock, carrier, db };
}
const write = (db: Db, to = PRIYA, extra = {}, key: string | null = null) =>
  sendEmail(db, SALON, { to, subject: "Your haircut", body: "See you at 3 PM.", kind: "reminders", ...extra }, key, NOON);
const latest = (db: Db) => one<Message & { carrier_id: string }>(db, "select * from messages where channel = 'email' order by rowid desc limit 1")!;

test("an email needs a yes that mentions email, not just a yes to texts", async () => {
  const { db } = await ready();
  agree(db, person(1));
  assert.equal(write(db).body.error_code, "consent_missing");
  assert.throws(() => agreeToEmail(db, PRIYA, NOON - 1, "I agree to get reminders by text from Bella Salon. Reply STOP to opt out."), code("wording_without_email"));
  assert.throws(() => agreeToEmail(db, PRIYA, NOON - 1, "I agree to get reminders by text from Bella Salon. Questions? Email us or email help@bella.example."), code("wording_without_email"));
  agreeToEmail(db, "  Priya@Example.com ".trim().toLowerCase());
  assert.equal(write(db, "PRIYA@example.com").status, 200);
  assert.equal(write(db, PRIYA, { kind: "marketing" }).body.error_code, "consent_wrong_kind");
  assert.equal(verifyLog(db, SALON).ok, true);
});

test("an address can't pass for a phone number, or the other way round", () => {
  assert.equal(toE164("5125550142@example.com"), null);
  assert.equal(toEmail("+15125550142"), null);
  for (const bad of ["a@b", "a b@example.com", "a@example.com, b@example.com", "<a@example.com>", "a@example..com", "a@-x.com", `${"a".repeat(65)}@example.com`]) assert.equal(toEmail(bad), null, bad);
  assert.equal(toEmail(" Priya.K+salon@Mail.Example.co "), "priya.k+salon@mail.example.co");
});

test("every email says who sent it, where they are and how to stop the next one", async () => {
  const { mock, carrier, db } = await ready();
  agreeToEmail(db, PRIYA);
  write(db);
  await dispatch(db, carrier, claim(db, NOON));
  const [sent] = mock.calls("POST", "/email_messages");
  const { id } = latest(db);
  assert.deepEqual(sent.body.from, { email: "hello@bellasalon.com", name: SALON });
  assert.deepEqual([sent.body.to, sent.body.reply_to, sent.headers["idempotency-key"]], [[{ email: PRIYA }], "maya@gmail.com", id]);
  assert.match(String(sent.body.text_body), /^See you at 3 PM\.\n\n--\nbella-salon, 100 Congress Ave, Austin, TX 78701\nUnsubscribe: http:\/\/localhost:3000\/u\/msg_/);
  assert.match(String(sent.body.html_body), new RegExp(`<a href="http://localhost:3000/u/${id}">`));
  assert.deepEqual(sent.body.headers, { "List-Unsubscribe": `<http://localhost:3000/u/${id}/now>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" });
  assert.equal(mock.calls("POST", "/messages").length, 0);
});

test("words from a customer can't become code in someone's inbox", () => {
  const html = emailHtml('<script>alert(1)</script> & "hi"\nhttps://a.example/x?a=1&b="onclick=x (see https://b.example/y).');
  assert.ok(!html.includes("<script>"));
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt; &amp; &quot;hi&quot;<br><a href="https:\/\/a\.example\/x\?a=1&amp;b=">/);
  assert.match(html, /<a href="https:\/\/b\.example\/y">https:\/\/b\.example\/y<\/a>\)\./);
});

test("a subject can't smuggle in extra headers", async () => {
  const { db } = await ready();
  agreeToEmail(db, PRIYA);
  for (const subject of ["Hi\r\nBcc: everyone@example.com", "", "x".repeat(201), undefined]) assert.throws(() => write(db, PRIYA, { subject }), code("invalid_subject"));
});

test("unsubscribing works at once, for mail already waiting, and only for that business", async () => {
  const { mock, carrier, db } = await ready();
  addCustomer(db, "harbor-auto", "+12065550100");
  agreeToEmail(db, PRIYA);
  agreeToEmail(db, PRIYA, NOON - 1_000, EMAIL_WORDING, "harbor-auto");
  write(db);
  const first = latest(db).id;
  write(db, PRIYA, { subject: "Second" });
  assert.deepEqual(unsubscribe(db, { messageId: first }, "Used the unsubscribe link", NOON), { customer: SALON, email: PRIYA });
  unsubscribe(db, { messageId: first }, "Used the unsubscribe link", NOON + 1);
  assert.equal(one<{ n: number }>(db, "select count(*) as n from consent_events where action = 'revoked'")!.n, 1);
  await dispatch(db, carrier, claim(db, NOON));
  assert.equal(mock.calls("POST", "/email_messages").length, 0);
  assert.equal(write(db).body.error_code, "opted_out");
  assert.equal(decide(db, "harbor-auto", PRIYA, "reminders").ok, true);
  assert.equal(unsubscribe(db, { messageId: "msg_unknown" }, "x", NOON), null);

  // A text can't be used to unsubscribe, and stopping email leaves texts alone.
  agree(db, person(1));
  sendText(db, SALON, { to: person(1), body: "Hi there", kind: "reminders" }, null, NOON);
  const text = one<Message>(db, "select * from messages where channel = 'text'")!;
  assert.equal(unsubscribe(db, { messageId: text.id }, "x", NOON), null);
  assert.equal(decide(db, SALON, person(1), "reminders").ok, true);
});

test("a spam complaint counts as unsubscribing, and a bounce is reported as one", async () => {
  const { carrier, db } = await ready();
  agreeToEmail(db, PRIYA);
  write(db);
  await dispatch(db, carrier, claim(db, NOON));
  const event = (id: string, type: string, canonical = type) => handleTelnyx(db, carrier, { data: { id, event_type: type, canonical_event_type: canonical, payload: { id: latest(db).carrier_id } } });
  await event("e1", "email.sent");
  assert.equal(latest(db).status, "sent");
  await event("e2", "email.bounced", "email.expired");
  assert.deepEqual([latest(db).status, latest(db).reason], ["failed", "mailbox_unreachable"]);
  await event("e3", "email.complained");
  assert.equal(await event("e3", "email.complained"), "repeat");
  assert.equal(decide(db, SALON, PRIYA, "reminders").ok, false);
});

test("a domain sends only once its records are found, and stops if one disappears", async () => {
  const mock = telnyxMock();
  mocks.push(mock);
  mock.state.dns = [];
  const carrier = telnyx({ apiKey: "KEY_TEST", profileId: "p", webhookUrl: "https://app.example/v1/carrier/telnyx", baseUrl: await mock.listen() });
  const { db } = setup();
  agreeToEmail(db, PRIYA);
  assert.throws(() => write(db), code("email_missing"));
  await assert.rejects(setUpEmail(db, carrier.email!, SALON, { ...SENDER, sender: "bella@gmail.com" }, NOON), code("free_mail_sender"));
  await setUpEmail(db, carrier.email!, SALON, SENDER, NOON);
  const domain = () => getEmailDomain(db, SALON)!;
  assert.deepEqual(recordsOf(domain()).map((record) => [record.purpose, record.found]), [["ownership", false], ["dkim", false], ["spf", false]]);
  assert.throws(() => write(db), code("email_domain_unverified"));

  mock.state.dns = ["ownership", "dkim"];
  await checkDueDomains(db, carrier.email!, NOON + 6 * 60_000);
  assert.deepEqual([domain().status, domain().check_at], ["verified", null]);
  assert.equal(write(db).status, 200);

  mock.state.dns = ["ownership"];
  await handleTelnyx(db, carrier, { data: { id: "d1", event_type: "email_domain.degraded", payload: { domain: "bellasalon.com" } } }, NOON + 10 * 60_000);
  await checkDueDomains(db, carrier.email!, NOON + 10 * 60_000);
  assert.throws(() => write(db), code("email_domain_unverified"));

  // Changing the reply address keeps the domain, and never adds it twice.
  await setUpEmail(db, carrier.email!, SALON, { ...SENDER, replyTo: "front@bellasalon.com" }, NOON + 11 * 60_000);
  assert.equal(mock.calls("POST", "/email_domains").length, 1);
  assert.deepEqual((mock.calls("PATCH", `/email_domains/${domain().provider_id}`)[0].body.tracking as { unsubscribe_tracking: boolean }).unsubscribe_tracking, false);
  addCustomer(db, "harbor-auto", "+12065550100");
  await assert.rejects(setUpEmail(db, carrier.email!, "harbor-auto", SENDER, NOON), code("email_domain_taken"));
});

test("a daily limit isn't hammered, a busy moment is retried, and nobody gets it twice", async () => {
  const { mock, carrier, db } = await ready();
  agreeToEmail(db, PRIYA);
  write(db);
  mock.state.fail = { path: "/email_messages", status: 0, hangUp: true };
  await dispatch(db, carrier, claim(db, NOON));
  assert.deepEqual([latest(db).status, latest(db).reason], ["queued", "carrier_no_answer"]);
  mock.state.fail = null;
  run(db, "update messages set send_after = 0");
  await dispatch(db, carrier, claim(db, NOON + 5_000));
  assert.equal(new Set(mock.calls("POST", "/email_messages").map((hit) => hit.headers["idempotency-key"])).size, 1);

  write(db, PRIYA, { subject: "Another" });
  mock.state.fail = { path: "/email_messages", status: 429, error: { code: "domain_graduation_limit_exceeded", title: "Too Many Requests", detail: "..." } };
  await dispatch(db, carrier, claim(db, NOON + 10_000));
  assert.deepEqual([latest(db).status, latest(db).reason, latest(db).price_micros], ["failed", "daily_limit_reached", 0]);
});

test("the safe list covers inboxes, email has no quiet hours, and lost reports are asked about", async () => {
  const { mock, carrier, db } = await ready();
  agreeToEmail(db, PRIYA);
  agreeToEmail(db, "sam@example.com");
  const night = NOON + 12 * 3_600_000;
  for (const to of [PRIYA, "sam@example.com"]) {
    const { body } = sendEmail(db, SALON, { to, subject: "Hi", body: "Hello there", kind: "reminders" }, null, night);
    assert.equal((body.data as { status: string }).status, "queued");
  }
  await dispatch(db, guard(carrier, new Set([PRIYA])), claim(db, night), 3_000);
  assert.deepEqual(mock.calls("POST", "/email_messages").map((hit) => hit.body.to), [[{ email: PRIYA }]]);
  await askAboutMessages(db, carrier, Date.now() + 4_000);
  const status = (to: string) => one<Message>(db, "select * from messages where recipient = ?", to)!;
  assert.deepEqual([status(PRIYA).status, status("sam@example.com").reason], ["delivered", "not_on_safe_list"]);
});

test("texts and emails are listed apart, and an email has the same proof as a text", async () => {
  const { db } = await ready();
  agree(db, person(1));
  agreeToEmail(db, PRIYA);
  sendText(db, SALON, { to: person(1), body: "Hi there", kind: "reminders" }, null, NOON);
  const { body } = write(db, PRIYA, {}, "key-1");
  assert.deepEqual(write(db, PRIYA, {}, "key-1").body, body);
  assert.throws(() => write(db, PRIYA, { subject: "Changed" }, "key-1"), code("idempotency_key_reused"));
  assert.deepEqual([countMessages(db, SALON, "text").all, countMessages(db, SALON, "email").all], [1, 1]);
  assert.equal(listMessages(db, SALON, "email", null, null).messages[0].subject, "Your haircut");
  const proof = getProof(db, SALON, latest(db).id);
  assert.deepEqual([proof.consent?.phone, proof.consent?.wording, proof.intact], [PRIYA, EMAIL_WORDING, true]);
  assert.deepEqual(listPeople(db, SALON, "priya").map((row) => row.phone), [PRIYA]);
  assert.deepEqual(listPeople(db, SALON, "(512) 555").map((row) => row.phone), [person(1)]);
});
