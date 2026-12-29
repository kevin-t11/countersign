import { all, one, type Db } from "./db.ts";
import type { Channel, ConsentEvent, Customer, Kind, Message, Wording } from "./types.ts";

export const listCustomers = (db: Db) => all<Pick<Customer, "id" | "name">>(db, "select id, name from customers order by name");

export type Outcome = "sent" | "held" | "refused";
export const OUTCOMES: readonly Outcome[] = ["sent", "held", "refused"];

const WHERE: Record<Outcome, string> = {
  sent: "status in ('sending', 'sent', 'delivered') or (status = 'failed' and sent_at is not null) or (status = 'queued' and held = 0)",
  held: "status = 'queued' and held = 1",
  // Also one the carrier or the safe list turned away: it never left either.
  refused: "status = 'refused' or (status = 'failed' and sent_at is null)",
};

export type MessageRow = Pick<
  Message, "id" | "channel" | "recipient" | "kind" | "subject" | "sent_body" | "status" | "reason" | "held" | "send_after" | "created_at" | "consent_event_id"
>;

const ROW = "id, channel, recipient, kind, subject, sent_body, status, reason, held, send_after, created_at, consent_event_id";

export const PAGE_SIZE = 25;

/** One page, newest first. `before` is the time of the last one on the page above. */
export function listMessages(
  db: Db, customerId: string, channel: Channel, outcome: Outcome | null, before: number | null,
): { messages: MessageRow[]; next: number | null } {
  const rows = all<MessageRow>(
    db, `select ${ROW} from messages
         where customer_id = ? and channel = ? and created_at < ? ${outcome ? `and (${WHERE[outcome]})` : ""} order by created_at desc limit ?`,
    customerId, channel, before ?? Number.MAX_SAFE_INTEGER, PAGE_SIZE + 1,
  );
  const messages = rows.slice(0, PAGE_SIZE);
  return { messages, next: rows.length > PAGE_SIZE ? messages.at(-1)!.created_at : null };
}

export type Counts = Record<Outcome, number> & { all: number; proven: number };

export function countMessages(db: Db, customerId: string, channel: Channel): Counts {
  return one<Counts>(
    db, `select count(*) as "all", count(*) filter (where ${WHERE.sent}) as sent, count(*) filter (where ${WHERE.held}) as held,
         count(*) filter (where ${WHERE.refused}) as refused,
         count(*) filter (where (${WHERE.sent}) and consent_event_id is not null) as proven from messages where customer_id = ? and channel = ?`, customerId, channel,
  )!;
}

export type PersonRow = { phone: string; reminders: number | null; marketing: number | null; since: number; source: ConsentEvent["source"] };

export function listPeople(db: Db, customerId: string, search: string, limit = 60): PersonRow[] {
  const wanted = /[a-z@]/i.test(search) ? search.trim().toLowerCase() : search.replace(/\D/g, "");
  return all<PersonRow>(
    db, `select n.phone, max(case when n.kind = 'reminders' then n.granted end) as reminders,
         max(case when n.kind = 'marketing' then n.granted end) as marketing, max(n.since) as since, e.source
         from consent_now n join consent_events e on e.id = n.event_id
         where n.customer_id = ? and instr(n.phone, ?) > 0 group by n.phone order by since desc limit ?`,
    customerId, wanted, limit,
  );
}

export type HistoryRow = Omit<ConsentEvent, "customer_id" | "wording_id"> & { version: number | null };

export const getHistory = (db: Db, customerId: string, phone: string) =>
  all<HistoryRow>(
    db, `select e.seq, e.id, e.phone, e.kind, e.action, e.source, e.wording, e.page_url, e.ip, e.user_agent, e.note, e.happened_at,
         e.recorded_at, e.prev_hash, e.hash, w.version from consent_events e left join wordings w on w.id = e.wording_id
         where e.customer_id = ? and e.phone = ? order by e.happened_at desc, e.seq desc`, customerId, phone,
  );

export const listMessagesTo = (db: Db, customerId: string, contact: string) =>
  all<MessageRow>(
    db, `select ${ROW} from messages where customer_id = ? and recipient = ? order by created_at desc limit 20`, customerId, contact,
  );

export type WordingRow = Wording & { people: number };

export const listWordings = (db: Db, customerId: string) =>
  all<WordingRow>(
    db, `select w.*, (select count(distinct phone) from consent_events where wording_id = w.id) as people
         from wordings w where w.customer_id = ? order by w.kind desc, w.version desc`, customerId,
  );

export type HookRow = { id: string; event: string; status: string; attempts: number; last_response: string | null; created_at: number };

export function getWebhook(db: Db) {
  return {
    endpoint: one<{ url: string }>(db, "select url from webhook_endpoint") ?? null,
    events: all<HookRow>(db, "select id, event, status, attempts, last_response, created_at from webhook_events order by created_at desc limit 20"),
  };
}

export type { Kind };
