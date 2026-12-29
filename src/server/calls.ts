import { callMicros } from "../lib/pricing.ts";
import { formatPhone } from "../lib/format.ts";
import { decideCall } from "./consent.ts";
import { all, one, run, tx, type Db } from "./db.ts";
import { newId } from "./ids.ts";
import { getCustomer } from "./messages.ts";
import { ProviderError, type CallService, type LegEvent, type Onboarding } from "./providers/types.ts";
import { nextAllowed } from "./quiet-hours.ts";
import { toE164 } from "./text.ts";
import { ApiError, isKind, KINDS, type Kind } from "./types.ts";
import { emit } from "./webhooks.ts";

export type CallStatus = "ringing_team" | "ringing_person" | "talking" | "done" | "missed" | "failed" | "refused";

export type Call = {
  id: string;
  customer_id: string;
  recipient: string;
  sender: string;
  team_phone: string;
  kind: Kind;
  status: CallStatus;
  reason: string | null;
  consent_event_id: string | null;
  team_leg: string | null;
  person_leg: string | null;
  created_at: number;
  answered_at: number | null;
  finished_at: number | null;
};

const OPEN = "('ringing_team', 'ringing_person', 'talking')";
const MINUTE = 60_000;

export const getCall = (db: Db, id: string) => one<Call>(db, "select * from calls where id = ?", id) ?? null;

export const listCalls = (db: Db, customerId: string, limit = 50) =>
  all<Call>(db, "select * from calls where customer_id = ? order by created_at desc limit ?", customerId, limit);

export const listCallsTo = (db: Db, customerId: string, phone: string) =>
  all<Call>(db, "select * from calls where customer_id = ? and recipient = ? order by created_at desc limit 20", customerId, phone);

export const talked = (call: Pick<Call, "answered_at" | "finished_at">) =>
  call.answered_at && call.finished_at ? Math.max(0, call.finished_at - call.answered_at) : 0;

export const callPrice = (call: Pick<Call, "answered_at" | "finished_at">) => callMicros(talked(call));

const iso = (time: number | null) => (time === null ? null : new Date(time).toISOString());

/** A call as the API shows it. */
export const callShape = (call: Call) => ({
  call_id: call.id, to: call.recipient, from: call.sender, team_phone: call.team_phone, kind: call.kind, status: call.status, reason: call.reason,
  consent_id: call.consent_event_id, talked_seconds: Math.ceil(talked(call) / 1_000), price: callPrice(call) / 1_000_000,
  started_at: iso(call.created_at), answered_at: iso(call.answered_at), ended_at: iso(call.finished_at),
});

/** Why this person can't be called right now, or null. Asked when the call starts and again before their phone rings. */
function objection(db: Db, call: Pick<Call, "customer_id" | "recipient" | "kind">, now: number) {
  const decision = decideCall(db, call.customer_id, call.recipient, call.kind);
  if (!decision.ok) return { ...decision, eventId: null };
  if (nextAllowed(call.recipient, now) > now) {
    return { code: "outside_hours", message: "It's too early or too late to call there.", fix: "Try again in their daytime.", eventId: decision.eventId };
  }
  return null;
}

/**
 * Starts a call. The team's phone rings first, and the person's only after
 * someone on the team presses 1, so nobody picks up to silence or a voicemail.
 */
