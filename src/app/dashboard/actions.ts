"use server";

import { refresh } from "next/cache";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getConfig } from "@/server/config";
import { grantConsent, publishWording, verifyLog, type LogCheck } from "@/server/consent";
import { getCustomer, receiveText, sendText } from "@/server/messages";
import type { Db } from "@/server/db";
import { addCustomer, addOwnNumber, buyNumber, register, searchNumbers, setTestMode } from "@/server/onboarding";
import { isOwner } from "@/server/owner";
import type { NumberOffer } from "@/server/providers/types";
import { getCarrier, getDb } from "@/server/runtime";
import { toE164 } from "@/server/text";
import { ApiError, isKind, type Source } from "@/server/types";
import { saveEndpoint } from "@/server/webhooks";
import { weekdayTime, zoneOf } from "@/lib/format";

export type FormState = { ok: boolean; message: string; values?: Record<string, string>; secret?: string; offers?: NumberOffer[] } | null;

const text = (form: FormData, name: string) => String(form.get(name) ?? "").trim();

/** Every action checks who is asking. A server action can be called without opening the page it belongs to. */
async function openDashboard() {
  if (!isOwner((await headers()).get("authorization"))) throw new ApiError(403, "sign_in_required", "Sign in to the dashboard first.", "");
  return getDb();
}

/** Turns a refusal into a message beside the form and keeps what was typed. */
async function attempt(form: FormData, work: (db: Db) => FormState | Promise<FormState>): Promise<FormState> {
  try {
    const state = await work(await openDashboard());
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
  return attempt(form, (db) => {
    const to = phoneFrom(form);
    const { body } = sendText(db, customerId, { to, kind: kindFrom(form), body: text(form, "body") }, null);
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
  return attempt(form, (db) => {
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
  return attempt(form, (db) => {
    getCustomer(db, customerId);
    const { version } = publishWording(db, customerId, kindFrom(form), text(form, "body"));
    return { ok: true, message: `Version ${version} is live. People who agreed before keep the version they saw.` };
  });
}

export async function webhookAction(_: FormState, form: FormData): Promise<FormState> {
  return attempt(form, (db) => {
    const { secret } = saveEndpoint(db, text(form, "url"));
    return { ok: true, message: "Saved. Copy the signing secret now. It isn’t shown again.", secret };
  });
}

export async function stopAction(customerId: string, phone: string): Promise<void> {
  const db = await openDashboard();
  const from = toE164(phone);
  const { from_number: to } = getCustomer(db, customerId);
  // In live mode only the person's own phone can say this.
  if (from && to && !getConfig()) receiveText(db, { from, to, body: "STOP" });
  refresh();
}

export async function verifyAction(customerId: string): Promise<LogCheck & { ms: number }> {
  const db = await openDashboard();
  getCustomer(db, customerId);
  const start = performance.now();
  return { ...verifyLog(db, customerId), ms: performance.now() - start };
}

function onboarding() {
  const { onboarding: steps } = getCarrier();
  if (!steps) throw new ApiError(409, "done_elsewhere", "Numbers and registration are handled in your carrier's own app.", "Add the number here once it works there.");
  return steps;
}

export async function addCustomerAction(_: FormState, form: FormData): Promise<FormState> {
  let id = "";
  const state = await attempt(form, (db) => {
    id = addCustomer(db, text(form, "name")).id;
    return { ok: true, message: "Added." };
  });
  if (!state?.ok) return state;
  redirect(`/dashboard/${id}/setup`);
}

export async function findNumbersAction(_: FormState, form: FormData): Promise<FormState> {
  return attempt(form, async () => {
    const offers = await searchNumbers(onboarding(), text(form, "areaCode"));
    return offers.length > 0
      ? { ok: true, message: "", offers }
      : { ok: false, message: "No numbers are free in that area code. Try one nearby.", values: { areaCode: text(form, "areaCode") } };
  });
}

export async function buyNumberAction(customerId: string, _: FormState, form: FormData): Promise<FormState> {
  return attempt(form, async (db) => {
    await buyNumber(db, onboarding(), customerId, text(form, "phone"));
    return { ok: true, message: "Ordered. It’s usually ready in a minute." };
  });
}

export async function ownNumberAction(customerId: string, _: FormState, form: FormData): Promise<FormState> {
  return attempt(form, async (db) => {
    await addOwnNumber(db, getCarrier().onboarding ?? null, customerId, text(form, "phone"));
    return { ok: true, message: "Added." };
  });
}

export async function testModeAction(customerId: string, phone: string, on: boolean, _: FormState, form: FormData): Promise<FormState> {
  return attempt(form, async (db) => {
    await setTestMode(db, onboarding(), customerId, phone, on);
    return { ok: true, message: on ? "Test mode is on." : "Test mode is off." };
  });
}

export async function registerAction(customerId: string, _: FormState, form: FormData): Promise<FormState> {
  return attempt(form, async (db) => {
    if (form.get("agree") !== "yes") throw new ApiError(422, "not_confirmed", "Tick the box to confirm.", "");
    const business = Object.fromEntries([...form].filter((entry): entry is [string, string] => typeof entry[1] === "string"));
    await register(db, onboarding(), customerId, { business, samples: [text(form, "sample1"), text(form, "sample2")] });
    return { ok: true, message: "Filed. This page shows each step as the carriers answer." };
  });
}
