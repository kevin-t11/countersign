import type { Metadata } from "next";
import Link from "next/link";
import { SendForm } from "@/components/dashboard/forms";
import { LiveRefresh } from "@/components/dashboard/live-refresh";
import { TextsTable } from "@/components/dashboard/texts-table";
import { Empty, Page, PageHeader } from "@/components/page";
import { ButtonLink } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { count } from "@/lib/format";
import { getConfig } from "@/server/config";
import { loadCustomer } from "@/server/page-data";
import { countMessages, listMessages, OUTCOMES } from "@/server/queries";

export const metadata: Metadata = { title: "Texts" };

const FILTERS = [
  { value: "all", label: "All" },
  { value: "sent", label: "Sent" },
  { value: "held", label: "Waiting" },
  { value: "refused", label: "Not sent" },
] as const;

export default async function TextsPage({ params, searchParams }: PageProps<"/dashboard/[customer]/texts">) {
  const [{ customer: id }, { show, before }] = await Promise.all([params, searchParams]);
  const { db, customer, zone } = await loadCustomer(id);
  const outcome = OUTCOMES.find((item) => item === show) ?? null;
  const counts = countMessages(db, customer.id);
  const page = Number(before);
  const { texts, next } = listMessages(db, customer.id, outcome, Number.isSafeInteger(page) && page > 0 ? page : null);
  const filter = outcome ? `show=${outcome}&` : "";
  const moving = texts.filter((text) => text.status === "sending" || (text.status === "sent" && !text.reason) || (text.status === "queued" && !text.held));

  return (
    <Page>
      <LiveRefresh waitingFor={moving.map((text) => `${text.id}:${text.status}`).join()} />
      <PageHeader
        title="Texts"
        description={counts.sent === 0 ? "Nothing has gone out yet." : `${count(counts.sent)} went out, and ${counts.proven === counts.sent ? "every one has" : `${count(counts.proven)} have`} a consent record behind it. Stopped before sending: ${count(counts.refused)}.`}
        action={<SendForm customerId={customer.id} isLive={getConfig() !== null} />}
      />
      <div className="space-y-4">
        <nav aria-label="Filter texts" className="flex flex-wrap gap-1">
          {FILTERS.map(({ value, label }) => {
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
        {texts.length > 0 ? (
          <>
            <TextsTable customerId={customer.id} texts={texts} zone={zone} />
            {before || next ? (
              <nav aria-label="Pages" className="flex justify-between gap-3">
                {before ? <ButtonLink href={outcome ? `?show=${outcome}` : "?"}>Newest</ButtonLink> : <span />}
                {next ? <ButtonLink href={`?${filter}before=${next}`}>Older</ButtonLink> : null}
              </nav>
            ) : null}
          </>
        ) : (
          <Empty title={outcome === "held" ? "Nothing is waiting" : "No texts here"}>
            Texts sent outside someone’s local texting hours wait here until morning. <Link href="?" scroll={false} className="link">Show all texts</Link>
          </Empty>
        )}
      </div>
    </Page>
  );
}