export async function startCall(
  db: Db, provider: CallService, customerId: string, input: { to?: unknown; kind?: unknown }, now = Date.now(),
): Promise<Call> {
  const customer = getCustomer(db, customerId);
  const to = toE164(input.to);
  const { kind } = input;
  if (!to) throw new ApiError(400, "invalid_to", "to isn't a US phone number.", "Send it like +15125550142.");
  if (!isKind(kind)) throw new ApiError(400, "invalid_kind", "kind says what the call is about.", `Send kind as ${KINDS.join(" or ")}.`);
  if (!customer.from_number) throw new ApiError(409, "number_missing", `${customer.name} has no phone number yet.`, "Get one on the Setup page.");
  if (!customer.team_phone) throw new ApiError(409, "team_phone_missing", "There is no phone to ring first.", "Add your team's phone on the Setup page.");
  if (to === customer.team_phone) throw new ApiError(400, "calling_yourself", "That's your team's own phone.", "Enter the person's number.");

  const { call, no } = tx(db, () => {
    if (one(db, `select 1 from calls where team_phone = ? and status in ${OPEN}`, customer.team_phone)) {
      throw new ApiError(409, "line_busy", "Your team's phone is already on a call from here.", "Finish that one first.");
    }
    const no = objection(db, { customer_id: customerId, recipient: to, kind }, now);
    const decision = no ? null : decideCall(db, customerId, to, kind);
    const call = one<Call>(
      db, `insert into calls (id, customer_id, recipient, sender, team_phone, kind, status, reason, consent_event_id, check_at, created_at, finished_at)
           values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) returning *`,
      newId("call"), customerId, to, customer.from_number, customer.team_phone, kind, no ? "refused" : "ringing_team", no?.code ?? null,
      decision?.ok ? decision.eventId : null, no ? null : now + MINUTE, now, no ? now : null,
    )!;
    return { call, no };
  });
  if (no) throw new ApiError(403, no.code, no.message, no.fix, { call_id: call.id });

  try {
    const leg = await provider.ringTeam({ id: call.id, from: call.sender, to: call.team_phone, person: to });
    run(db, "update calls set team_leg = ? where id = ?", leg, call.id);
  } catch (error) {
    if (!(error instanceof ProviderError)) throw error;
    finish(db, call.id, "failed", "carrier_refused", now);
    throw new ApiError(502, "carrier_refused", error.message, "");
  }
  return getCall(db, call.id)!;
}

/** Closes a call once. Events come twice and out of order, so only the first ending counts. */
function finish(db: Db, id: string, status: "done" | "missed" | "failed" | "refused", reason: string | null, now: number): boolean {
  return tx(db, () => {
    const changed = run(db, `update calls set status = ?, reason = ?, finished_at = ?, check_at = null where id = ? and status in ${OPEN}`, status, reason, now, id);
    if (changed) emit(db, "call_ended", { call_id: id, status, reason, talked_seconds: Math.ceil(talked(getCall(db, id)!) / 1_000) }, now);
    return changed > 0;
  });
}

/** Moves a call on only if it is still where we think it is. */
const move = (db: Db, id: string, from: CallStatus, to: CallStatus, now: number) =>
  run(db, `update calls set status = ?, check_at = ?${to === "talking" ? `, answered_at = ${now}` : ""} where id = ? and status = ?`, to, now + MINUTE, id, from) > 0;

const NO_ANSWER: Record<string, string> = { user_busy: "busy", call_rejected: "declined", not_found: "number_not_in_service" };

/** Hanging up on a call that is already over isn't a problem. */
const drop = async (provider: CallService, leg: string | null) => {
  if (leg) await provider.hangUp(leg).catch(() => {});
};

export async function recordLeg(db: Db, provider: CallService, event: LegEvent, now = Date.now()): Promise<void> {
  // An event can beat the answer to the request that caused it, so the id is taken from whichever comes first.
  run(db, `update calls set ${event.leg}_leg = coalesce(${event.leg}_leg, ?) where id = ?`, event.legId || null, event.callId);
  const call = getCall(db, event.callId);
  if (!call) return;
  if (call.finished_at !== null) {
    // Someone picked up after the call was already over. Don't leave them listening to nothing.
    if (event.type !== "ended") await drop(provider, event.legId);
    return;
  }

  if (event.leg === "team") {
    if (event.type === "answered" && call.status === "ringing_team") {
      await provider.askToConnect(call.team_leg!, call.id, `Call to ${spoken(call.recipient)}. Press 1 to connect.`).catch(() => drop(provider, call.team_leg));
    } else if (event.type === "confirmed") {
      await ringPerson(db, provider, call, now);
    } else if (event.type === "declined" && call.status === "ringing_team") {
      if (finish(db, call.id, "missed", "team_no_answer", now)) await drop(provider, call.team_leg);
    } else if (event.type === "ended") {
      if (call.status === "ringing_person") {
        if (finish(db, call.id, "missed", "team_hung_up", now)) await drop(provider, getCall(db, call.id)!.person_leg);
      } else {
        finish(db, call.id, call.status === "talking" ? "done" : "missed", call.status === "talking" ? null : "team_no_answer", now);
      }
    }
    return;
  }
  if (event.type === "answered") move(db, call.id, "ringing_person", "talking", now);
  if (event.type === "ended") {
    const wasTalking = call.status === "talking";
    if (finish(db, call.id, wasTalking ? "done" : "missed", wasTalking ? null : NO_ANSWER[event.cause] ?? "no_answer", now)) await drop(provider, call.team_leg);
  }
}

