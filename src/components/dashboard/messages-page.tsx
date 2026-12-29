import Link from "next/link";
import type { ReactNode } from "react";
import { Empty, Page, PageHeader } from "@/components/page";
import { ButtonLink } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { count } from "@/lib/format";
import { CHANNEL } from "@/lib/words";
import { loadCustomer } from "@/server/page-data";
import { countMessages, listMessages, OUTCOMES } from "@/server/queries";
import type { Channel } from "@/server/types";
import { LiveRefresh } from "./live-refresh";
import { MessagesTable } from "./messages-table";

const FILTERS = [
  { value: "all", label: "All" },
  { value: "sent", label: "Sent" },
  { value: "held", label: "Waiting" },
  { value: "refused", label: "Not sent" },
] as const;

type Props = {
  channel: Channel;
  params: Promise<{ customer: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
  action: (customerId: string) => ReactNode;
  /** Shown when there is nothing in the list. */
  empty: string;
};

/** Texts and emails are the same page: a count, a filter and one table. */
export async function MessagesPage({ channel, params, searchParams, action, empty }: Props) {
  const [{ customer: id }, { show, before }] = await Promise.all([params, searchParams]);
  const { db, customer, zone } = await loadCustomer(id);
  const { title, many } = CHANNEL[channel];
  const outcome = OUTCOMES.find((item) => item === show) ?? null;
  const counts = countMessages(db, customer.id, channel);
  const page = Number(before);
  const { messages, next } = listMessages(db, customer.id, channel, outcome, Number.isSafeInteger(page) && page > 0 ? page : null);
  const filter = outcome ? `show=${outcome}&` : "";
  const moving = messages.filter((item) => item.status === "sending" || (item.status === "sent" && !item.reason) || (item.status === "queued" && !item.held));

  return (
    <Page>
      <LiveRefresh waitingFor={moving.map((item) => `${item.id}:${item.status}`).join()} />
      <PageHeader
        title={title}
        description={counts.sent === 0 ? "Nothing has gone out yet." : `${count(counts.sent)} went out, and ${counts.proven === counts.sent ? "every one has" : `${count(counts.proven)} have`} a consent record behind it. Stopped before sending: ${count(counts.refused)}.`}
        action={action(customer.id)}
      />
      <div className="space-y-4">
        <nav aria-label={`Filter ${many}`} className="flex flex-wrap gap-1">
          {FILTERS.filter(({ value }) => value !== "held" || channel === "text").map(({ value, label }) => {
            const active = value === (outcome ?? "all");
            return (
              <Link
                key={value} href={value === "all" ? "?" : `?show=${value}`} scroll={false} aria-current={active ? "true" : undefined}
                className={cn(
                  "inline-flex min-h-10 items-center gap-1.5 rounded-control px-3 text-ui max-sm:px-2 font-medium transition-colors duration-150",
                  active ? "bg-primary-soft text-primary" : "text-muted-foreground hover:bg-muted hover:text-foreground",
                )}
              >
                {label}
                <span className="font-normal tabular-nums">{count(counts[value])}</span>
              </Link>
            );
          })}
        </nav>
        {messages.length > 0 ? (
          <>
            <MessagesTable customerId={customer.id} channel={channel} messages={messages} zone={zone} />
            {before || next ? (
              <nav aria-label="Pages" className="flex justify-between gap-3">
                {before ? <ButtonLink href={outcome ? `?show=${outcome}` : "?"}>Newest</ButtonLink> : <span />}
                {next ? <ButtonLink href={`?${filter}before=${next}`}>Older</ButtonLink> : null}
              </nav>
            ) : null}
          </>
        ) : (
          <Empty title={outcome === "held" ? "Nothing is waiting" : `No ${many} here`}>
            {empty} {outcome ? <Link href="?" scroll={false} className="link">Show all {many}</Link> : null}
          </Empty>
        )}
      </div>
    </Page>
  );
}
