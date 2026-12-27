import { cacheLife } from "next/cache";
import { formatPhone, fullTime, weekdayTime, zoneOf } from "@/lib/format";
import type { SlipProps } from "@/components/slip";
import { SOURCE_LABEL } from "@/lib/words";
import { grantConsent, publishWording, revokeConsent } from "./consent.ts";
import { one, openDb, run } from "./db.ts";
import { previewText } from "./messages.ts";
import { EXAMPLES } from "./seed.ts";
import type { ConsentEvent, Kind } from "./types.ts";

export type Clock = "day" | "night";
export type ExampleKey = `${string}/${Kind}/${Clock}`;

const TIMES: Record<Clock, number> = {
  day: Date.parse("2026-11-18T20:00:00Z"),
  night: Date.parse("2026-11-19T05:00:00Z"),
};
const BODIES: Record<Kind, string> = {
  reminders: "Your haircut with Maya is tomorrow at 3 PM. Reply STOP to opt out.",
  marketing: "20% off color through Sunday. Reply STOP to opt out.",
};
const SALON = { id: "bella-salon", name: "Bella Salon", phone: "+15125550100" };

/**
 * The home page example. It runs the same gate the API uses against a small
 * in-memory database, once, and ships the answers with the page.
 */
export async function getExample(): Promise<Record<ExampleKey, SlipProps>> {
  "use cache";
  cacheLife("max");

  const db = openDb(":memory:");
  const agreedAt = Date.parse("2026-09-16T19:17:00Z");
  run(db, "insert into customers (id, name, from_number, created_at) values (?, ?, ?, ?)", SALON.id, SALON.name, SALON.phone, agreedAt);
  const wording = {
    reminders: publishWording(db, SALON.id, "reminders", "I agree to get appointment reminders by text from Bella Salon at this number. Reply STOP to opt out.", agreedAt),
    marketing: publishWording(db, SALON.id, "marketing", "I agree to get offers by text from Bella Salon. Agreeing is not a condition of purchase. Reply STOP to opt out.", agreedAt),
  };
  const [priya, marcus] = EXAMPLES;
  const agree = (phone: string, kind: Kind) => grantConsent(db, {
    customerId: SALON.id, phone, kind, source: "web_form", wordingId: wording[kind].id, ip: "203.0.113.24", pageUrl: "https://bellasalon.example/book",
  }, agreedAt);
  agree(priya.phone, "reminders");
  agree(marcus.phone, "reminders");
  agree(marcus.phone, "marketing");
  revokeConsent(db, { customerId: SALON.id, phone: marcus.phone, source: "reply", note: "STOP" }, agreedAt + 40 * 86_400_000);

  const answers: Record<ExampleKey, SlipProps> = {};
  for (const person of EXAMPLES) {
    for (const kind of ["reminders", "marketing"] as const) {
      for (const clock of ["day", "night"] as const) {
        const now = TIMES[clock];
        const zone = zoneOf(person.phone);
        const { decision, sendAfter } = previewText(db, SALON.id, { to: person.phone, kind }, now);
        const consent = decision.ok ? one<ConsentEvent>(db, "select * from consent_events where id = ?", decision.eventId)! : null;
        answers[`${person.id}/${kind}/${clock}`] = {
          heading: `Text to ${person.name}`,
          from: `${SALON.name}, ${formatPhone(SALON.phone)}`,
          body: BODIES[kind],
          result: !decision.ok ? { tone: "bad", label: "Not sent" }
            : sendAfter > now ? { tone: "wait", label: `Waiting until ${weekdayTime(sendAfter, zone)}` }
            : { tone: "good", label: "Sent" },
          detail: !decision.ok ? "No carrier saw it, and it costs nothing."
            : sendAfter > now ? "It’s too late to text someone in Texas. It goes out by itself in the morning."
            : "It’s 2 PM in Austin, inside texting hours.",
          permission: consent && {
            wording: consent.wording!,
            agreed: fullTime(consent.happened_at, zone),
            how: `${SOURCE_LABEL[consent.source]} at bellasalon.example/book`,
          },
          empty: decision.ok ? undefined : EMPTY[decision.code],
        };
      }
    }
  }
  db.close();
  return answers;
}

const EMPTY = {
  consent_missing: { title: "No permission on record", detail: "This number came from a spreadsheet. Nobody can show when, where or how the person agreed." },
  consent_wrong_kind: { title: "Permission for something else", detail: "Priya agreed to appointment reminders. That doesn’t cover offers." },
  opted_out: { title: "Permission withdrawn", detail: "Marcus agreed in September, then replied STOP in October. The STOP wins." },
};
