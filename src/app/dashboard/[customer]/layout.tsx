import { Suspense } from "react";
import { DashboardNav } from "@/components/dashboard/nav";
import { Wordmark } from "@/components/site/shell";
import { getConfig } from "@/server/config";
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
        <Suspense fallback={null}><Mode params={params} /></Suspense>
      </div>
      <main id="main" className="min-w-0 pt-4 pb-24 lg:pt-7">
        {children}
      </main>
    </div>
  );
}

/** Says whether anything sent from here costs money and reaches a real person. */
async function Mode({ params }: Pick<LayoutProps<"/dashboard/[customer]">, "params">) {
  await loadCustomer((await params).customer);
  const live = getConfig();
  return (
    <p className={live ? "text-caption font-medium text-warning lg:mt-auto" : "text-caption text-muted-foreground max-lg:hidden lg:mt-auto"}>
      {!live ? "Demo data. Nothing here reaches a real person."
        : live.safeList ? `Live. Texts, emails and calls are real, and only reach your safe list (${live.safeList.size}).`
        : "Live. Texts, emails and calls are real."}
    </p>
  );
}

async function Navigation({ params }: Pick<LayoutProps<"/dashboard/[customer]">, "params">) {
  const { db, customer } = await loadCustomer((await params).customer);
  return <DashboardNav customers={listCustomers(db).map(({ id, name }) => ({ id, name }))} customerId={customer.id} />;
}
