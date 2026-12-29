import { all, one, run, tx, type Db } from "./db.ts";
import { newId, sha256, stableJson } from "./ids.ts";
import { isEmail } from "./text.ts";
import { ApiError, KINDS, type ConsentEvent, type Kind, type Source, type Wording } from "./types.ts";
import { emit } from "./webhooks.ts";

const GENESIS = "0".repeat(64);
const CLOCK_SKEW = 5 * 60_000;

/** What each way of saying yes has to come with before it counts as proof. */
const PROOF: Record<Exclude<Source, "reply" | "request">, readonly ("wording" | "page_url" | "ip" | "note" | "happened_at")[]> = {
  web_form: ["wording", "page_url", "ip"],
  keyword: ["wording", "note"],
  paper: ["wording", "note"],
  import: ["wording", "note", "happened_at"],
};

const FIX: Record<string, string> = {
  wording: "Send wording_id, or the exact sentence the person saw as wording.",
  page_url: "Send page_url, the page the form was on.",
  ip: "Send ip, the address the form was submitted from.",
  note: "Send note: the words they texted, who collected the paper form, or where the list came from.",
  happened_at: "Send happened_at, the time the person agreed.",
};

export type Grant = {
  customerId: string;
  phone: string;
  kind: Kind;
  source: Source;
  wordingId?: string | null;
  wording?: string | null;
  pageUrl?: string | null;
  ip?: string | null;
  userAgent?: string | null;
  note?: string | null;
  happenedAt?: number | null;
};

export type GrantResult = {
  event: ConsentEvent;
  /** False when the record was kept but does not let texts go out. */
  open: boolean;
  why: "stopped_later" | "import_after_stop" | null;
};

type NowRow = { granted: number; event_id: string; since: number };

function hashOf(event: Omit<ConsentEvent, "seq" | "hash">): string {
  return sha256(stableJson(event));
}

/** Must run inside tx(): it reads the end of the chain and adds to it. */
function append(db: Db, event: Omit<ConsentEvent, "seq" | "id" | "prev_hash" | "hash">): ConsentEvent {
  const last = one<{ hash: string }>(
    db, "select hash from consent_events where customer_id = ? order by seq desc limit 1", event.customer_id,
  );
  const linked = { ...event, id: newId("con"), prev_hash: last?.hash ?? GENESIS };
  const hash = hashOf(linked);
  return one<ConsentEvent>(
    db,
    `insert into consent_events (id, customer_id, phone, kind, action, source, wording_id, wording, page_url, ip,
       user_agent, note, happened_at, recorded_at, prev_hash, hash)
     values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) returning *`,
    linked.id, linked.customer_id, linked.phone, linked.kind, linked.action, linked.source, linked.wording_id,
    linked.wording, linked.page_url, linked.ip, linked.user_agent, linked.note, linked.happened_at,
    linked.recorded_at, linked.prev_hash, hash,
  )!;
}

function setNow(db: Db, event: ConsentEvent, kind: Kind, granted: 0 | 1) {
  run(
    db,
    `insert into consent_now (customer_id, phone, kind, granted, event_id, since) values (?, ?, ?, ?, ?, ?)
     on conflict (customer_id, phone, kind) do update set granted = excluded.granted, event_id = excluded.event_id, since = excluded.since`,
    event.customer_id, event.phone, kind, granted, event.id, event.happened_at,
  );
}

function resolveWording(db: Db, grant: Grant): { id: string | null; body: string | null } {
  if (!grant.wordingId) return { id: null, body: grant.wording?.trim() || null };
  const wording = one<Wording>(db, "select * from wordings where id = ? and customer_id = ?", grant.wordingId, grant.customerId);
  if (!wording) {
    throw new ApiError(404, "wording_not_found", "This customer has no wording with that id.", "List wordings with GET /v1/wordings.");
  }
  if (wording.kind !== grant.kind) {
    throw new ApiError(400, "wording_kind_mismatch", `That wording asks about ${wording.kind}, not ${grant.kind}.`, `Use a wording for ${grant.kind}.`);
  }
  return { id: wording.id, body: wording.body };
}

