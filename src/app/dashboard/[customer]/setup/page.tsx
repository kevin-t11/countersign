import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { LiveRefresh } from "@/components/dashboard/live-refresh";
import { NumberSearch, OwnNumberForm, RegisterForm, TestModeButton } from "@/components/dashboard/setup-forms";
import { Card, Facts, Page, PageHeader } from "@/components/page";
import { Result } from "@/components/result";
import { ButtonLink } from "@/components/ui/button";
import { day, formatPhone } from "@/lib/format";
import type { Tone } from "@/lib/words";
import { getConfig } from "@/server/config";
import { getRegistration, listNumbers, type PhoneNumber, type Registration } from "@/server/onboarding";
import { loadCustomer } from "@/server/page-data";
import { listWordings } from "@/server/queries";
import { getCarrier } from "@/server/runtime";

export const metadata: Metadata = { title: "Setup" };

type State = { tone: Tone; label: string };

const STAGE: Record<Registration["stage"], State> = {
  brand: { tone: "wait", label: "Checking the business" },
  campaign: { tone: "wait", label: "Carriers are reviewing" },
  approved: { tone: "good", label: "Approved" },
  rejected: { tone: "bad", label: "Refused" },
};

function numberState(number: PhoneNumber): State {
  if (number.status === "pending") return { tone: "wait", label: "Being set up" };
  if (number.status === "failed" || number.link === "failed") return { tone: "bad", label: "Needs attention" };
  if (number.link === "linked") return { tone: "good", label: "Ready to text" };
  if (number.test_mode) return { tone: "wait", label: "Test mode" };
  return { tone: "wait", label: number.link === "pending" ? "Linking to the registration" : "Waiting for registration" };
}

function Step({ title, state, children }: { title: string; state: State | null; children: ReactNode }) {
  return (
    <li>
      <Card className="space-y-4 p-6 sm:p-8">
        <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
          <h2 className="text-heading">{title}</h2>
          {state ? <p className="text-ui"><Result {...state} /></p> : null}
        </div>
        {children}
      </Card>
    </li>
  );
}

/** The details typed last time, so fixing a refusal doesn't mean typing everything again. */
function savedDetails(registration: Registration | null): Record<string, string> {
  if (!registration) return {};
  const { business = {}, samples = [] } = JSON.parse(registration.details) as { business?: Record<string, unknown>; samples?: string[] };
  const strings = Object.fromEntries(Object.entries(business).map(([key, value]) => [key, String(value)]));
  return samples.length === 2 ? { ...strings, sample1: samples[0], sample2: samples[1] } : strings;
}

export default async function SetupPage({ params }: PageProps<"/dashboard/[customer]/setup">) {
  const { db, customer, zone } = await loadCustomer((await params).customer);
  const isLive = getConfig() !== null;
  const canOnboard = getCarrier().onboarding !== undefined;
  const numbers = listNumbers(db, customer.id);
  const registration = getRegistration(db, customer.id);
  const hasWording = listWordings(db, customer.id).length > 0;
  const isReady = numbers.some((number) => number.link === "linked");
  const waiting = [registration?.stage, ...numbers.map((number) => `${number.status}${number.link}`)].join();
  const isWaiting = registration?.stage === "brand" || registration?.stage === "campaign" || numbers.some((number) => number.status === "pending" || number.link === "pending");

  return (
    <Page>
      <LiveRefresh waitingFor={isWaiting ? waiting : ""} />
      <PageHeader
        title="Setup"
        description={isReady ? `${customer.name} is ready to text.` : `What ${customer.name} needs before its first text.`}
        action={isReady ? <ButtonLink href={`/dashboard/${customer.id}/texts`} look="primary">Go to texts</ButtonLink> : null}
      />
      <ol className="space-y-4">
        <Step title="Phone number" state={numbers[0] ? numberState(numbers[0]) : null}>
          {numbers.length > 0 ? (
            <ul className="divide-y divide-border">
              {numbers.map((number) => (
                <li key={number.phone} className="space-y-3 py-3 first:pt-0 last:pb-0">
                  <p className="font-semibold tabular-nums">{formatPhone(number.phone)}</p>
                  {number.reason ? <p className="text-ui text-destructive">{number.reason}</p> : null}
                  {isLive && canOnboard && number.status === "active" && number.link !== "linked" ? (
                    <div className="space-y-3">
                      <p className="measure text-ui text-muted-foreground">
                        {number.test_mode
                          ? "Texts reach only the phone you verified with your carrier, and the carrier replaces your words with its own test message."
                          : "Want a text on your own phone today? Test mode sends to the phone you verified with your carrier. The carrier uses its own wording."}
                      </p>
                      <TestModeButton customerId={customer.id} phone={number.phone} isOn={number.test_mode === 1} />
                    </div>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : (
            <>
              <p className="measure text-ui text-muted-foreground">
                {canOnboard ? "Pick one with a local area code. People answer numbers they recognize." : "Buy a number in your carrier’s own app, then add it here."}
              </p>
              {canOnboard ? <NumberSearch customerId={customer.id} /> : null}
              {isLive ? <OwnNumberForm customerId={customer.id} /> : null}
            </>
          )}
        </Step>

        {canOnboard ? (
          <Step title="Carrier registration" state={registration ? STAGE[registration.stage] : null}>
            {registration?.stage === "rejected" ? <p className="measure text-ui text-destructive">{registration.reason}</p> : null}
            {registration && registration.stage !== "rejected" ? (
              <Facts items={[
                ["Filed", day(registration.submitted_at, zone)],
                ["Next", registration.stage === "approved" ? "Nothing. The carriers know this business."
                  : isLive ? "This usually takes 1 to 7 business days. You can close this page." : "The demo answers in a few seconds."],
              ]} />
            ) : hasWording ? (
              <>
                <p className="measure text-ui text-muted-foreground">
                  The phone companies block business texts from anyone who isn’t registered. The sentence on your Wording page goes in with it, as proof of how people agree.
                </p>
                <RegisterForm customerId={customer.id} name={customer.name} isLive={isLive} isRetry={registration !== null} saved={savedDetails(registration)} />
              </>
            ) : (
              <p className="measure text-ui text-muted-foreground">
                Carriers want to see the sentence people agree to. <Link href={`/dashboard/${customer.id}/wording`} className="link">Publish it on the Wording page</Link> first.
              </p>
            )}
          </Step>
        ) : null}
      </ol>
    </Page>
  );
}
