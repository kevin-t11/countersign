import { Section } from "@/components/page";
import { Code } from "@/components/site/code";
import { DEMO_PATH, SiteShell } from "@/components/site/shell";
import { TryIt } from "@/components/site/try-it";
import { ButtonLink } from "@/components/ui/button";
import { getExample } from "@/server/example";
import { EXAMPLES } from "@/server/seed";

const PEOPLE = EXAMPLES.map(({ id, name }) => ({ value: id, label: name }));

const REQUEST = `POST /v1/messages
X-Sub-Account-Id: bella-salon
Idempotency-Key: 3f6c2a9e

{
  "to": "+15125550142",
  "kind": "reminders",
  "body": "See you at 3 PM tomorrow."
}`;

const SENT = `200 OK
{
  "success": true,
  "data": {
    "message_id": "msg_x7Rk2",
    "status": "queued",
    "consent_id": "con_9QeTf"
  }
}`;

const REFUSED = `403 Forbidden
{
  "success": false,
  "error_code": "consent_missing",
  "error": "There is no record of this
            person agreeing to texts.",
  "fix": "Record how they agreed with
          POST /v1/consent, then send
          again with a new key."
}`;

const PROOF = [
  ["Web form", "The exact sentence, the page, the time and the IP address"],
  ["Texted a keyword", "The words they sent and the sign or ad they answered"],
  ["Paper form", "The sentence on the form and who collected it"],
  ["Imported list", "The sentence, the date each person agreed and where the list came from"],
] as const;

const RULES = [
  ["STOP reaches texts already waiting", "Consent is checked when you send and again just before the carrier. Someone who opts out in between doesn’t get the text."],
  ["A spreadsheet can’t undo a STOP", "After someone opts out, only they can opt back in, with a form or a keyword. An import is kept in the history and changes nothing."],
  ["Old wording stays put", "Edit the sentence on your form and you publish a new version. Every person stays tied to the words they saw."],
  ["The log shows if it was touched", "Records can only be added. Each one carries a hash of the one before it, so a changed or missing row breaks the chain."],
] as const;

export default async function HomePage() {
  const answers = await getExample();
  return (
    <SiteShell>
      <div className="space-y-20 sm:space-y-28">
        <div className="space-y-10 sm:space-y-12">
          <div className="max-w-3xl space-y-6">
            <h1 className="text-display">Every text carries its permission</h1>
            <p className="measure text-lg leading-relaxed text-muted-foreground">
              Countersign is a texting API for software companies. No text goes out without the record of that person
              saying yes, and the record is still there when a lawyer or a carrier asks for it.
            </p>
            <div className="flex flex-wrap gap-3">
              <ButtonLink href={DEMO_PATH} look="primary">Open the demo</ButtonLink>
              <ButtonLink href="#api">See the API</ButtonLink>
            </div>
          </div>
          <TryIt people={PEOPLE} answers={answers} />
        </div>

        <Section
          title="One call. The record decides."
          description="Usually you attest that someone agreed, and the API takes your word for it. Here you say what kind of text it is, and the answer comes from what that person agreed to."
        >
          <div id="api" className="grid scroll-mt-8 gap-4 pt-2 lg:grid-cols-3">
            <Code label="You send">{REQUEST}</Code>
            <Code label="They agreed">{SENT}</Code>
            <Code label="They didn’t">{REFUSED}</Code>
          </div>
        </Section>

        <div className="grid gap-x-16 gap-y-20 lg:grid-cols-2">
          <Section title="What counts as proof" description="Each way of agreeing has to bring its own evidence. A record with something missing isn’t saved.">
            <dl className="divide-y divide-border border-y border-border">
              {PROOF.map(([source, needs]) => (
                <div key={source} className="grid gap-x-6 gap-y-1 py-4 sm:grid-cols-[9.5rem_minmax(0,1fr)]">
                  <dt className="font-semibold">{source}</dt>
                  <dd className="text-muted-foreground">{needs}</dd>
                </div>
              ))}
            </dl>
          </Section>
          <Section title="Rules it never bends" description="These hold for one text or a campaign of a thousand.">
            <dl className="divide-y divide-border border-y border-border">
              {RULES.map(([rule, why]) => (
                <div key={rule} className="space-y-1 py-4">
                  <dt className="font-semibold">{rule}</dt>
                  <dd className="text-muted-foreground">{why}</dd>
                </div>
              ))}
            </dl>
          </Section>
        </div>
      </div>
    </SiteShell>
  );
}
