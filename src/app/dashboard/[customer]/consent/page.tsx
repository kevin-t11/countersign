import type { Metadata } from "next";
import Link from "next/link";
import { ConsentForm, VerifyButton } from "@/components/dashboard/forms";
import { Row, Table } from "@/components/dashboard/table";
import { Empty, Page, PageHeader } from "@/components/page";
import { Result } from "@/components/result";
import { Button } from "@/components/ui/button";
import { SearchIcon } from "@/components/ui/icons";
import { contactPath, day, formatContact } from "@/lib/format";
import { SOURCE_LABEL } from "@/lib/words";
import { loadCustomer } from "@/server/page-data";
import { listPeople, listWordings } from "@/server/queries";

export const metadata: Metadata = { title: "Consent" };

const answer = (granted: number | null) =>
  granted === null ? <span className="text-muted-foreground">Never asked</span>
  : granted ? <Result tone="good" label="Agreed" /> : <Result tone="bad" label="Opted out" />;

export default async function ConsentPage({ params, searchParams }: PageProps<"/dashboard/[customer]/consent">) {
  const [{ customer: id }, { q }] = await Promise.all([params, searchParams]);
  const { db, customer, zone } = await loadCustomer(id);
  const search = typeof q === "string" ? q : "";
  const people = listPeople(db, customer.id, search);
  const wordings = listWordings(db, customer.id);
  const latest = {
    reminders: wordings.find((item) => item.kind === "reminders")?.body,
    marketing: wordings.find((item) => item.kind === "marketing")?.body,
  };

  return (
    <Page>
      <PageHeader
        title="Consent"
        description={`Who agreed to hear from ${customer.name}, and to what. Nobody else can be sent a text or an email.`}
        action={<ConsentForm customerId={customer.id} wording={latest} />}
      />
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <form role="search" className="flex min-w-0 gap-2">
            <input
              type="search" name="q" autoCapitalize="none" defaultValue={search} key={search} aria-label="Find a phone number or email" placeholder="Phone number or email"
              className="min-h-10 w-full min-w-0 rounded-control border border-input bg-card px-3 text-base placeholder:text-muted-foreground sm:w-56 sm:text-ui"
            />
            <Button type="submit" aria-label="Search" className="px-3"><SearchIcon className="size-5" /></Button>
          </form>
          <VerifyButton customerId={customer.id} />
        </div>
        {people.length > 0 ? (
          <Table label="People" columns={["Person", "Reminders", "Marketing", "How", "Since"]}>
            {people.map((person) => (
              <Row key={person.phone}>
                <td>
                  <Link href={`/dashboard/${customer.id}/consent/${contactPath(person.phone)}`} className="font-semibold break-all tabular-nums after:absolute after:inset-0">
                    {formatContact(person.phone)}
                  </Link>
                </td>
                <td><span className="text-muted-foreground md:hidden">Reminders: </span>{answer(person.reminders)}</td>
                <td><span className="text-muted-foreground md:hidden">Marketing: </span>{answer(person.marketing)}</td>
                <td className="text-muted-foreground">{SOURCE_LABEL[person.source]}</td>
                <td className="text-muted-foreground tabular-nums">{day(person.since, zone)}</td>
              </Row>
            ))}
          </Table>
        ) : (
          <Empty title={`No one matches “${search}”`}>
            Someone with no record can’t be sent anything. <Link href="?" className="link">Show everyone</Link>
          </Empty>
        )}
      </div>
    </Page>
  );
}
