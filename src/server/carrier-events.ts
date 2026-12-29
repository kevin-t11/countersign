import { run, type Db } from "./db.ts";
import { recordLeg } from "./calls.ts";
import { lookAtDomain } from "./email.ts";
import { receiveText, recordByCarrierId, unsubscribe } from "./messages.ts";
import { lookNow } from "./onboarding.ts";
import { emailFinal, finalOf, legEvent } from "./providers/telnyx.ts";
import type { Carrier } from "./providers/types.ts";
import { toE164 } from "./text.ts";
import { ApiError } from "./types.ts";

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json => typeof value === "object" && value !== null;
const phoneOf = (value: unknown) => (isObject(value) ? toE164(value.phone_number) : null);

/**
 * Acts on one Telnyx event. Telnyx may send the same one twice, so its id is
 * kept, and only after the work is done: if something fails, the repeat counts.
 */
export async function handleTelnyx(db: Db, carrier: Pick<Carrier, "calls">, event: unknown, now = Date.now()): Promise<"done" | "repeat" | "ignored"> {
  const data = isObject(event) && isObject(event.data) ? event.data : null;
  const payload = data && isObject(data.payload) ? data.payload : null;
  if (!data || !payload || typeof data.id !== "string") return "ignored";
  if (db.prepare("select 1 from carrier_events where id = ?").get(data.id)) return "repeat";

  const type = String(data.event_type);
  if (type === "message.finalized") {
    const final = finalOf(payload);
    if (final) recordByCarrierId(db, String(payload.id), final, now);
  } else if (type === "message.received") {
    const from = phoneOf(payload.from);
    const to = Array.isArray(payload.to) ? phoneOf(payload.to[0]) : null;
    try {
      if (from && to) receiveText(db, { from, to, body: String(payload.text ?? "") }, now);
    } catch (error) {
      // A reply to a number that isn't in this app. Nothing to do, and failing would only make Telnyx send it again.
      if (!(error instanceof ApiError)) throw error;
    }
  } else if (type.startsWith("10dlc.")) {
    lookNow(db, now);
  } else if (type === "email.complained") {
    unsubscribe(db, { carrierId: String(payload.id) }, "Marked an email as spam", now);
  } else if (type.startsWith("email_domain.")) {
    lookAtDomain(db, String(payload.domain), now);
  } else if (type.startsWith("email.")) {
    // An address that ran out of tries is reported as a bounce, and only the second name says so.
    const final = emailFinal(String(data.canonical_event_type ?? type).replace("email.", ""));
    if (final) recordByCarrierId(db, String(payload.id), final, now);
  } else if (type.startsWith("call.") && carrier.calls) {
    const leg = legEvent(type, payload);
    if (leg) await recordLeg(db, carrier.calls, leg, now);
  }
  run(db, "insert into carrier_events (id, received_at) values (?, ?) on conflict do nothing", data.id, now);
  return "done";
}
