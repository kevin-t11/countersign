import type { Metadata } from "next";
import { headers } from "next/headers";
import { WebhookForm } from "@/components/dashboard/forms";
import { Row, Table } from "@/components/dashboard/table";
import { Empty, Page, PageHeader, Section } from "@/components/page";
import { Result } from "@/components/result";
import { Code } from "@/components/site/code";
import { CopyButton } from "@/components/ui/copy-button";
import { shortTime } from "@/lib/format";
import { getConfig } from "@/server/config";
import { loadCustomer } from "@/server/page-data";
import { getWebhook } from "@/server/queries";
import { DEMO_KEY } from "@/server/seed";

export const metadata: Metadata = { title: "Developers" };

const HOOK = { delivered: { tone: "good", label: "Delivered" }, pending: { tone: "wait", label: "Trying again" }, failed: { tone: "bad", label: "Gave up" } } as const;

export default async function DevelopersPage({ params }: PageProps<"/dashboard/[customer]/developers">) {
  const [{ customer: id }, requestHeaders] = await Promise.all([params, headers()]);
  const { db, customer, zone } = await loadCustomer(id);
  const live = getConfig();
  const { endpoint, events } = getWebhook(db);
  const host = requestHeaders.get("host") ?? "localhost:3000";
  const origin = `${host.startsWith("localhost") || host.startsWith("127.") ? "http" : "https"}://${host}`;
  const curl = `curl ${origin}/v1/messages \\
  -H "X-API-Key: ${live ? "$COUNTERSIGN_API_KEY" : DEMO_KEY}" \\
  -H "X-Sub-Account-Id: ${customer.id}" \\
  -H "Idempotency-Key: $(uuidgen)" \\
  -H "Content-Type: application/json" \\
  -d '{"to":"+15125550142","kind":"reminders","body":"See you at 3 PM."}'`;

  return (
    <Page>
      <PageHeader title="Developers" description={live ? "Send from your own code with the API_KEY from your settings. These are real texts." : "Send from your own code with the demo key. The checks are real and the carrier is simulated."} action={<CopyButton text={curl} label="Copy request" />} />
      <Section title="Send a text"><Code label="Terminal">{curl}</Code></Section>
      <Section title="Calls">
        <Table label="API calls" columns={["Call", "What it does"]}>
          {[
            ["POST /v1/messages", "Send one text, if the person agreed to that kind"],
            ["POST /v1/messages/bulk", "Send to up to 1,000 people and get back who was left out, and why"],
            ["GET /v1/messages/{id}/proof", "The text, the consent record behind it and its hash"],
            ["POST /v1/emails", "Send one email, if the person agreed to email"],
            ["POST /v1/calls", "Ring your team, then the person. GET shows how each call went"],
            ["POST /v1/consent", "Save how someone agreed, for a phone or an email address"],
            ["POST /v1/consent/revoke", "Save that someone asked to stop"],
            ["GET /v1/consent/{phone or email}", "What a person can be sent, and their history"],
            ["GET /v1/consent/verify", "Recompute every hash in the log"],
            ["POST /v1/sub-accounts", "Add a customer"],
            ["GET /v1/numbers?area_code=512", "Numbers for sale in an area code"],
            ["POST /v1/numbers", "Buy a number for a customer"],
            ["POST /v1/registration", "File a customer with the carriers. GET shows where it stands"],
            ["POST /v1/email-domain", "Set the address a customer emails from. GET shows the DNS records"],
            ["POST /v1/team-phone", "The phone that rings first, and when people call back"],
            ["POST /v1/wordings", "Publish a new version of the sentence people agree to"],
          ].map(([call, does]) => (
            <Row key={call}><td className="font-mono text-caption">{call}</td><td className="text-muted-foreground md:whitespace-normal!">{does}</td></Row>
          ))}
        </Table>
      </Section>
      <Section title="Webhook" description={endpoint ? `Events go to ${endpoint.url}` : "Get told when a message is delivered or fails, a call ends, or someone opts in or out."}>
        <WebhookForm url={endpoint?.url ?? null} />
        {events.length > 0 ? (
          <Table label="Recent events" columns={["Event", "Result", "Your server said", "Tries", "Created"]}>
            {events.map((event) => (
              <Row key={event.id}>
                <td className="font-mono text-caption">{event.event}</td>
                <td><Result {...HOOK[event.status as keyof typeof HOOK]} /></td>
                <td className="text-muted-foreground">{event.last_response ?? "No answer yet"}</td>
                <td className="tabular-nums">{event.attempts}</td>
                <td className="text-muted-foreground tabular-nums">{shortTime(event.created_at, zone)}</td>
              </Row>
            ))}
          </Table>
        ) : endpoint ? <Empty title="No events yet">Send a text and its events show up here.</Empty> : null}
      </Section>
    </Page>
  );
}
