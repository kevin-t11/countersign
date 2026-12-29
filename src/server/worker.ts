import { all, one, run, tx, type Db } from "./db.ts";
import { askAboutCalls } from "./calls.ts";
import { checkDueDomains } from "./email.ts";
import type { Carrier, Handoff, Outgoing, OutgoingEmail } from "./providers/types.ts";
import { recordDelivery, unsubscribeLink } from "./messages.ts";
import { advance } from "./onboarding.ts";
import { allowedClock } from "./quiet-hours.ts";
import type { Channel, Kind } from "./types.ts";
import { deliverDue, emit } from "./webhooks.ts";

const MINUTE = 60_000;
const LEASE = MINUTE;
const GIVE_UP = 72 * 60 * MINUTE;
const MAX_ATTEMPTS = 5;

type Due = Outgoing & { kind: Kind; granted: number | null };

/**
 * Picks the texts and emails that may go out now and leases them to this worker.
 *
 * Each customer gets one turn a second and at most texts_per_second texts in
 * it. That keeps everyone under their carrier limit, and one customer's
 * 50,000-person campaign can't hold up another customer's reminders. The turn is
 * taken in the database, so the limit holds however many workers run.
 *
 * Consent and quiet hours are checked again here. Someone who replied STOP while
 * their text was waiting doesn't get it.
 */
export function claim(db: Db, now = Date.now()): Outgoing[] {
  const waiting = one(
    db, `select 1 from customers c where next_claim_at <= ? and exists
         (select 1 from messages where customer_id = c.id and status = 'queued' and send_after <= ?) limit 1`, now, now,
  );
  if (!waiting) return [];
  return tx(db, () => {
    const allowedAt = allowedClock(now);
    const ready: Outgoing[] = [];
    const turns = all<{ id: string; texts_per_second: number }>(
      db, `update customers set next_claim_at = ? where next_claim_at <= ? and exists
           (select 1 from messages where customer_id = customers.id and status = 'queued' and send_after <= ?)
           returning id, texts_per_second`, now + 1_000, now, now,
    );
    for (const turn of turns) {
      const due = all<Due>(
        db, `select m.id, m.customer_id, m.channel, m.recipient as "to", m.sender as "from", m.subject, m.sent_body as body, m.kind, n.granted
             from messages m left join consent_now n on n.customer_id = m.customer_id and n.phone = m.recipient and n.kind = m.kind
             where m.customer_id = ? and m.status = 'queued' and m.send_after <= ? order by m.send_after limit ?`,
        turn.id, now, turn.texts_per_second,
      );
      for (const { kind, granted, ...text } of due) {
        const allowed = text.channel === "text" ? allowedAt(text.to) : now;
        if (!granted) {
          run(db, "update messages set status = 'refused', reason = 'stopped_while_waiting', price_micros = 0, finished_at = ? where id = ?", now, text.id);
          emit(db, "message_failed", { message_id: text.id, status: "refused", error_reason: "stopped_while_waiting", kind }, now);
        } else if (allowed > now) {
          run(db, "update messages set send_after = ?, held = 1 where id = ?", allowed, text.id);
        } else {
          run(db, "update messages set status = 'sending', attempts = attempts + 1, lease_until = ? where id = ?", now + LEASE, text.id);
          ready.push(text);
        }
      }
    }
    return ready;
  });
}

/** Texts whose worker died go back in the queue. The carrier drops repeats by message id. */
export function releaseExpired(db: Db, now = Date.now()): number {
  if (!one(db, "select 1 from messages where status = 'sending' and lease_until < ? limit 1", now)) return 0;
  return run(db, "update messages set status = 'queued', lease_until = null where status = 'sending' and lease_until < ?", now);
}

/** What an email needs beyond its words. */
function addressed(db: Db, email: Outgoing): OutgoingEmail {
  const from = one<{ name: string; reply_to: string }>(
    db, "select c.name, d.reply_to from customers c join email_domains d on d.customer_id = c.id where c.id = ?", email.customer_id,
  )!;
  return { ...email, subject: email.subject ?? "", name: from.name, replyTo: from.reply_to, unsubscribeUrl: unsubscribeLink(email.id) };
}

