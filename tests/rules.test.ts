import assert from "node:assert/strict";
import { test } from "node:test";
import { nextAllowed } from "../src/server/quiet-hours.ts";
import { countSegments, isStop, toE164 } from "../src/server/text.ts";

const at = (iso: string) => Date.parse(iso);
const opens = (phone: string, iso: string) => new Date(nextAllowed(phone, at(iso))).toISOString();

test("quiet hours follow the recipient's clock and state", () => {
  const cases: [name: string, phone: string, now: string, expected: string][] = [
    ["Austin, Wednesday noon", "+15125550142", "2026-11-18T18:00:00Z", "2026-11-18T18:00:00.000Z"],
    ["Austin, 8:30 AM waits for 9", "+15125550142", "2026-11-18T14:30:00Z", "2026-11-18T15:00:00.000Z"],
    ["Austin, Sunday morning waits for noon", "+15125550142", "2026-11-22T16:00:00Z", "2026-11-22T18:00:00.000Z"],
    ["Miami, 8:05 PM waits for morning", "+13055550142", "2026-11-19T01:05:00Z", "2026-11-19T13:00:00.000Z"],
    ["New York, 8:05 PM is fine", "+12125550142", "2026-11-19T01:05:00Z", "2026-11-19T01:05:00.000Z"],
    ["Philadelphia, Saturday night skips Sunday", "+12155550142", "2026-11-22T01:00:00Z", "2026-11-23T14:00:00.000Z"],
    ["Honolulu, morning in New York is night there", "+18085550142", "2026-11-18T14:00:00Z", "2026-11-18T18:00:00.000Z"],
    ["Phoenix keeps standard time in July", "+16025550142", "2026-07-15T14:30:00Z", "2026-07-15T15:00:00.000Z"],
    ["An unknown area waits for both coasts", "+15005550142", "2026-11-18T14:00:00Z", "2026-11-18T16:00:00.000Z"],
    ["Pensacola is on a time zone line, so both must be open", "+18505550142", "2026-11-18T13:30:00Z", "2026-11-18T14:00:00.000Z"],
  ];
  for (const [name, phone, now, expected] of cases) assert.equal(opens(phone, now), expected, name);
});

test("segments match what carriers bill", () => {
  assert.equal(countSegments("a".repeat(160)), 1);
  assert.equal(countSegments("a".repeat(161)), 2);
  assert.equal(countSegments("a".repeat(306)), 2);
  assert.equal(countSegments("a".repeat(307)), 3);
  assert.equal(countSegments("€".repeat(80)), 1);
  assert.equal(countSegments("€".repeat(81)), 2);
  assert.equal(countSegments("é".repeat(160)), 1);
  assert.equal(countSegments(`${"a".repeat(69)}á`), 1);
  assert.equal(countSegments(`${"a".repeat(70)}á`), 2);
  assert.equal(countSegments(`${"a".repeat(68)}🎉`), 1);
  assert.equal(countSegments(`${"a".repeat(69)}🎉`), 2);
});

test("phone numbers and STOP words are read the way people type them", () => {
  assert.equal(toE164("(512) 555-0142"), "+15125550142");
  assert.equal(toE164("1-512-555-0142"), "+15125550142");
  assert.equal(toE164("+44 20 7946 0958"), null);
  assert.equal(toE164("555-0142"), null);
  assert.ok(["STOP", "stop.", " Unsubscribe ", "STOP ALL"].every(isStop));
  assert.ok(["stop by later?", "don't stop", "YES"].every((body) => !isStop(body)));
});
