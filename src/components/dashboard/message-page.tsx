import Link from "next/link";
import { notFound } from "next/navigation";
import { Facts, Page, PageHeader, Section } from "@/components/page";
import { Slip } from "@/components/slip";
import { ButtonLink, linkButton } from "@/components/ui/button";
import { ArrowLeftIcon, DownloadIcon } from "@/components/ui/icons";
import { contactPath, formatContact, fullTime, perText, zoneOf } from "@/lib/format";
import { CHANNEL, KIND_LABEL, resultOf, SOURCE_LABEL } from "@/lib/words";
import { getConfig } from "@/server/config";
import { decide } from "@/server/consent";
import { getProof, type Proof } from "@/server/messages";
import { loadCustomer } from "@/server/page-data";
import { ApiError, type Channel } from "@/server/types";
import { LiveRefresh } from "./live-refresh";

const EMPTY: Record<string, { title: string; detail: string }> = {
  consent_missing: { title: "No permission on record", detail: "Nobody recorded when, where or how this person agreed." },
  consent_wrong_kind: { title: "Permission for something else", detail: "This person agreed to something else." },
  opted_out: { title: "Permission withdrawn", detail: "This person opted out before this was asked for." },
};

/** One text or email, and the permission behind it. */
export async function MessagePage({ channel, params }: { channel: Channel; params: Promise<{ customer: string; id: string }> }) {
  const { customer: customerId, id } = await params;
  const { db, customer, zone: customerZone } = await loadCustomer(customerId);
  let proof: Proof;
  try {
    proof = getProof(db, customer.id, id);
  } catch (error) {
    if (error instanceof ApiError) notFound();
    throw error;
  }
  const { message, consent, intact } = proof;
  if (message.channel !== channel) notFound();
  const { page, title, one } = CHANNEL[channel];
  const isEmail = channel === "email";
  const zone = isEmail ? customerZone : zoneOf(message.recipient);
  const result = resultOf(message);
  const contact = formatContact(message.recipient);
  const now = decide(db, customer.id, message.recipient, message.kind);
  const isMoving = !message.held && message.reason !== "unconfirmed" && ["queued", "sending", "sent"].includes(message.status);

  return (
    <Page>
      <LiveRefresh waitingFor={isMoving ? message.status : ""} />
      <div className="space-y-3">
        <Link href={`/dashboard/${customer.id}/${page}`} className="inline-flex min-h-8 items-center gap-1.5 rounded-md text-ui font-medium text-muted-foreground hover:text-foreground">
          <ArrowLeftIcon /> {title}
        </Link>
        <PageHeader
          title={`${isEmail ? "Email" : "Text"} to ${contact}`}
          description={`Asked for ${fullTime(message.created_at, zone)}. ${consent ? "If anyone asks whether this person agreed, this page is the answer." : "It didn’t go out, and this page says why."}`}
          action={consent ? (
            <a href={`/dashboard/${customer.id}/proof/${message.id}`} download className={linkButton("primary", "ps-3.5")}>
              <DownloadIcon /> Download proof
            </a>
          ) : null}
        />
      </div>

      <Slip
        heading={isEmail ? "Email" : "Text"} from={`${customer.name}, ${formatContact(message.sender)}`} subject={message.subject ?? undefined} body={message.sent_body} result={result}
        detail={message.status === "refused" ? "It never left, and it cost nothing."
          : message.finished_at ? `${fullTime(message.finished_at, zone)}, ${perText(message.price_micros / 1_000_000)}`
          : message.held ? `Goes out ${fullTime(message.send_after, zone)}` : "On its way."}
        permission={consent && { wording: consent.wording ?? "", agreed: fullTime(consent.happened_at, zone), how: SOURCE_LABEL[consent.source] }}
        empty={EMPTY[message.reason ?? ""]}
      />

      {consent ? (
        <Section title="Evidence" description="What was saved at the moment they agreed. None of it can be edited.">
          <Facts items={[
            ["Agreed to", `${KIND_LABEL[consent.kind]}, by ${SOURCE_LABEL[consent.source].toLowerCase()}`],
            ...(consent.page_url ? [["Page", consent.page_url] as const] : []),
            ...(consent.ip ? [["IP address", consent.ip] as const] : []),
            ...(consent.user_agent ? [["Device", consent.user_agent] as const] : []),
            ...(consent.note ? [["Note", consent.note] as const] : []),
            ["Permission today", now.ok ? "Still in place" : now.message],
            ["Record hash", <span key="hash" className="font-mono text-caption break-all">{consent.hash}</span>],
            ["Hash check", intact ? "Matches. The record is as it was written." : "Doesn’t match. The record was changed."],
          ]} />
        </Section>
      ) : null}
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3 text-ui">
        <Link className="link wrap-anywhere" href={`/dashboard/${customer.id}/consent/${contactPath(message.recipient)}`}>See everything on record for {contact}</Link>
        {isEmail && consent && !getConfig() ? <ButtonLink href={`/u/${message.id}`}>Open this {one}’s unsubscribe page</ButtonLink> : null}
      </div>
    </Page>
  );
}
