import type { Metadata } from "next";
import Link from "next/link";
import { CallForm } from "@/components/dashboard/forms";
import { CallsTable } from "@/components/dashboard/calls-table";
import { LiveRefresh } from "@/components/dashboard/live-refresh";
import { Empty, Page, PageHeader } from "@/components/page";
import { ButtonLink } from "@/components/ui/button";
import { count } from "@/lib/format";
import { listCalls } from "@/server/calls";
import { getConfig } from "@/server/config";
import { loadCustomer } from "@/server/page-data";
import { getCarrier } from "@/server/runtime";

export const metadata: Metadata = { title: "Calls" };

export default async function CallsPage({ params }: PageProps<"/dashboard/[customer]/calls">) {
  const { db, customer, zone } = await loadCustomer((await params).customer);
  const calls = listCalls(db, customer.id);
  const open = calls.filter((call) => call.finished_at === null);
  const spoke = calls.filter((call) => call.status === "done").length;
  const isReady = customer.from_number !== null && customer.team_phone !== null && getCarrier().calls !== undefined;

  return (
    <Page>
      <LiveRefresh waitingFor={open.map((call) => `${call.id}:${call.status}`).join()} />
      <PageHeader
        title="Calls"
        description={calls.length === 0 ? "Call people from the business’s own number." : `${count(spoke)} of the last ${count(calls.length)} reached someone. Everyone who opted out was left alone.`}
        action={isReady ? <CallForm customerId={customer.id} teamPhone={customer.team_phone!} isLive={getConfig() !== null} />
          : <ButtonLink href={`/dashboard/${customer.id}/setup`} look="primary">Set up calls</ButtonLink>}
      />
      {calls.length > 0 ? <CallsTable customerId={customer.id} calls={calls} zone={zone} /> : (
        <Empty title="No calls yet">
          {isReady ? "Your team’s phone rings first. Press 1 and we ring the other person." : <>Add your team’s phone on the <Link href={`/dashboard/${customer.id}/setup`} className="link">Setup page</Link> first.</>}
        </Empty>
      )}
    </Page>
  );
}
