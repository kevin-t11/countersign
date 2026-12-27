import type { Db } from "./db.ts";
import { getProof } from "./messages.ts";

const iso = (time: number | null) => (time === null ? null : new Date(time).toISOString());

/** One text and the permission behind it, in a form a lawyer or a carrier can read without this app. */
export function proofJson(db: Db, customerId: string, messageId: string) {
  const { message, customer, consent, intact } = getProof(db, customerId, messageId);
  return {
    message: {
      id: message.id, from: message.from_number, to: message.to_number, sent_by: customer.name, kind: message.kind,
      body: message.sent_body, status: message.status, reason: message.reason, requested_at: iso(message.created_at),
      sent_at: iso(message.sent_at), finished_at: iso(message.finished_at),
    },
    consent: consent && {
      id: consent.id, phone: consent.phone, kind: consent.kind, agreed_at: iso(consent.happened_at),
      recorded_at: iso(consent.recorded_at), source: consent.source, exact_wording: consent.wording, page_url: consent.page_url,
      ip: consent.ip, user_agent: consent.user_agent, note: consent.note, previous_hash: consent.prev_hash, hash: consent.hash,
      hash_matches: intact,
    },
  };
}
