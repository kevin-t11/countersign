import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { grantConsent, publishWording } from "../src/server/consent.ts";
import { openDb, run, type Db } from "../src/server/db.ts";
import type { Kind } from "../src/server/types.ts";

export const NOON = Date.parse("2026-11-18T18:00:00Z"); // Wednesday, noon in Austin
export const SALON = "bella-salon";
export const SALON_NUMBER = "+15125550100";

export const REMINDER_WORDING =
  "I agree to get appointment reminders by text from Bella Salon at this number. Reply STOP to opt out.";
export const MARKETING_WORDING =
  "I agree to get offers by text from Bella Salon. Agreeing is not a condition of purchase. Reply STOP to opt out.";

export const tempPath = () => join(mkdtempSync(join(tmpdir(), "countersign-")), "test.db");

export function addCustomer(db: Db, id: string, from: string, textsPerSecond = 10) {
  run(db, "insert into customers (id, name, from_number, texts_per_second, created_at) values (?, ?, ?, ?, ?)", id, id, from, textsPerSecond, NOON);
  run(db, "insert into phone_numbers (phone, customer_id, status, link, created_at) values (?, ?, 'active', 'linked', ?)", from, id, NOON);
}

export function setup(textsPerSecond = 10) {
  const path = tempPath();
  const db = openDb(path);
  addCustomer(db, SALON, SALON_NUMBER, textsPerSecond);
  const wording = {
    reminders: publishWording(db, SALON, "reminders", REMINDER_WORDING, NOON - 90 * 86_400_000),
    marketing: publishWording(db, SALON, "marketing", MARKETING_WORDING, NOON - 90 * 86_400_000),
  };
  return { db, path, wording };
}

export const person = (n: number) => `+1512555${String(1000 + n).slice(-4)}`;

export function agree(db: Db, phone: string, kind: Kind = "reminders", happenedAt = NOON - 86_400_000, customerId = SALON) {
  return grantConsent(db, {
    customerId, phone, kind, source: "web_form", happenedAt, ip: "203.0.113.7", pageUrl: "https://bella.example/book",
    wording: kind === "reminders" ? REMINDER_WORDING : MARKETING_WORDING,
  }, Math.max(happenedAt, NOON - 1_000));
}