/** The team pressed 1. The person may have said stop while the team's phone was ringing, so the rules are checked again. */
async function ringPerson(db: Db, provider: CallService, call: Call, now: number) {
  const no = objection(db, call, now);
  if (no) {
    if (finish(db, call.id, "refused", no.code, now)) await drop(provider, call.team_leg);
    return;
  }
  if (!move(db, call.id, "ringing_team", "ringing_person", now)) return;
  try {
    const leg = await provider.ringPerson({ id: call.id, from: call.sender, to: call.recipient, teamLeg: call.team_leg! });
    run(db, "update calls set person_leg = ? where id = ?", leg, call.id);
    // The team hung up in the moment between the two lines above, when there was no id to hang up on yet.
    const { status } = getCall(db, call.id)!;
    if (status !== "ringing_person" && status !== "talking") await drop(provider, leg);
  } catch (error) {
    if (!(error instanceof ProviderError)) throw error;
    if (finish(db, call.id, "failed", "carrier_refused", now)) await drop(provider, call.team_leg);
  }
}

const spoken = (phone: string) => formatPhone(phone).replace(/\D/g, "").split("").join(" ");

/** If an event got lost, the call would look open for good and block the phone. This asks whether it still is. */
export async function askAboutCalls(db: Db, provider: CallService, now = Date.now()): Promise<void> {
  if (!one(db, "select 1 from calls where check_at <= ? limit 1", now)) return;
  const due = all<Call>(db, "update calls set check_at = ? where check_at <= ? returning *", now + MINUTE, now);
  for (const call of due) {
    const isAlive = call.team_leg ? await provider.isAlive(call.team_leg).catch(() => true) : now - call.created_at < 2 * MINUTE;
    if (!isAlive) await recordLeg(db, provider, { callId: call.id, leg: "team", legId: "", type: "ended", cause: "" }, now);
  }
}

/** Saves the phone that rings first, and sends calls to the business's numbers there too, so calling back works. */
export async function setTeamPhone(db: Db, onboarding: Onboarding | null, customerId: string, input: string): Promise<string> {
  const customer = getCustomer(db, customerId);
  const phone = toE164(input);
  if (!phone) throw new ApiError(400, "invalid_phone", "That isn't a US phone number.", "Enter 10 digits, like (512) 555-0142.");
  const numbers = all<{ phone: string; provider_id: string | null }>(db, "select phone, provider_id from phone_numbers where customer_id = ? and status = 'active'", customerId);
  if (numbers.some((number) => number.phone === phone)) {
    throw new ApiError(400, "calls_itself", `That's ${customer.name}'s own number here, so it would ring itself.`, "Enter the cell or desk phone your team answers.");
  }
  for (const number of numbers) {
    if (!onboarding || !number.provider_id) continue;
    await onboarding.forwardCalls(number.provider_id, phone).catch((error: unknown) => {
      if (error instanceof ProviderError) throw new ApiError(502, "carrier_refused", error.message, "");
      throw error;
    });
  }
  run(db, "update customers set team_phone = ? where id = ?", phone, customerId);
  return phone;
}
