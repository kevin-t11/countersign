"use client";

import { useState, useTransition } from "react";
import { callAction, consentAction, emailAction, sendAction, stopAction, verifyAction, webhookAction, wordingAction } from "@/app/dashboard/actions";
import { Button } from "@/components/ui/button";
import { Choice, TextArea, TextField } from "@/components/ui/field";
import { PlusIcon } from "@/components/ui/icons";
import { Panel } from "@/components/ui/panel";
import { Result } from "@/components/result";
import { count, formatPhone } from "@/lib/format";
import type { Kind } from "@/server/types";
import { ActionForm } from "./form";

const KINDS = [{ value: "reminders", label: "Reminders" }, { value: "marketing", label: "Marketing" }] as const;
const kindOf = (value: string | undefined): Kind => (value === "marketing" ? "marketing" : "reminders");

export function SendForm({ customerId, isLive }: { customerId: string; isLive: boolean }) {
  return (
    <Panel trigger="Send a text" title="Send a text" description={isLive ? "This is a real text. It costs money and arrives on a real phone." : "This runs the real checks. A simulated carrier takes it from there, so nobody gets a text."}>
      <ActionForm action={sendAction.bind(null, customerId)} submit="Send text" pending="Checking…">
        {(values) => (
          <>
            <TextField label="Phone number" name="phone" type="tel" autoComplete="off" placeholder="(512) 555-0142" defaultValue={values.phone} hint={isLive ? "The person has to have a consent record." : "Try a number from the Consent page, then one that isn’t there."} />
            <Choice label="Kind of text" name="kind" options={KINDS} defaultValue={kindOf(values.kind)} />
            <TextArea label="Text" name="body" placeholder="Your haircut is tomorrow at 3 PM." defaultValue={values.body} />
          </>
        )}
      </ActionForm>
    </Panel>
  );
}

export function EmailForm({ customerId, isLive }: { customerId: string; isLive: boolean }) {
  return (
    <Panel trigger="Send an email" title="Send an email" description={isLive ? "This is a real email. The business’s address and an unsubscribe link are added at the end." : "This runs the real checks, and nobody gets an email. The business’s address and an unsubscribe link are added at the end."}>
      <ActionForm action={emailAction.bind(null, customerId)} submit="Send email" pending="Checking…">
        {(values) => (
          <>
            <TextField label="Email address" name="email" type="email" autoComplete="off" placeholder="priya@example.com" defaultValue={values.email} hint={isLive ? "The person has to have agreed to email." : "Try an address from the Consent page, then one that isn’t there."} />
            <Choice label="Kind of email" name="kind" options={KINDS} defaultValue={kindOf(values.kind)} />
            <TextField label="Subject" name="subject" autoComplete="off" maxLength={200} placeholder="Your haircut tomorrow" defaultValue={values.subject} />
            <TextArea label="Email" name="body" rows={6} placeholder="See you tomorrow at 3 PM." defaultValue={values.body} />
          </>
        )}
      </ActionForm>
    </Panel>
  );
}

export function CallForm({ customerId, teamPhone, isLive }: { customerId: string; teamPhone: string; isLive: boolean }) {
  return (
    <Panel
      trigger="Call someone" title="Call someone"
      description={`Your team’s phone, ${formatPhone(teamPhone)}, rings first. Press 1 and theirs rings.${isLive ? "" : " In the demo nobody’s phone rings, and the call plays itself."}`}
    >
      <ActionForm action={callAction.bind(null, customerId)} submit="Start call" pending="Ringing…">
        {(values) => (
          <>
            <TextField label="Phone number" name="phone" type="tel" autoComplete="off" placeholder="(512) 555-0142" defaultValue={values.phone} />
            <Choice label="What it’s about" name="kind" options={CALL_KINDS} defaultValue={kindOf(values.kind)} />
            <p className="text-caption text-muted-foreground">A sales call needs a yes in words that mention calls. Nobody who opted out is called for either.</p>
          </>
        )}
      </ActionForm>
    </Panel>
  );
}

const CALL_KINDS = [{ value: "reminders", label: "Their visit or order" }, { value: "marketing", label: "Sales" }] as const;