const EMAIL = /\be-?mails?\b/i;
const CALLS = /\bcall(s|ing)?\b/i;
/** "Email us with questions" or "call (512) 555-0100" is how to reach the business. It agrees to nothing. */
const REACH_US = /\b(call|e-?mail)\s+(us\b|\S+@\S+|\(?\+?\d)/gi;

const mentions = (wording: string | null, way: RegExp) => way.test((wording ?? "").replace(REACH_US, ""));

/** Records a yes. Call grantConsent unless you already hold a transaction. */
export function grantInTx(db: Db, grant: Grant, now: number): GrantResult {
  if (grant.source === "reply" || grant.source === "request") {
    throw new ApiError(400, "source_not_allowed", `"${grant.source}" records a no, not a yes.`, "Use web_form, keyword, paper or import.");
  }
  const wording = resolveWording(db, grant);
  const given = { wording: wording.body, page_url: grant.pageUrl, ip: grant.ip, note: grant.note, happened_at: grant.happenedAt };
  const missing = PROOF[grant.source].filter((field) => !given[field]);
  if (missing.length > 0) {
    throw new ApiError(
      422, "proof_incomplete", `A ${grant.source.replace("_", " ")} record needs ${missing.join(", ")}.`,
      missing.map((field) => FIX[field]).join(" "), { missing },
    );
  }
  if (isEmail(grant.phone) && !mentions(wording.body, EMAIL)) {
    throw new ApiError(
      422, "wording_without_email", "The sentence they agreed to doesn't mention email.",
      "A yes to texts isn't a yes to email. Ask with a sentence that says email, then record that one.",
    );
  }
  const happenedAt = grant.happenedAt ?? now;
  if (happenedAt > now + CLOCK_SKEW) {
    throw new ApiError(400, "happened_in_future", "happened_at is in the future.", "Send the time the person agreed, as ISO 8601 or Unix milliseconds.");
  }

  const event = append(db, {
    customer_id: grant.customerId, phone: grant.phone, kind: grant.kind, action: "granted", source: grant.source,
    wording_id: wording.id, wording: wording.body, page_url: grant.pageUrl ?? null, ip: grant.ip ?? null,
    user_agent: grant.userAgent ?? null, note: grant.note ?? null, happened_at: happenedAt, recorded_at: now,
  });

  const current = one<NowRow>(
    db, "select granted, event_id, since from consent_now where customer_id = ? and phone = ? and kind = ?",
    grant.customerId, grant.phone, grant.kind,
  );
  // A STOP outlasts any yes that came before it, and a spreadsheet can't undo it.
  // Only the person can, by opting in again themselves.
  if (current && !current.granted) {
    if (happenedAt <= current.since) return { event, open: false, why: "stopped_later" };
    if (grant.source === "import") return { event, open: false, why: "import_after_stop" };
  }
  if (!current || !current.granted || happenedAt >= current.since) setNow(db, event, grant.kind, 1);
  emit(db, "consent_granted", { consent_id: event.id, customer_id: event.customer_id, phone: event.phone, kind: event.kind, record_hash: event.hash }, now);
  return { event, open: true, why: null };
}

export const grantConsent = (db: Db, grant: Grant, now = Date.now()) => tx(db, () => grantInTx(db, grant, now));

/** Records a no for everything sent to that phone or inbox. It takes effect for messages already waiting to go out. */
export function revokeInTx(
  db: Db, input: { customerId: string; phone: string; source: "reply" | "request"; note: string; happenedAt?: number }, now: number,
): ConsentEvent {
  const event = append(db, {
    customer_id: input.customerId, phone: input.phone, kind: "all", action: "revoked", source: input.source,
    wording_id: null, wording: null, page_url: null, ip: null, user_agent: null, note: input.note,
    happened_at: input.happenedAt ?? now, recorded_at: now,
  });
  for (const kind of KINDS) setNow(db, event, kind, 0);
  emit(db, "contact_opted_out", { consent_id: event.id, customer_id: event.customer_id, phone: event.phone, note: event.note }, now);
  return event;
}

export const revokeConsent = (db: Db, input: Parameters<typeof revokeInTx>[1], now = Date.now()) =>
  tx(db, () => revokeInTx(db, input, now));

export type Decision =
  | { ok: true; eventId: string }
  | { ok: false; code: "consent_missing" | "consent_wrong_kind" | "opted_out"; message: string; fix: string };

const NO_RECORD = {
  message: "There is no record of this person agreeing to texts.",
  fix: "Record how they agreed with POST /v1/consent, then send again with a new Idempotency-Key.",
};
const OPTED_OUT = { message: "This person opted out.", fix: "Don't contact them. They can opt in again themselves, on a form or with a keyword." };

/** The gate. Nothing goes out unless this finds a yes for this number and this kind of text. */
export function decide(db: Db, customerId: string, phone: string, kind: Kind): Decision {
  const rows = all<NowRow & { kind: Kind }>(
    db, "select kind, granted, event_id, since from consent_now where customer_id = ? and phone = ?", customerId, phone,
  );
  const decision = decideFrom(rows, kind);
  if (decision.ok || decision.code !== "consent_missing" || !isEmail(phone)) return decision;
  return { ...decision, message: "There is no record of this person agreeing to email." };
}

export function decideFrom(rows: readonly { kind: Kind; granted: number; event_id: string }[], kind: Kind): Decision {
  const row = rows.find((item) => item.kind === kind);
  if (row?.granted) return { ok: true, eventId: row.event_id };
  if (row) return { ok: false, code: "opted_out", ...OPTED_OUT };
  const other = rows.find((item) => item.granted);
  if (!other) return { ok: false, code: "consent_missing", ...NO_RECORD };
  return {
    ok: false, code: "consent_wrong_kind",
    message: `This person agreed to ${other.kind}, not ${kind}.`,
    fix: `Ask them to agree to ${kind}, or send this as ${other.kind} if that is what it is.`,
  };
}

export type CallDecision =
  | { ok: true; eventId: string | null }
  | { ok: false; code: "opted_out" | "consent_missing" | "calls_not_agreed"; message: string; fix: string };

/**
 * Calls are one person ringing another, so the rule is different. Calling a
 * customer about their own appointment needs no form. A sales call needs a yes,
 * in words that mention calls. And someone who said stop isn't called for either.
 */
export function decideCall(db: Db, customerId: string, phone: string, kind: Kind): CallDecision {
  const row = one<{ granted: number; event_id: string; wording: string | null }>(
    db, `select n.granted, n.event_id, e.wording from consent_now n join consent_events e on e.id = n.event_id
         where n.customer_id = ? and n.phone = ? and n.kind = ?`, customerId, phone, kind,
  );
  if (row && !row.granted) return { ok: false, code: "opted_out", ...OPTED_OUT };
  if (kind === "reminders") return { ok: true, eventId: row?.event_id ?? null };
  if (!row) {
    return { ok: false, code: "consent_missing", message: "There is no record of this person agreeing to sales calls.", fix: "Record how they agreed first, or don't call to sell." };
  }
  if (mentions(row.wording, CALLS)) return { ok: true, eventId: row.event_id };
  return {
    ok: false, code: "calls_not_agreed", message: "This person agreed to offers, but the sentence they saw doesn't mention calls.",
    fix: "Send it as a text, or ask them with a sentence that mentions calls.",
  };
}

export type LogCheck = { ok: boolean; events: number; head: string; brokenAt: number | null };

/** Recomputes every hash in a customer's log. brokenAt is the first row that no longer matches. */
export function verifyLog(db: Db, customerId: string): LogCheck {
  const events = all<ConsentEvent>(db, "select * from consent_events where customer_id = ? order by seq", customerId);
  let head = GENESIS;
  for (const { seq, hash, ...event } of events) {
    if (event.prev_hash !== head || hashOf(event) !== hash) return { ok: false, events: events.length, head, brokenAt: seq };
    head = hash;
  }
  return { ok: true, events: events.length, head, brokenAt: null };
}

export function matchesHash(record: ConsentEvent): boolean {
  const { hash, ...rest } = record;
  const event: Omit<ConsentEvent, "seq" | "hash"> & { seq?: number } = { ...rest };
  delete event.seq;
  return hashOf(event) === hash;
}

export function publishWording(db: Db, customerId: string, kind: Kind, body: string, now = Date.now()): Wording {
  const text = body.trim();
  const problems = [
    text.length < 40 && "Say who is texting and what about.",
    !/\bstop\b/i.test(text) && "Tell people they can reply STOP.",
    kind === "marketing" && !/not (a )?(condition|required)/i.test(text) && "Say that agreeing isn't a condition of purchase.",
  ].filter((problem) => typeof problem === "string");
  if (problems.length > 0) throw new ApiError(422, "wording_incomplete", "This wording leaves something out.", problems.join(" "));
  return tx(db, () => {
    const last = one<{ version: number }>(
      db, "select max(version) as version from wordings where customer_id = ? and kind = ?", customerId, kind,
    );
    return one<Wording>(
      db, "insert into wordings (id, customer_id, kind, version, body, created_at) values (?, ?, ?, ?, ?, ?) returning *",
      newId("wrd"), customerId, kind, (last?.version ?? 0) + 1, text, now,
    )!;
  });
}
