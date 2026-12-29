import { all, one, run, tx, type Db } from "./db.ts";
import type { Carrier, Outgoing } from "./providers/types.ts";
import { recordDelivery } from "./messages.ts";
import { advance } from "./onboarding.ts";
import { allowedClock } from "./quiet-hours.ts";
import type { Kind } from "./types.ts";
import { deliverDue, emit } from "./webhooks.ts";

const MINUTE = 60_000;
const LEASE = MINUTE;
const GIVE_UP = 72 * 60 * MINUTE;
const MAX_ATTEMPTS = 5;

type Due = Outgoing & { kind: Kind; granted: number | null };

/**
 * Picks the texts that may go out now and leases them to this worker.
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
        db, `select m.id, m.customer_id, m.to_number as "to", m.from_number as "from", m.sent_body as body, m.kind, n.granted
             from messages m left join consent_now n on n.customer_id = m.customer_id and n.phone = m.to_number and n.kind = m.kind
             where m.customer_id = ? and m.status = 'queued' and m.send_after <= ? order by m.send_after limit ?`,
        turn.id, now, turn.texts_per_second,
      );
      for (const { kind, granted, ...text } of due) {
        const allowed = allowedAt(text.to);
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

export async function dispatch(db: Db, carrier: Carrier, texts: Outgoing[], firstCheck = MINUTE): Promise<void> {
  if (texts.length === 0) return;
  const results = await carrier.send(texts);
  const now = Date.now();
  tx(db, () => {
    for (const result of results) {
      if (result.outcome === "accepted") {
        const checkAt = carrier.check && result.carrierId ? now + firstCheck : null;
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
 * Asks the carrier about texts nobody reported on. Telnyx repeats a missed
 * webhook only once, right away, so a restart at the wrong moment would
 * otherwise leave a text "on its way" for good.
 */
export async function askAboutTexts(db: Db, carrier: Carrier, now = Date.now(), limit = 25): Promise<number> {
  if (!carrier.check || !one(db, "select 1 from messages where check_at <= ? limit 1", now)) return 0;
  const due = all<{ id: string; carrier_id: string; sent_at: number }>(
    db, `update messages set check_at = ? + min(max(? - sent_at, 3000), ?) where id in
         (select id from messages where check_at <= ? order by check_at limit ?) returning id, carrier_id, sent_at`,
    now, now, 30 * MINUTE, now, limit,
  );
  await Promise.all(due.map(async (text) => {
    const final = await carrier.check!(text.carrier_id).catch(() => null);
    if (final) recordDelivery(db, text.id, final.status, final.reason);
    else if (now - text.sent_at > GIVE_UP) recordDelivery(db, text.id, "unconfirmed", "unconfirmed");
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
        await askAboutTexts(db, carrier);
        if (carrier.onboarding) await advance(db, carrier.onboarding);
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
