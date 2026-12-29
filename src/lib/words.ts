import type { Call } from "../server/calls.ts";
import type { Channel, Kind, MessageStatus, Source } from "../server/types.ts";

/** Every label for a stored value lives here, so a thing has one name everywhere. */
export const KIND_LABEL: Record<Kind | "all", string> = { reminders: "Reminders", marketing: "Marketing", all: "Everything" };

export const CHANNEL: Record<Channel, { page: string; title: string; one: string; many: string }> = {
  text: { page: "texts", title: "Texts", one: "text", many: "texts" },
  email: { page: "emails", title: "Emails", one: "email", many: "emails" },
};

export const SOURCE_LABEL: Record<Source, string> = {
  web_form: "Web form",
  keyword: "Texted a keyword",
  paper: "Paper form",
  import: "Imported list",
  reply: "Replied",
  request: "Asked to stop",
};

const REASON_LABEL: Record<string, string> = {
  consent_missing: "No record",
  consent_wrong_kind: "Wrong kind",
  opted_out: "Opted out",
  stopped_while_waiting: "Opted out",
  recipient_unreachable: "Unreachable",
  not_on_safe_list: "Not on safe list",
  number_not_registered: "Not registered",
  registration_suspended: "Suspended",
  sending_too_fast: "Sent too fast",
  daily_limit_reached: "Daily limit",
  blocked_as_spam: "Marked as spam",
  link_blocked: "Link blocked",
  not_delivered: "Not delivered",
  unconfirmed: "Not confirmed",
  bounced: "Bounced",
  mailbox_unreachable: "Mailbox unreachable",
  address_blocked: "Address blocked",
  email_suspended: "Domain on hold",
  email_not_available: "Email is off",
  calls_not_agreed: "Calls not agreed",
  outside_hours: "Outside hours",
  team_no_answer: "Team didn’t answer",
  team_hung_up: "Team hung up",
  no_answer: "No answer",
  busy: "Busy",
  declined: "Declined",
  number_not_in_service: "Not in service",
  carrier_refused: "Carrier refused",
};

const sentence = (code: string) => code.charAt(0).toUpperCase() + code.slice(1).replaceAll("_", " ");

export type Tone = "good" | "bad" | "wait";

export function resultOf(message: { status: MessageStatus; reason: string | null; held: number }): { label: string; tone: Tone } {
  const reason = message.reason ? (REASON_LABEL[message.reason] ?? sentence(message.reason)) : null;
  switch (message.status) {
    case "delivered": return { label: "Delivered", tone: "good" };
    case "refused": return { label: reason ?? "Not sent", tone: "bad" };
    case "failed": return { label: reason ?? "Not delivered", tone: "bad" };
    case "queued": return { label: message.held ? "Waiting" : "Sending", tone: "wait" };
    default: return { label: message.reason === "unconfirmed" ? "Not confirmed" : "Sending", tone: "wait" };
  }
}

export function callResult(call: Pick<Call, "status" | "reason">): { label: string; tone: Tone } {
  switch (call.status) {
    case "ringing_team": return { label: "Ringing your team", tone: "wait" };
    case "ringing_person": return { label: "Ringing them", tone: "wait" };
    case "talking": return { label: "On the phone", tone: "good" };
    case "done": return { label: "Talked", tone: "good" };
    default: return { label: call.reason ? (REASON_LABEL[call.reason] ?? sentence(call.reason)) : "Missed", tone: "bad" };
  }
}
