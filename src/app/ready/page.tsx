import type { Metadata } from "next";
import { Card, Page, PageHeader, Section } from "@/components/page";
import { DEMO_PATH, SiteShell } from "@/components/site/shell";
import { ButtonLink } from "@/components/ui/button";
import { AUTHOR } from "@/lib/author";

export const metadata: Metadata = {
  title: "For Ready",
  description: "Ready asks for consent and doesn’t keep the proof. Here is that part, built.",
  robots: { index: false },
};

const QUOTES = [
  {
    quote: "…set it from a stored consent record, never as a constant.",
    source: "Ready’s guide for coding agents, on consent_attested",
    href: "https://docs.tryready.com/skill.md",
  },
  {
    quote: "Ready doesn’t keep that per-contact record for you. It records an attestation when you send, so the opt-in evidence has to live in your own database or CRM.",
    source: "SMS consent record schema for developers",
    href: "https://tryready.com/blog/sms-consent-record-schema-for-developers",
  },
  {
    quote: "…an opt-in date or source column comes in as a plain custom field, not a consent record.",
    source: "Contacts guide, on moving to Ready",
    href: "https://docs.tryready.com/guides/contacts",
  },
] as const;

const FIT = [
  ["Save the record", "Add POST /v1/consent. It takes the sentence, the page, the time and the IP, per number and per kind of text. Sign-ups from your hosted opt-in pages already have all of that, so they can fill it on day one."],
  ["Accept it on a send", "Let POST /v1/messages take a consent_id where consent_attested goes today. Every existing call keeps working."],
  ["Let platforms require it", "Add a switch per account that refuses a text with no record behind it. Your warnings already name January 20, 2027 for sends without the flag, so people will be in this code anyway."],
] as const;

const MEASURED = [
  ["API, 1,000 texts per call", "52,000 texts a second"],
  ["API, one text per call", "1,100 texts a second"],
  ["Worker, checking again and handing over", "77,000 texts a second"],
  ["Checking the log", "100,000 records a second"],
] as const;

const TESTED = [
  ["STOP while a text is waiting", "The person doesn’t get it"],
  ["Four workers on one queue", "1,000 texts, each sent exactly once"],
  ["A worker dies mid-send", "The same message id is handed over again, so the carrier can drop the repeat"],
  ["One customer sends a huge campaign", "Everyone else’s texts still go out on time"],
  ["STOP while your team’s phone is ringing to call them", "Their phone never rings"],
  ["Someone edits or deletes a record", "The check names the first row that no longer matches"],
] as const;

const MISSING = [
  "Separate logins. Live mode has one password for the whole dashboard.",
  "Phone numbers that change owners. A yes should expire when the FCC’s database says the number was reassigned.",
  "State holidays in quiet hours. Your table has them and mine doesn’t.",
  "The API on its own server. One text per call stops at about 1,100 a second, and most of that is Next.js. The checks alone do 11,000.",
  "More than one machine. It runs on SQLite so you can start it with one command. Ready’s size needs Postgres.",
  "Bulk email, call recording and a call button in the browser. You have all three.",
  "A live run against your API. The Ready connection follows your docs and passes against a mock server.",
] as const;

function Pairs({ rows }: { rows: readonly (readonly [string, string])[] }) {
  return (
    <dl className="divide-y divide-border border-y border-border text-ui">
      {rows.map(([label, value]) => (
        <div key={label} className="flex flex-wrap justify-between gap-x-6 gap-y-0.5 py-3">
          <dt>{label}</dt>
          <dd className="font-semibold tabular-nums">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

export default function ReadyPage() {
  const contact = [AUTHOR.name, AUTHOR.email, AUTHOR.github].filter(Boolean);
  return (
    <SiteShell>
      <Page>
        <PageHeader
          title="Ready asks for consent and doesn’t keep the proof"
          description="When a customer’s customer says “I never signed up,” your platform customers have to dig the answer out of their own database. That’s the gap I’d close first, so I built it, on an API shaped like yours."
          action={<ButtonLink href={DEMO_PATH} look="primary">Open the demo</ButtonLink>}
        />

        <Section title="What your docs say" description="Two exceptions, to be fair. Sign-ups on a Ready-hosted opt-in page are stored with the time, IP and wording. A contact can also be saved with consent, but that keeps the sender’s IP and a hash of the wording, not the person’s.">
          <Card>
            <ul className="divide-y divide-border">
              {QUOTES.map(({ quote, source, href }) => (
                <li key={href} className="space-y-1.5 p-6">
                  <blockquote className="measure">“{quote}”</blockquote>
                  <p className="text-ui"><a className="link" href={href}>{source}</a></p>
                </li>
              ))}
            </ul>
          </Card>
        </Section>

        <Section title="How it would fit into Ready">
          <ol className="grid gap-x-10 gap-y-6 md:grid-cols-3">
            {FIT.map(([title, detail], index) => (
              <li key={title} className="space-y-1.5 border-t-2 border-foreground pt-4">
                <h3 className="font-semibold">{index + 1}. {title}</h3>
                <p className="text-ui text-muted-foreground">{detail}</p>
              </li>
            ))}
          </ol>
        </Section>

        <div className="grid gap-x-12 gap-y-10 lg:grid-cols-2">
          <Section title="How fast it is" description="One Bun process on a 4-core machine, with a carrier that answers at once. A million texts a day averages 12 a second.">
            <Pairs rows={MEASURED} />
          </Section>
          <Section title="What the tests cover" description="Each of these is a case that would hurt a real customer.">
            <dl className="divide-y divide-border border-y border-border text-ui">
              {TESTED.map(([situation, outcome]) => (
                <div key={situation} className="py-3">
                  <dt className="font-semibold">{situation}</dt>
                  <dd className="text-muted-foreground">{outcome}</dd>
                </div>
              ))}
            </dl>
          </Section>
        </div>

        <Section title="What’s missing" description="I’d want these before any real customer used it.">
          <ul className="measure list-disc space-y-2 ps-5 marker:text-muted-foreground">
            {MISSING.map((item) => <li key={item}>{item}</li>)}
          </ul>
        </Section>

        {contact.length > 0 ? <Section title="Get in touch"><p>{contact.join(" · ")}</p></Section> : null}
      </Page>
    </SiteShell>
  );
}
