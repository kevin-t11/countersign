import { EMAIL_MICROS, priceMicros } from "../lib/pricing.ts";
import { getConfig, publicUrl } from "./config.ts";
import { decide, decideFrom, matchesHash, revokeInTx } from "./consent.ts";
import { all, one, run, tx, type Db } from "./db.ts";
import { newId, sha256, stableJson } from "./ids.ts";
import type { Final } from "./providers/types.ts";
import { allowedClock, nextAllowed } from "./quiet-hours.ts";
import { countSegments, isStop, toE164, toEmail, withStopLine } from "./text.ts";
import { ApiError, isKind, KINDS, type Channel, type ConsentEvent, type Customer, type Kind, type Message } from "./types.ts";
import { emit } from "./webhooks.ts";

export const MAX_BULK = 1_000;
const MAX_SEGMENTS = 10;

export type Answer = { status: number; body: Record<string, unknown> };

export function getCustomer(db: Db, id: string): Customer {
  const customer = one<Customer>(db, "select * from customers where id = ?", id);
  if (!customer) throw new ApiError(404, "customer_not_found", "No customer has that id.", "Check the X-Sub-Account-Id header.");
  return customer;
}

/** A text needs a number the carriers know. Throws with the step that is missing. */
function requireNumber(db: Db, customer: Customer): string {
  const { from_number: from } = customer;
  if (!from) throw new ApiError(409, "number_missing", `${customer.name} has no phone number yet.`, "Get one on the Setup page.");
  const number = one<{ link: string; test_mode: number }>(db, "select link, test_mode from phone_numbers where phone = ?", from);
  if (number?.link !== "linked" && !number?.test_mode) {
    throw new ApiError(409, "registration_missing", `The carriers haven't approved ${customer.name} yet.`, "Finish registration on the Setup page. Most approvals take a few days.");
  }
  return from;
}

type EmailSender = { sender: string; postal_address: string; status: string };

/** An email needs a domain that is proven to be theirs, and a way out that works for whoever gets it. */
function requireEmail(db: Db, customer: Customer): EmailSender {
  const domain = one<EmailSender>(db, "select sender, postal_address, status from email_domains where customer_id = ?", customer.id);
  if (!domain) throw new ApiError(409, "email_missing", `${customer.name} can't send email yet.`, "Add an email address on the Setup page.");
  if (domain.status !== "verified") throw new ApiError(409, "email_domain_unverified", "The email domain isn't verified yet.", "Add the DNS records shown on the Setup page.");
  if (getConfig() && !getConfig()!.publicUrl) {
    throw new ApiError(409, "public_url_missing", "Every email needs an unsubscribe link, and that needs this app to be online.", "Put the app online and set PUBLIC_URL.");
  }
  return domain;
}

type Draft = { id: string; channel: Channel; sender: string; to: string; subject: string | null; body: string; kind: Kind; sentBody: string; segments: number; price: number };

function checkBody(body: unknown, kind: unknown): Pick<Draft, "body" | "kind"> {
  if (typeof body !== "string" || !body.trim()) throw new ApiError(400, "invalid_body", "The message is empty.", "Send body, the words to send.");
  if (!isKind(kind)) throw new ApiError(400, "invalid_kind", "kind says which permission this message relies on.", `Send kind as ${KINDS.join(" or ")}.`);
  return { body, kind };
}

function checkText(input: { body?: unknown; kind?: unknown }): Omit<Draft, "id" | "to" | "sender"> {
  const { body, kind } = checkBody(input.body, input.kind);
  const sentBody = kind === "marketing" ? withStopLine(body) : body;
  const segments = countSegments(sentBody);
  if (segments > MAX_SEGMENTS) throw new ApiError(400, "body_too_long", `This text is ${segments} segments.`, `Keep it to ${MAX_SEGMENTS} segments, about 1,500 characters.`);
  return { channel: "text", subject: null, body, kind, sentBody, segments, price: priceMicros(segments) };
}

