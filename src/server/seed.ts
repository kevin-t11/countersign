import { decideCall, grantInTx, publishWording, revokeInTx } from "./consent.ts";
import { one, run, tx, type Db } from "./db.ts";
import { newId, sha256 } from "./ids.ts";
import { sendEmail, sendText } from "./messages.ts";
import { claim } from "./worker.ts";
import type { Kind, Source, Wording } from "./types.ts";

export const DEMO_KEY = "cs_test_try_me";
const DAY = 86_400_000;
const HOUR = 3_600_000;

const CUSTOMERS = [
  {
    id: "bella-salon", name: "Bella Salon", from: "+15125550100", area: "512", site: "https://bellasalon.example", address: "100 Congress Ave, Austin, TX 78701",
    reminders: ["Your haircut with Maya is tomorrow at 3 PM.", "Your color appointment is Friday at 11 AM.", "Maya is running 10 minutes late. Sorry!", "Thanks for coming in! See you in six weeks.", "Your 2 PM with Theo is confirmed.", "We moved your appointment to Thursday at 4 PM.", "Your gift card is at the front desk."],
    marketing: ["20% off color through Sunday.", "New openings this Saturday. Reply to book.", "Theo has two spots left on Friday."],
    subjects: { reminders: ["Your appointment", "A note about your visit"], marketing: ["This week at Bella Salon", "New openings"] },
    about: { reminders: "appointment reminders", marketing: "offers and openings" },
  },
  {
    id: "harbor-auto", name: "Harbor Auto Repair", from: "+12065550100", area: "206", site: "https://harborauto.example", address: "400 Pine St, Seattle, WA 98101",
    reminders: ["Your car is ready for pickup until 6 PM.", "Your oil change is booked for Tuesday at 9 AM.", "We found worn brake pads. Reply to talk it over."],
    marketing: ["Winter tire swap, $60 this month."],
    subjects: { reminders: ["About your car", "Your service booking"], marketing: ["Winter offers at Harbor Auto"] },
    about: { reminders: "updates about your car", marketing: "service offers" },
  },
  {
    id: "peak-fitness", name: "Peak Fitness", from: "+13035550100", area: "303", site: "https://peakfitness.example", address: "1600 Blake St, Denver, CO 80202",
    reminders: ["Your class with Jordan starts at 6 PM.", "Tomorrow's 7 AM class moved to Studio B."],
    marketing: ["Bring a friend free this week.", "Two spots left in the December challenge."],
    subjects: { reminders: ["Your class", "A change to your class"], marketing: ["This month at Peak Fitness"] },
    about: { reminders: "class updates", marketing: "offers" },
  },
] as const;

/** The people behind the example on the home page. Each one shows a different answer. */
export const EXAMPLES = [
  { id: "priya", name: "Priya", phone: "+15125550142", note: "Agreed to reminders on the booking form" },
  { id: "marcus", name: "Marcus", phone: "+15125550163", note: "Agreed to both, then replied STOP" },
  { id: "dana", name: "Dana", phone: "+15125550187", note: "Added from a spreadsheet, with no record" },
] as const;

const PEOPLE = ["priya", "sam", "lena", "omar", "grace", "theo", "nina", "carlos", "ruth", "jordan"] as const;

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

/** Version 1 asked about texts only. Version 2 names every way the business reaches people. */
const WAYS: Record<Kind, string> = { reminders: "by text or email", marketing: "by text, email or phone call" };

const wordingFor = (name: string, about: string, kind: Kind, version: number) =>
  [
    version > 1 ? `I agree to get ${about} ${WAYS[kind]} from ${name}.` : `I agree to get ${about} by text from ${name} at this number.`,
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
      const domain = new URL(customer.site).host;
      run(db, "update customers set team_phone = ? where id = ?", `+1${customer.area}5550190`, customer.id);
      run(
        db, "insert into email_domains (customer_id, domain, sender, reply_to, postal_address, provider_id, status, created_at) values (?, ?, ?, ?, ?, ?, 'verified', ?)",
        customer.id, domain, `hello@${domain}`, `team@${domain}`, customer.address, `sim-domain-${domain}-0`, now - 41 * DAY,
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
      web_form: { pageUrl: `${customer.site}/book`, ip: `203.0.113.${1 + (parseInt(sha256(phone).slice(0, 4), 16) % 250)}`, userAgent: "Mobile Safari 19 on iPhone" },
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

  // Its own generator, so adding emails and calls didn't change the texts.
  const other = generator(11);
  const oneOf = <T>(items: readonly T[]) => items[Math.floor(other() * items.length)];
  const emails: Step[] = [];
  const calls: Step[] = [];
  for (const customer of CUSTOMERS) {
    for (const name of PEOPLE) {
      const email = `${name}.${customer.area}@example.com`;
      const agreed = other() > 0.15;
      if (agreed) {
        const at = daytime(now, 14 + other() * 24, other());
        agree(customer, email, "reminders", at);
        if (other() > 0.25) agree(customer, email, "marketing", at + 5_000);
        if (other() > 0.85) steps.push({ at: daytime(now, 1 + other() * 5, other()), run: (when) => void revokeInTx(db, { customerId: customer.id, phone: email, source: "request", note: "Used the unsubscribe link in an email" }, when) });
      }
      const kind: Kind = other() > 0.6 ? "marketing" : "reminders";
      const [subject, bounces] = [oneOf(customer.subjects[kind]), other() > 0.93];
      emails.push({ at: daytime(now, 1 + other() * 11, other()), run: (when) => {
        const { body } = sendEmail(db, customer.id, { to: email, subject, body: oneOf(customer[kind]), kind }, null, when);
        const id = (body.data as { message_id: string } | undefined)?.message_id;
        if (!id) return;
        run(
          db, "update messages set status = ?, reason = ?, sent_at = ?, finished_at = ? where id = ?",
          bounces ? "failed" : "delivered", bounces ? "bounced" : null, when + 300, when + 1_800, id,
        );
      } });
    }
    for (let n = 0; n < 9; n += 1) {
      const phone = `+1${customer.area}5550${String(110 + n * 3 + (customer.area === "512" ? 1 : 0)).padStart(3, "0")}`;
      const kind: Kind = other() > 0.75 ? "marketing" : "reminders";
      const [answers, talk] = [other() > 0.3, (20 + Math.floor(other() * 240)) * 1_000];
      calls.push({ at: daytime(now, 1 + other() * 9, other()), run: (when) => {
        const decision = decideCall(db, customer.id, phone, kind);
        const status = !decision.ok ? "refused" : answers ? "done" : "missed";
        const answered = status === "done" ? when + 14_000 : null;
        run(
          db, `insert into calls (id, customer_id, recipient, sender, team_phone, kind, status, reason, consent_event_id, created_at, answered_at, finished_at)
               values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          newId("call"), customer.id, phone, customer.from, `+1${customer.area}5550190`, kind, status,
          !decision.ok ? decision.code : answers ? null : "no_answer", decision.ok ? decision.eventId : null,
          when, answered, answered ? answered + talk : when + (decision.ok ? 31_000 : 0),
        );
      } });
    }
  }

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
  const isAlone = new Set([...texts, ...emails]);
  for (const step of [...steps, ...calls, ...texts, ...emails].sort((a, b) => a.at - b.at)) {
    const at = Math.trunc(step.at);
    if (isAlone.has(step)) step.run(at);
    else tx(db, () => step.run(at));
  }
  run(db, "update customers set next_claim_at = 0");
}
