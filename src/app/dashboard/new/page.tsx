import type { Metadata } from "next";
import { CustomerForm } from "@/components/dashboard/setup-forms";
import { Card, Page, PageHeader } from "@/components/page";
import { SiteShell } from "@/components/site/shell";

export const metadata: Metadata = { title: "Add a customer" };

export default function NewCustomerPage() {
  return (
    <SiteShell>
      <Page>
        <PageHeader title="Add a customer" description="Each business gets its own phone number, registration and consent records. Nothing is shared between them." />
        <Card className="max-w-md p-6 sm:p-8"><CustomerForm /></Card>
      </Page>
    </SiteShell>
  );
}
