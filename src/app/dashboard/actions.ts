"use server";

import { refresh } from "next/cache";
import { grantConsent, publishWording, verifyLog, type LogCheck } from "@/server/consent";
import { getCustomer, receiveText, sendText } from "@/server/messages";
import { getDb } from "@/server/runtime";
import { toE164 } from "@/server/text";
import { ApiError, isKind, type Source } from "@/server/types";
import { saveEndpoint } from "@/server/webhooks";
import { weekdayTime, zoneOf } from "@/lib/format";

export type FormState = { ok: boolean; message: string; values?: Record<string, string>; secret?: string } | null;

const text = (form: FormData, name: string) => String(form.get(name) ?? "").trim();

/** The demo has no sign-in, so these work only while DEMO is on. Add a session check here before real use. */
function openDemo() {
  if (process.env.DEMO === "off") throw new ApiError(403, "sign_in_required", "The dashboard needs sign-in, which isn’t built.", "Use the API.");
  return getDb();
}

/** Turns a refusal into a message beside the form and keeps what was typed. */
function attempt(form: FormData, work: () => FormState): FormState {
  try {
    const state = work();
    refresh();
    return state;
  } catch (error) {
    if (!(error instanceof ApiError)) throw error;
    const values = Object.fromEntries([...form].filter((entry): entry is [string, string] => typeof entry[1] === "string"));
    return { ok: false, message: `${error.message} ${error.fix}`.trim().replaceAll("'", "’"), values };
  }
}

function phoneFrom(form: FormData): string {
  const phone = toE164(form.get("phone"));
  if (!phone) throw new ApiError(400, "invalid_phone", "That isn’t a US phone number.", "Enter 10 digits, like (512) 555-0142.");
  return phone;
}

function kindFrom(form: FormData) {
  const kind = form.get("kind");
  if (!isKind(kind)) throw new ApiError(400, "invalid_kind", "Choose a kind of text.", "");
  return kind;
}

export async function sendAction(customerId: string, _: FormState, form: FormData): Promise<FormState> {
  return attempt(form, () => {
    const to = phoneFrom(form);
    const { body } = sendText(openDemo(), customerId, { to, kind: kindFrom(form), body: text(form, "body") }, null);
    if (!body.success) return { ok: false, message: `Not sent. ${body.error}`, values: { phone: text(form, "phone"), kind: text(form, "kind"), body: text(form, "body") } };
    const { send_at: sendAt } = body.data as { send_at: string | null };
    return { ok: true, message: sendAt ? `It’s outside texting hours there. This goes out ${weekdayTime(Date.parse(sendAt), zoneOf(to))}.` : "On its way." };
  });
}

const FORM_SOURCES: readonly Source[] = ["web_form", "keyword", "paper"];
const MISSING_DETAIL: Partial<Record<Source, string>> = {
  web_form: "Enter the page the form is on.",
  keyword: "Enter what they texted and where they saw it.",
  paper: "Enter who collected the form, and where.",
};

export async function consentAction(customerId: string, _: FormState, form: FormData): Promise<FormState> {
  return attempt(form, () => {
    const db = openDemo();
    getCustomer(db, customerId);
    const source = FORM_SOURCES.find((item) => item === form.get("source")) ?? "web_form";
    const detail = text(form, "detail");
    if (!detail) throw new ApiError(422, "proof_incomplete", "This record has no evidence yet.", MISSING_DETAIL[source] ?? "");
    const { open } = grantConsent(db, {
      customerId, phone: phoneFrom(form), kind: kindFrom(form), source, wording: text(form, "wording") || null,
      ...(source === "web_form" ? { pageUrl: detail, ip: "203.0.113.50" } : { note: detail }),
    });
    return { ok: true, message: open ? "Saved. This person can be texted now." : "Saved to the history. A later STOP still applies." };
  });
}

export async function wordingAction(customerId: string, _: FormState, form: FormData): Promise<FormState> {
  return attempt(form, () => {
    const db = openDemo();
    getCustomer(db, customerId);
    const { version } = publishWording(db, customerId, kindFrom(form), text(form, "body"));
    return { ok: true, message: `Version ${version} is live. People who agreed before keep the version they saw.` };
  });
}

export async function webhookAction(_: FormState, form: FormData): Promise<FormState> {
  return attempt(form, () => {
    const { secret } = saveEndpoint(openDemo(), text(form, "url"));
    return { ok: true, message: "Saved. Copy the signing secret now. It isn’t shown again.", secret };
  });
}

export async function stopAction(customerId: string, phone: string): Promise<void> {
  const db = openDemo();
  const from = toE164(phone);
  if (from) receiveText(db, { from, to: getCustomer(db, customerId).from_number, body: "STOP" });
  refresh();
}

export async function verifyAction(customerId: string): Promise<LogCheck & { ms: number }> {
  const db = openDemo();
  getCustomer(db, customerId);
  const start = performance.now();
  return { ...verifyLog(db, customerId), ms: performance.now() - start };
}
