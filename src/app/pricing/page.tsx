import type { Metadata } from "next";
import { Facts, Page, PageHeader, Section } from "@/components/page";
import { Calculator } from "@/components/site/calculator";
import { SiteShell } from "@/components/site/shell";

export const metadata: Metadata = { title: "Pricing" };

export default function PricingPage() {
  return (
    <SiteShell>
      <Page>
        <PageHeader
          title="Pricing"
          description="Carrier fees are included. Consent records, checks and proof cost nothing extra, because charging for them would teach people to skip them."
        />
        <Calculator />
        <Section title="Where these numbers come from" description="Countersign is a prototype, so its prices are a proposal. Nobody is billed.">
          <Facts items={[
            ["Ready", <>Standard prices on <a key="r" className="link" href="https://tryready.com/pricing">Ready’s pricing page</a>, read on December 26, 2026. High-volume customers pay less.</>],
            ["Wholesale cost", <>Pay-as-you-go prices on <a key="t" className="link" href="https://telnyx.com/pricing/messaging">Telnyx’s pricing page</a>, read the same day, with the $10 a month carrier fee for a standard campaign.</>],
            ["Left out", "Card fees, hosting, support, and one-time brand and campaign checks. Those come to roughly $20 for each new customer."],
          ]} />
        </Section>
      </Page>
    </SiteShell>
  );
}
