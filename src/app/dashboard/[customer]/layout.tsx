import { Suspense } from "react";
import { DashboardNav } from "@/components/dashboard/nav";
import { Wordmark } from "@/components/site/shell";
import { loadCustomer } from "@/server/page-data";
import { listCustomers } from "@/server/queries";

export default function DashboardLayout({ children, params }: LayoutProps<"/dashboard/[customer]">) {
  return (
    <div className="mx-auto min-h-dvh max-w-6xl px-5 sm:px-8 lg:grid lg:grid-cols-[13rem_minmax(0,1fr)] lg:gap-x-12">
      <div className="space-y-4 py-5 lg:sticky lg:top-0 lg:flex lg:h-dvh lg:flex-col lg:space-y-6">
        <Wordmark />
        <Suspense fallback={<div className="h-28 lg:h-64" />}>
          <Navigation params={params} />
        </Suspense>
        <p className="text-caption text-muted-foreground max-lg:hidden lg:mt-auto">Demo data. No real texts are sent.</p>
      </div>
      <main id="main" className="min-w-0 pt-4 pb-24 lg:pt-7">
        {children}
      </main>
    </div>
  );
}

async function Navigation({ params }: Pick<LayoutProps<"/dashboard/[customer]">, "params">) {
  const { db, customer } = await loadCustomer((await params).customer);
  return <DashboardNav customers={listCustomers(db).map(({ id, name }) => ({ id, name }))} customerId={customer.id} />;
}
