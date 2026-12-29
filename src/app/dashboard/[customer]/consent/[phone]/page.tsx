import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { StopButton } from "@/components/dashboard/forms";
import { TextsTable } from "@/components/dashboard/texts-table";
import { Card, Empty, Page, PageHeader, Section } from "@/components/page";
import { Result } from "@/components/result";
import { ArrowLeftIcon } from "@/components/ui/icons";
import { formatPhone, fullTime, zoneOf } from "@/lib/format";
import { KIND_LABEL, SOURCE_LABEL } from "@/lib/words";
import { getConfig } from "@/server/config";
import { decide } from "@/server/consent";
import { loadCustomer } from "@/server/page-data";
import { getHistory, listTextsTo, type HistoryRow } from "@/server/queries";
import { toE164 } from "@/server/text";
import { KINDS } from "@/server/types";

export const metadata: Metadata = { title: "Person" };

function Event({ event, zone }: { event: HistoryRow; zone: string }) {
  const agreed = event.action === "granted";
  return (
    <li className="space-y-3 p-6">
      <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 text-ui">
        <Result tone={agreed ? "good" : "bad"} label={agreed ? `Agreed to ${KIND_LABEL[event.kind].toLowerCase()}` : "Opted out of all texts"} />
        <time dateTime={new Date(event.happened_at).toISOString()} className="text-muted-foreground tabular-nums">{fullTime(event.happened_at, zone)}</time>
      </div>
      {event.wording ? <blockquote className="measure">“{event.wording}”</blockquote> : null}
      <p className="text-ui text-muted-foreground break-words">
        {[
          event.action === "revoked" && event.source === "reply" ? `Replied “${event.note}”` : SOURCE_LABEL[event.source],
          event.version ? `wording version ${event.version}` : null, event.page_url, event.ip,
          agreed ? event.note : null,
        ].filter(Boolean).join(" · ")}
      </p>
    </li>
  );
}

export default async function PersonPage({ params }: PageProps<"/dashboard/[customer]/consent/[phone]">) {
  const { customer: id, phone: segment } = await params;
  const { db, customer } = await loadCustomer(id);
  const phone = toE164(segment);
  if (!phone) notFound();
  const zone = zoneOf(phone);
  const history = getHistory(db, customer.id, phone);
  const texts = listTextsTo(db, customer.id, phone);
  const allowed = KINDS.filter((kind) => decide(db, customer.id, phone, kind).ok);

  return (
    <Page>
      <div className="space-y-3">
        <Link href={`/dashboard/${customer.id}/consent`} className="inline-flex min-h-8 items-center gap-1.5 rounded-md text-ui font-medium text-muted-foreground hover:text-foreground">
          <ArrowLeftIcon /> Consent
        </Link>
        <PageHeader
          title={formatPhone(phone)}
          description={allowed.length > 0
            ? `${customer.name} can send this person ${allowed.map((kind) => KIND_LABEL[kind].toLowerCase()).join(" and ")}.`
            : `${customer.name} can’t text this person.`}
          action={allowed.length > 0 && !getConfig() ? <StopButton customerId={customer.id} phone={phone} /> : null}
        />
      </div>
      <Section title="History" description="Newest first. New events are added on top, and nothing here is ever changed.">
        {history.length > 0 ? (
          <Card><ol className="divide-y divide-border">{history.map((event) => <Event key={event.id} event={event} zone={zone} />)}</ol></Card>
        ) : (
          <Empty title="Nothing on record">Nobody has recorded this person agreeing or opting out.</Empty>
        )}
      </Section>
      {texts.length > 0 ? (
        <Section title="Texts"><TextsTable customerId={customer.id} texts={texts} zone={zone} /></Section>
      ) : null}
    </Page>
  );
}