const SOURCES = [{ value: "web_form", label: "Web form" }, { value: "keyword", label: "Keyword" }, { value: "paper", label: "Paper" }] as const;
type FormSource = (typeof SOURCES)[number]["value"];
const DETAIL: Record<FormSource, { label: string; placeholder: string }> = {
  web_form: { label: "Page the form is on", placeholder: "https://bellasalon.example/book" },
  keyword: { label: "What they texted, and where they saw it", placeholder: "Texted JOIN, from the sign at the front desk" },
  paper: { label: "Who collected it, and where", placeholder: "Signed at the front desk, collected by Sam" },
};

export function ConsentForm({ customerId, wording }: { customerId: string; wording: Partial<Record<Kind, string>> }) {
  const [source, setSource] = useState<FormSource>("web_form");
  return (
    <Panel trigger={<><PlusIcon />Record consent</>} title="Record consent" description="Your app does this through the API when someone fills in a form. Here you can do it by hand.">
      <ActionForm action={consentAction.bind(null, customerId)} submit="Save record" pending="Saving…">
        {(values) => (
          <>
            <TextField label="Phone number or email address" name="contact" autoComplete="off" autoCapitalize="none" placeholder="(512) 555-0142" defaultValue={values.contact} />
            <Choice label="They agreed to" name="kind" options={KINDS} defaultValue={kindOf(values.kind)} />
            <Choice label="How they agreed" name="source" options={SOURCES} value={source} onChange={setSource} />
            <TextField key={source} label={DETAIL[source].label} name="detail" placeholder={DETAIL[source].placeholder} defaultValue={values.detail} />
            <TextArea label="The exact sentence they saw" name="wording" defaultValue={values.wording ?? wording.reminders} hint="It’s saved word for word with this record. For an email address, it has to mention email." />
          </>
        )}
      </ActionForm>
    </Panel>
  );
}

export function WordingForm({ customerId, wording }: { customerId: string; wording: Partial<Record<Kind, string>> }) {
  return (
    <Panel trigger={<><PlusIcon />Publish a version</>} title="Publish a version" description="New sign-ups see this from now on. Older versions stay as they are.">
      <ActionForm action={wordingAction.bind(null, customerId)} submit="Publish version" pending="Publishing…">
        {(values) => (
          <>
            <Choice label="Asks people to agree to" name="kind" options={KINDS} defaultValue={kindOf(values.kind)} />
            <TextArea label="Sentence" name="body" defaultValue={values.body ?? wording.reminders} hint="Say who it’s from, what about, how you’ll reach them (text, email, phone call), and that they can reply STOP." />
          </>
        )}
      </ActionForm>
    </Panel>
  );
}

export function WebhookForm({ url }: { url: string | null }) {
  return (
    <Panel look="secondary" trigger={url ? "Change URL" : "Add a webhook URL"} title="Webhook URL" description="Events are signed and tried again for two days if your server is down.">
      <ActionForm action={webhookAction} submit="Save URL" pending="Saving…">
        {(values) => <TextField label="URL" name="url" type="url" placeholder="https://api.yourapp.com/webhooks/texts" defaultValue={values.url ?? url ?? undefined} hint="It has to be a public https address." />}
      </ActionForm>
    </Panel>
  );
}

export function StopButton({ customerId, phone }: { customerId: string; phone: string }) {
  const [isPending, start] = useTransition();
  return (
    <Button disabled={isPending} onClick={() => start(() => stopAction(customerId, phone))}>
      {isPending ? "Replying…" : "Reply STOP as this person"}
    </Button>
  );
}

export function VerifyButton({ customerId }: { customerId: string }) {
  const [check, setCheck] = useState<Awaited<ReturnType<typeof verifyAction>> | null>(null);
  const [isPending, start] = useTransition();
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <Button disabled={isPending} onClick={() => start(async () => setCheck(await verifyAction(customerId)))}>
        {isPending ? "Checking…" : "Check the log"}
      </Button>
      <p role="status" className="text-ui empty:hidden">
        {check ? (
          <Result
            tone={check.ok ? "good" : "bad"}
            label={check.ok ? `All ${count(check.events)} records match their hashes` : `Record ${check.brokenAt} was changed or a record before it is missing`}
          />
        ) : null}
      </p>
    </div>
  );
}