async function handOver(db: Db, carrier: Carrier, messages: Outgoing[]): Promise<Handoff[]> {
  const { text = [], email = [] } = Object.groupBy(messages, (message): Channel => message.channel);
  const [texts, emails] = await Promise.all([
    text.length > 0 ? carrier.send(text) : [],
    email.length === 0 ? []
      : carrier.email?.send(email.map((item) => addressed(db, item))) ?? email.map(({ id }) => ({ id, outcome: "rejected" as const, reason: "email_not_available" })),
  ]);
  return [...texts, ...emails];
}

export async function dispatch(db: Db, carrier: Carrier, messages: Outgoing[], firstCheck = MINUTE): Promise<void> {
  if (messages.length === 0) return;
  const results = await handOver(db, carrier, messages);
  const now = Date.now();
  tx(db, () => {
    for (const result of results) {
      if (result.outcome === "accepted") {
        const checkAt = result.carrierId && (carrier.check || carrier.email?.check) ? now + firstCheck : null;
        run(
          db, "update messages set status = 'sent', sent_at = ?, carrier_id = ?, check_at = ?, lease_until = null where id = ? and status = 'sending'",
          now, result.carrierId ?? null, checkAt, result.id,
        );
        continue;
      }
      const message = one<{ attempts: number }>(db, "select attempts from messages where id = ? and status = 'sending'", result.id);
      if (!message) continue;
      if (result.outcome === "retry" && message.attempts < MAX_ATTEMPTS) {
        run(
          db, "update messages set status = 'queued', reason = ?, lease_until = null, send_after = ? where id = ?",
          result.reason, now + 2 ** message.attempts * 1_000, result.id,
        );
      } else {
        run(db, "update messages set status = 'failed', reason = ?, price_micros = 0, finished_at = ? where id = ?", result.reason, now, result.id);
        emit(db, "message_failed", { message_id: result.id, status: "failed", error_reason: result.reason }, now);
      }
    }
  });
}

/**
 * Asks the carrier about messages nobody reported on. Telnyx repeats a missed
 * webhook only once, right away, so a restart at the wrong moment would
 * otherwise leave one "on its way" for good.
 */
export async function askAboutMessages(db: Db, carrier: Carrier, now = Date.now(), limit = 25): Promise<number> {
  if (!one(db, "select 1 from messages where check_at <= ? limit 1", now)) return 0;
  const due = all<{ id: string; channel: Channel; carrier_id: string; sent_at: number }>(
    db, `update messages set check_at = ? + min(max(? - sent_at, 3000), ?) where id in
         (select id from messages where check_at <= ? order by check_at limit ?) returning id, channel, carrier_id, sent_at`,
    now, now, 30 * MINUTE, now, limit,
  );
  await Promise.all(due.map(async (message) => {
    const check = message.channel === "email" ? carrier.email?.check : carrier.check;
    const final = await check?.(message.carrier_id).catch(() => null);
    if (final) recordDelivery(db, message.id, final.status, final.reason);
    else if (now - message.sent_at > GIVE_UP) recordDelivery(db, message.id, "unconfirmed", "unconfirmed");
  }));
  return due.length;
}

/** Runs until stopped. Safe to run in several processes against one database. */
export function startWorker(db: Db, carrier: Carrier, options: { idleMs?: number; firstCheck?: number } = {}): () => Promise<void> {
  const { idleMs = 200, firstCheck = MINUTE } = options;
  let stopped = false;
  const loop = async () => {
    while (!stopped) {
      try {
        const texts = claim(db);
        await dispatch(db, carrier, texts, firstCheck);
        await askAboutMessages(db, carrier);
        if (carrier.onboarding) await advance(db, carrier.onboarding);
        if (carrier.email) await checkDueDomains(db, carrier.email);
        if (carrier.calls) await askAboutCalls(db, carrier.calls);
        const hooks = await deliverDue(db);
        releaseExpired(db);
        if (texts.length > 0 || hooks > 0) continue;
      } catch (error) {
        console.error("worker:", error);
      }
      await new Promise((resolve) => setTimeout(resolve, idleMs));
    }
  };
  const done = loop();
  return () => {
    stopped = true;
    return done;
  };
}
