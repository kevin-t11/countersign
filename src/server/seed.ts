import { grantInTx, publishWording, revokeInTx } from "./consent.ts";
import { one, run, tx, type Db } from "./db.ts";
import { newId, sha256 } from "./ids.ts";
import { sendText } from "./messages.ts";
import { claim } from "./worker.ts";
import type { Kind, Source, Wording } from "./types.ts";

export const DEMO_KEY = "cs_test_try_me";
const DAY = 86_400_000;
const HOUR = 3_600_000;

const CUSTOMERS = [
  {
    id: "bella-salon", name: "Bella Salon", from: "+15125550100", area: "512", site: "https://bellasalon.example",
    reminders: ["Your haircut with Maya is tomorrow at 3 PM.", "Your color appointment is Friday at 11 AM.", "Maya is running 10 minutes late. Sorry!", "Thanks for coming in! See you in six weeks.", "Your 2 PM with Theo is confirmed.", "We moved your appointment to Thursday at 4 PM.", "Your gift card is at the front desk."],
    marketing: ["20% off color through Sunday.", "New openings this Saturday. Reply to book.", "Theo has two spots left on Friday."],
    about: { reminders: "appointment reminders", marketing: "offers and openings" },
  },
  {
    id: "harbor-auto", name: "Harbor Auto Repair", from: "+12065550100", area: "206", site: "https://harborauto.example",
    reminders: ["Your car is ready for pickup until 6 PM.", "Your oil change is booked for Tuesday at 9 AM.", "We found worn brake pads. Reply to talk it over."],
    marketing: ["Winter tire swap, $60 this month."],
    about: { reminders: "updates about your car", marketing: "service offers" },
  },
  {
    id: "peak-fitness", name: "Peak Fitness", from: "+13035550100", area: "303", site: "https://peakfitness.example",
    reminders: ["Your class with Jordan starts at 6 PM.", "Tomorrow's 7 AM class moved to Studio B."],
    marketing: ["Bring a friend free this week.", "Two spots left in the December challenge."],
    about: { reminders: "class updates", marketing: "offers" },
  },
] as const;

/** The people behind the example on the home page. Each one shows a different answer. */
export const EXAMPLES = [
  { id: "priya", name: "Priya", phone: "+15125550142", note: "Agreed to reminders on the booking form" },
  { id: "marcus", name: "Marcus", phone: "+15125550163", note: "Agreed to both, then replied STOP" },
  { id: "dana", name: "Dana", phone: "+15125550187", note: "Added from a spreadsheet, with no record" },
] as const;

/** A moment `days` ago, in the afternoon across the US. */
const daytime = (now: number, days: number, random: number) =>
  Math.trunc(Math.floor(now / DAY) * DAY - Math.ceil(days) * DAY + (17 + random * 7) * HOUR);

/** The same numbers every time, so the demo doesn't change between resets. */
function generator(seed: number) {
  let state = seed;
  return () => {
    state = (state * 1_664_525 + 1_013_904_223) % 4_294_967_296;
    return state / 4_294_967_296;
  };
}

const wordingFor = (name: string, about: string, kind: Kind, version: number) =>
  [
    `I agree to get ${about} by text from ${name} at this number.`,
    version > 1 ? "Up to 4 texts a month. Message and data rates may apply." : "",
    kind === "marketing" ? "Agreeing is not a condition of purchase." : "",
    "Reply STOP to opt out.",
  ].filter(Boolean).join(" ");

