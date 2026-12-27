import type { Metadata } from "next";
import { WordingForm } from "@/components/dashboard/forms";
import { Card, Page, PageHeader, Section } from "@/components/page";
import { count, day } from "@/lib/format";
import { KIND_LABEL } from "@/lib/words";
import { loadCustomer } from "@/server/page-data";
import { listWordings } from "@/server/queries";
import { KINDS } from "@/server/types";

export const metadata: Metadata = { title: "Wording" };

export default async function WordingPage({ params }: PageProps<"/dashboard/[customer]/wording">) {
  const { db, customer, zone } = await loadCustomer((await params).customer);
  const byKind = Map.groupBy(listWordings(db, customer.id), (wording) => wording.kind);

  return (
    <Page>
      <PageHeader
        title="Wording"
        description="The sentence people agree to. Publishing a new version never changes what earlier people saw."
        action={<WordingForm customerId={customer.id} wording={{ reminders: byKind.get("reminders")?.[0]?.body }} />}
      />
      {KINDS.map((kind) => (
        <Section key={kind} title={KIND_LABEL[kind]}>
          <Card>
            <ol className="divide-y divide-border">
              {(byKind.get(kind) ?? []).map((wording, index) => (
                <li key={wording.id} className="space-y-2 p-6">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 text-ui">
                    <h3 className="font-semibold">Version {wording.version}{index === 0 ? ", in use" : ""}</h3>
                    <p className="text-muted-foreground tabular-nums">Published {day(wording.created_at, zone)}</p>
                  </div>
                  <p className="measure">“{wording.body}”</p>
                  <p className="text-ui text-muted-foreground tabular-nums">People who agreed to this version: {count(wording.people)}</p>
                </li>
              ))}
            </ol>
          </Card>
        </Section>
      ))}
    </Page>
  );
}
