export type Kind = "reminders" | "marketing";
export type Source = "web_form" | "keyword" | "paper" | "import" | "reply" | "request";
export type Channel = "text" | "email";
export type MessageStatus = "queued" | "sending" | "sent" | "delivered" | "failed" | "refused";

export const KINDS: readonly Kind[] = ["reminders", "marketing"];
export const isKind = (value: unknown): value is Kind => value === "reminders" || value === "marketing";

export type Customer = {
  id: string;
  name: string;
  from_number: string | null;
  team_phone: string | null;
  texts_per_second: number;
  created_at: number;
};

export type Wording = {
  id: string;
  customer_id: string;
  kind: Kind;
  version: number;
  body: string;
  created_at: number;
};

export type ConsentEvent = {
  seq: number;
  id: string;
  customer_id: string;
  /** A phone number, or an email address for a record about email. */
  phone: string;
  kind: Kind | "all";
  action: "granted" | "revoked";
  source: Source;
  wording_id: string | null;
  wording: string | null;
  page_url: string | null;
  ip: string | null;
  user_agent: string | null;
  note: string | null;
  happened_at: number;
  recorded_at: number;
  prev_hash: string;
  hash: string;
};

export type Message = {
  id: string;
  customer_id: string;
  channel: Channel;
  recipient: string;
  sender: string;
  kind: Kind;
  subject: string | null;
  body: string;
  sent_body: string;
  segments: number;
  status: MessageStatus;
  reason: string | null;
  consent_event_id: string | null;
  send_after: number;
  held: number;
  attempts: number;
  price_micros: number;
  created_at: number;
  sent_at: number | null;
  finished_at: number | null;
};

/** A refusal the caller can fix. `fix` always says what to do next. */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly fix: string;
  readonly extra: Record<string, unknown>;
  constructor(status: number, code: string, message: string, fix: string, extra: Record<string, unknown> = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.fix = fix;
    this.extra = extra;
  }
}