const INSERT = `insert into messages (id, customer_id, channel, recipient, sender, kind, subject, body, sent_body, segments, status, reason,
  consent_event_id, send_after, held, price_micros, created_at, finished_at) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;

function insert(db: Db, customerId: string, draft: Draft, now: number, sendAfter: number, consentId: string | null, reason: string | null) {
  run(
    db, INSERT, draft.id, customerId, draft.channel, draft.to, draft.sender, draft.kind, draft.subject, draft.body, draft.sentBody, draft.segments,
    reason ? "refused" : "queued", reason, consentId, sendAfter, sendAfter > now ? 1 : 0,
    reason ? 0 : draft.price, now, reason ? now : null,
  );
}

type Input = { to?: unknown; subject?: unknown; body?: unknown; kind?: unknown };
type Taken = Answer & { replayed: boolean };

export function sendText(db: Db, customerId: string, input: Input, key: string | null, now = Date.now()): Taken {
  const sender = requireNumber(db, getCustomer(db, customerId));
  const to = toE164(input.to);
  if (!to) throw new ApiError(400, "invalid_to", "to isn't a US phone number.", "Send it like +15125550142.");
  const draft = { id: newId("msg"), sender, to, ...checkText(input) };
  return take(db, customerId, draft, nextAllowed(to, now), key, now);
}

const MAX_SUBJECT = 200;
const MAX_EMAIL = 50_000;

/** The same gate for email. Every one ends with who sent it, where they are, and a link that stops the next one. */
export function sendEmail(db: Db, customerId: string, input: Input, key: string | null, now = Date.now()): Taken {
  const customer = getCustomer(db, customerId);
  const { sender, postal_address: address } = requireEmail(db, customer);
  const to = toEmail(input.to);
  if (!to) throw new ApiError(400, "invalid_to", "to isn't an email address.", "Send it like priya@example.com.");
  const subject = typeof input.subject === "string" ? input.subject.trim() : "";
  if (!subject || subject.length > MAX_SUBJECT || /[\r\n]/.test(subject)) {
    throw new ApiError(400, "invalid_subject", "The email needs a subject.", `Send subject, one line of up to ${MAX_SUBJECT} characters.`);
  }
  const { body, kind } = checkBody(input.body, input.kind);
  if (body.length > MAX_EMAIL) throw new ApiError(400, "body_too_long", "This email is too long.", `Keep it under ${MAX_EMAIL.toLocaleString("en-US")} characters.`);
  const id = newId("msg");
  const sentBody = `${body.trimEnd()}\n\n--\n${customer.name}, ${address}\nUnsubscribe: ${unsubscribeLink(id)}`;
  // Email has no quiet hours. It waits in an inbox and wakes nobody.
  return take(db, customerId, { id, channel: "email", sender, to, subject, body, kind, sentBody, segments: 1, price: EMAIL_MICROS }, now, key, now);
}

/** The id is 72 random bits, so it can't be guessed. It only ever stops email, so a forwarded link does no harm. */
export const unsubscribeLink = (messageId: string) => `${publicUrl()}/u/${messageId}`;

/**
 * Takes one message. The consent lookup, the message and the idempotency key are
 * one transaction, so a retry with the same key gets the first answer even when
 * both requests arrive together.
 */
function take(db: Db, customerId: string, draft: Draft, sendAfter: number, key: string | null, now: number): Taken {
  const requestHash = sha256(stableJson({ to: draft.to, subject: draft.subject ?? undefined, body: draft.body, kind: draft.kind }));
  if (key && key.length > 255) throw new ApiError(400, "idempotency_key_too_long", "Idempotency-Key is over 255 characters.", "Use a UUID.");

  return tx(db, () => {
    if (key) {
      const seen = one<{ request_hash: string; status: number; response: string }>(
        db, "select request_hash, status, response from idempotency_keys where customer_id = ? and key = ?", customerId, key,
      );
      if (seen && seen.request_hash !== requestHash) {
        throw new ApiError(409, "idempotency_key_reused", "This Idempotency-Key was used for a different message. Nothing was sent.", "Use a new key for each message.");
      }
      if (seen) return { status: seen.status, body: JSON.parse(seen.response), replayed: true };
    }

    const decision = decide(db, customerId, draft.to, draft.kind);
    insert(db, customerId, draft, now, sendAfter, decision.ok ? decision.eventId : null, decision.ok ? null : decision.code);
    const answer: Answer = decision.ok
      ? {
          status: sendAfter > now ? 202 : 200,
          body: {
            success: true,
            data: {
              message_id: draft.id, status: sendAfter > now ? "held" : "queued", to: draft.to, ...(draft.channel === "text" ? { segments: draft.segments } : {}),
              sent_body: draft.sentBody, consent_id: decision.eventId, send_at: sendAfter > now ? new Date(sendAfter).toISOString() : null,
            },
          },
        }
      : { status: 403, body: { success: false, error: decision.message, error_code: decision.code, fix: decision.fix, message_id: draft.id } };
    if (key) {
      run(
        db, "insert into idempotency_keys (customer_id, key, request_hash, status, response, created_at) values (?, ?, ?, ?, ?, ?)",
        customerId, key, requestHash, answer.status, JSON.stringify(answer.body), now,
      );
    }
    return { ...answer, replayed: false };
  });
}

/** The same gate for texts to up to 1,000 people at once. One person's missing record never blocks the rest. */
export function sendBulk(
  db: Db, customerId: string, input: { recipients?: unknown; body?: unknown; kind?: unknown }, now = Date.now(),
): Answer {
  const sender = requireNumber(db, getCustomer(db, customerId));
  if (!Array.isArray(input.recipients) || input.recipients.length === 0 || input.recipients.length > MAX_BULK) {
    throw new ApiError(400, "invalid_recipients", `recipients needs 1 to ${MAX_BULK} phone numbers.`, "Split a longer list into several calls.");
  }
  const text = checkText(input);
  const invalid: unknown[] = [];
  const phones = new Set<string>();
  for (const value of input.recipients) {
    const phone = toE164(value);
    if (phone) phones.add(phone);
    else invalid.push(value);
  }

  return tx(db, () => {
    const allowedAt = allowedClock(now);
    const rows = all<{ phone: string; kind: Kind; granted: number; event_id: string }>(
      db, "select phone, kind, granted, event_id from consent_now where customer_id = ? and phone in (select value from json_each(?))",
      customerId, JSON.stringify([...phones]),
    );
    const byPhone = Map.groupBy(rows, (row) => row.phone);
    const refused: { to: string; error_code: string }[] = [];
    let queued = 0;
    let held = 0;
    for (const to of phones) {
      const decision = decideFrom(byPhone.get(to) ?? [], text.kind);
      const sendAfter = allowedAt(to);
      insert(db, customerId, { id: newId("msg"), sender, to, ...text }, now, sendAfter, decision.ok ? decision.eventId : null, decision.ok ? null : decision.code);
      if (!decision.ok) refused.push({ to, error_code: decision.code });
      else if (sendAfter > now) held += 1;
      else queued += 1;
    }
    return { status: 200, body: { success: true, data: { queued, held, refused, invalid } } };
  });
}

/** What a text would do, without sending or storing anything. */
export function previewText(db: Db, customerId: string, input: { to: string; kind: Kind }, now: number) {
  const decision = decide(db, customerId, input.to, input.kind);
  return { decision, sendAfter: nextAllowed(input.to, now) };
}

/** A text from a person. STOP takes effect in the same transaction that stores it. */
export function receiveText(db: Db, input: { from: string; to: string; body: string }, now = Date.now()): { optedOut: boolean } {
  return tx(db, () => {
    const customer = one<Customer>(db, "select c.* from customers c join phone_numbers p on p.customer_id = c.id where p.phone = ?", input.to);
    if (!customer) throw new ApiError(404, "number_not_found", "None of your customers has that number.", "Check the to number.");
    const optedOut = isStop(input.body);
    if (optedOut) revokeInTx(db, { customerId: customer.id, phone: input.from, source: "reply", note: input.body.trim() }, now);
    emit(db, "inbound_reply", { customer_id: customer.id, from: input.from, to: input.to, body: input.body }, now);
    return { optedOut };
  });
}

/**
 * Someone asked for no more email: with the link, their mail app's own button,
 * or by marking one as spam. Asking twice changes nothing.
 */
export function unsubscribe(db: Db, by: { messageId: string } | { carrierId: string }, note: string, now = Date.now()): { customer: string; email: string } | null {
  return tx(db, () => {
    const [field, value] = "messageId" in by ? ["id", by.messageId] : ["carrier_id", by.carrierId];
    const message = one<{ customer_id: string; recipient: string; name: string }>(
      db, `select m.customer_id, m.recipient, c.name from messages m join customers c on c.id = m.customer_id where m.${field} = ? and m.channel = 'email'`, value,
    );
    if (!message) return null;
    const { customer_id: customerId, recipient } = message;
    const hasSomething = one(db, "select 1 from consent_now where customer_id = ? and phone = ? and granted = 1", customerId, recipient);
    if (hasSomething) revokeInTx(db, { customerId, phone: recipient, source: "request", note }, now);
    return { customer: message.name, email: recipient };
  });
}

/**
 * Saves how a message ended. Reports can arrive twice, late or out of order, so
 * only a message still on its way changes. The one exception is a failure that
 * turns into a delivery, because some carriers try again by themselves.
 */
export function recordDelivery(db: Db, id: string, status: Final["status"], reason: string | null, now = Date.now()) {
  tx(db, () => {
    const from = status === "delivered" ? "('sending', 'sent', 'failed')" : "('sending', 'sent')";
    const changed = run(
      db, `update messages set status = ?, reason = ?, finished_at = ?, check_at = null where id = ? and status in ${from}`,
      status === "unconfirmed" ? "sent" : status, reason, now, id,
    );
    if (changed && status !== "unconfirmed") {
      emit(db, status === "delivered" ? "message_delivered" : "message_failed", { message_id: id, status, error_reason: reason }, now);
    }
  });
}

export function recordByCarrierId(db: Db, carrierId: string, { status, reason }: Final, now = Date.now()) {
  const message = one<{ id: string }>(db, "select id from messages where carrier_id = ?", carrierId);
  if (message) recordDelivery(db, message.id, status, reason, now);
}

export type Proof = {
  message: Message;
  customer: Customer;
  consent: ConsentEvent | null;
  intact: boolean;
};

/** Everything needed to answer "show me they agreed" for one text. */
export function getProof(db: Db, customerId: string, messageId: string): Proof {
  const message = one<Message>(db, "select * from messages where id = ? and customer_id = ?", messageId, customerId);
  if (!message) throw new ApiError(404, "message_not_found", "No text has that id.", "Check the id and the customer.");
  const consent = message.consent_event_id
    ? one<ConsentEvent>(db, "select * from consent_events where id = ?", message.consent_event_id) ?? null
    : null;
  return { message, customer: getCustomer(db, customerId), consent, intact: consent !== null && matchesHash(consent) };
}