export function seed(db: Db, now = Date.now()) {
  if (one(db, "select 1 from customers limit 1")) return;
  const random = generator(7);
  const pick = <T>(items: readonly T[]) => items[Math.floor(random() * items.length)];

  tx(db, () => {
    run(db, "insert into api_keys (hash, hint, created_at) values (?, ?, ?)", sha256(DEMO_KEY), DEMO_KEY, now);
    for (const customer of CUSTOMERS) {
      run(
        db, "insert into customers (id, name, from_number, texts_per_second, created_at) values (?, ?, ?, ?, ?)",
        customer.id, customer.name, customer.from, 10, now - 120 * DAY,
      );
      run(
        db, "insert into phone_numbers (phone, customer_id, status, link, created_at) values (?, ?, 'active', 'linked', ?)",
        customer.from, customer.id, now - 120 * DAY,
      );
      run(
        db, "insert into registrations (customer_id, details, stage, submitted_at, updated_at) values (?, '{}', 'approved', ?, ?)",
        customer.id, now - 120 * DAY, now - 117 * DAY,
      );
    }
  });

  const wordings = new Map<string, [Wording, Wording]>();
  for (const { id, name, about } of CUSTOMERS) {
    for (const kind of ["reminders", "marketing"] as const) {
      wordings.set(`${id}/${kind}`, [
        publishWording(db, id, kind, wordingFor(name, about[kind], kind, 1), now - 118 * DAY),
        publishWording(db, id, kind, wordingFor(name, about[kind], kind, 2), now - 40 * DAY),
      ]);
    }
  }

  type Step = { at: number; run: (at: number) => void };
  const steps: Step[] = [];
  const agree = (customer: (typeof CUSTOMERS)[number], phone: string, kind: Kind, at: number, source: Source = "web_form") => {
    const [first, second] = wordings.get(`${customer.id}/${kind}`)!;
    const proof = {
      web_form: { pageUrl: `${customer.site}/book`, ip: `203.0.113.${1 + (Number(phone.slice(-3)) % 250)}`, userAgent: "Mobile Safari 19 on iPhone" },
      keyword: { note: "Texted JOIN, from the sign at the front desk" },
      paper: { note: "Signed at the front desk, collected by Sam" },
      import: { note: "Mindbody export, column sms_opt_in_date" },
    }[source as "web_form" | "keyword" | "paper" | "import"];
    steps.push({ at, run: (when) => void grantInTx(db, {
      customerId: customer.id, phone, kind, source, happenedAt: when,
      wordingId: (when < now - 40 * DAY ? first : second).id, ...proof,
    }, when) });
  };
  const stop = (customer: (typeof CUSTOMERS)[number], phone: string, at: number, words: string) =>
    steps.push({ at, run: (when) => void revokeInTx(db, { customerId: customer.id, phone, source: "reply", note: words }, when) });

  const [salon] = CUSTOMERS;
  const [priya, marcus] = EXAMPLES;
  agree(salon, priya.phone, "reminders", daytime(now, 63, 0.4));
  agree(salon, marcus.phone, "reminders", daytime(now, 71, 0.2));
  agree(salon, marcus.phone, "marketing", daytime(now, 71, 0.2) + 4_000);
  stop(salon, marcus.phone, daytime(now, 9, 0.6), "STOP");

  const sends: { customer: (typeof CUSTOMERS)[number]; phone: string; kind: Kind; at: number }[] = [];
  for (const customer of CUSTOMERS) {
    for (let n = 0; n < 24; n += 1) {
      const phone = `+1${customer.area}5550${String(110 + n * 3 + (customer.area === "512" ? 1 : 0)).padStart(3, "0")}`;
      if (EXAMPLES.some((person) => person.phone === phone)) continue;
      const known = random() > 0.14;
      const agreedAt = daytime(now, 15 + random() * 95, random());
      if (known) agree(customer, phone, "reminders", agreedAt, pick(["web_form", "web_form", "web_form", "keyword", "paper", "import"]));
      if (known && random() > 0.55) agree(customer, phone, "marketing", agreedAt + 5_000);
      if (known && random() > 0.88) stop(customer, phone, daytime(now, 1 + random() * 9, random()), pick(["STOP", "Unsubscribe", "stop please"]));
      for (let texts = 1 + Math.floor(random() * 2); texts > 0; texts -= 1) {
        sends.push({ customer, phone, kind: random() > 0.72 ? "marketing" : "reminders", at: daytime(now, 1 + random() * 12, random()) });
      }
    }
  }
  sends.push({ customer: salon, phone: priya.phone, kind: "reminders", at: daytime(now, 1, 0.9) });
  sends.push({ customer: salon, phone: marcus.phone, kind: "reminders", at: daytime(now, 3, 0.5) });

  // One transaction per run of consent steps, in time order, so the log reads the way it would have been written.
  const texts = sends.map(({ customer, phone, kind, at }): Step => ({
    at,
    run: (when) => {
      const { body } = sendText(db, customer.id, { to: phone, body: pick(customer[kind]), kind }, newId("seed"), when);
      const id = (body.data as { message_id: string } | undefined)?.message_id;
      if (!id) return;
      const fails = random() > 0.95;
      const { send_after } = one<{ send_after: number }>(db, "select send_after from messages where id = ?", id)!;
      if (send_after > now) return;
      run(db, "update customers set next_claim_at = 0");
      for (const text of claim(db, send_after)) {
        run(
          db, "update messages set status = ?, reason = ?, sent_at = ?, finished_at = ?, lease_until = null where id = ?",
          fails ? "failed" : "delivered", fails ? "recipient_unreachable" : null, send_after + 400, send_after + 2_100, text.id,
        );
      }
    },
  }));
  const isText = new Set(texts);
  for (const step of [...steps, ...texts].sort((a, b) => a.at - b.at)) {
    const at = Math.trunc(step.at);
    if (isText.has(step)) step.run(at);
    else tx(db, () => step.run(at));
  }
  run(db, "update customers set next_claim_at = 0");
}
