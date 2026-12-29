import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { LiveRefresh } from "@/components/dashboard/live-refresh";
import { Facts, Page, PageHeader, Section } from "@/components/page";
import { Slip } from "@/components/slip";
import { linkButton } from "@/components/ui/button";
import { ArrowLeftIcon, DownloadIcon } from "@/components/ui/icons";
import { formatPhone, fullTime, perText, zoneOf } from "@/lib/format";
import { KIND_LABEL, resultOf, SOURCE_LABEL } from "@/lib/words";
import { decide } from "@/server/consent";
import { getProof, type Proof } from "@/server/messages";
import { loadCustomer } from "@/server/page-data";
import { ApiError } from "@/server/types";

export const metadata: Metadata = { title: "Text" };

const EMPTY: Record<string, { title: string; detail: string }> = {
  consent_missing: { title: "No permission on record", detail: "Nobody recorded when, where or how this person agreed." },
  consent_wrong_kind: { title: "Permission for something else", detail: "This person agreed to a different kind of text." },
  opted_out: { title: "Permission withdrawn", detail: "This person opted out before the text was asked for." },
};

export default async function TextPage({ params }: PageProps<"/dashboard/[customer]/texts/[id]">) {
  const { customer: customerId, id } = await params;
  const { db, customer } = await loadCustomer(customerId);
  let proof: Proof;
  try {
    proof = getProof(db, customer.id, id);
  } catch (error) {
    if (error instanceof ApiError) notFound();
    throw error;
  }
  const { message, consent, intact } = proof;
  const zone = zoneOf(message.to_number);
  const result = resultOf(message);
  const phone = formatPhone(message.to_number);
  const now = decide(db, customer.id, message.to_number, message.kind);
  const isMoving = !message.held && message.reason !== "unconfirmed" && ["queued", "sending", "sent"].includes(message.status);

  return (
    <Page>
      <LiveRefresh waitingFor={isMoving ? message.status : ""} />
      <div className="space-y-3">
        <Link href={`/dashboard/${customer.id}/texts`} className="inline-flex min-h-8 items-center gap-1.5 rounded-md text-ui font-medium text-muted-foreground hover:text-foreground">
          <ArrowLeftIcon /> Texts
        </Link>
        <PageHeader
          title={`Text to ${phone}`}
          description={`Asked for ${fullTime(message.created_at, zone)}. ${consent ? "If anyone asks whether this person agreed, this page is the answer." : "It didn’t go out, and this page says why."}`}
          action={consent ? (
            <a href={`/dashboard/${customer.id}/texts/${message.id}/proof`} download className={linkButton("primary", "ps-3.5")}>
              <DownloadIcon /> Download proof
            </a>
          ) : null}
        />
      </div>

      <Slip
        heading="Text" from={`${customer.name}, ${formatPhone(message.from_number)}`} body={message.sent_body} result={result}
        detail={message.status === "refused" ? "No carrier saw it, and it cost nothing."
          : message.finished_at ? `${fullTime(message.finished_at, zone)}, ${perText(message.price_micros / 1_000_000)}`
          : message.held ? `Goes out ${fullTime(message.send_after, zone)}` : "The carrier has it."}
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
      <p className="text-ui"><Link className="link" href={`/dashboard/${customer.id}/consent/${message.to_number.slice(1)}`}>See everything on record for {phone}</Link></p>
    </Page>
  );
}
