import type { Metadata } from "next";
import { io } from "next/cache";
import { UnsubscribeButton } from "@/components/unsubscribe-button";
import { Card, Page, PageHeader } from "@/components/page";
import { one } from "@/server/db";
import { getDb } from "@/server/runtime";
import { unsubscribeAction } from "./actions";

export const metadata: Metadata = { title: "Unsubscribe", robots: { index: false }, referrer: "no-referrer" };

type Found = { customer: string; email: string; wants: number };

/** Forwarded emails carry this link along, so the address isn't shown in full. */
const mask = (email: string) => `${email[0]}•••${email.slice(email.indexOf("@"))}`;

export default async function UnsubscribePage({ params }: PageProps<"/u/[id]">) {
  const { id } = await params;
  await io();
  const found = one<Found>(
    getDb(), `select c.name as customer, m.recipient as email,
      exists (select 1 from consent_now n where n.customer_id = m.customer_id and n.phone = m.recipient and n.granted = 1) as wants
      from messages m join customers c on c.id = m.customer_id where m.id = ? and m.channel = 'email'`, id,
  );
  return (
    <main id="main" className="mx-auto min-h-dvh max-w-xl px-5 py-16 sm:px-8 sm:py-24">
      <Page>
        {!found ? (
          <PageHeader title="This link doesn’t work" description="It may have been cut off. Open it again from the email, or reply to the email and ask them to stop." />
        ) : found.wants ? (
          <>
            <PageHeader title={`Stop emails from ${found.customer}?`} description={`${mask(found.email)} won’t get any more. This doesn’t change texts.`} />
            <UnsubscribeButton unsubscribe={unsubscribeAction.bind(null, id)} />
          </>
        ) : (
          <>
            <PageHeader title="You’re unsubscribed" description={`${found.customer} can’t email ${mask(found.email)} anymore.`} />
            <Card className="p-6 text-ui text-muted-foreground">Changed your mind? Sign up again on their website.</Card>
          </>
        )}
      </Page>
    </main>
  );
}
