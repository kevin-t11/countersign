"use client";

import Link from "next/link";
import { useRouter, useSelectedLayoutSegment } from "next/navigation";
import { useEffect, useId, useRef } from "react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/motion/select";
import { cn } from "@/lib/utils";

const PAGES = [
  { segment: "texts", label: "Texts" },
  { segment: "emails", label: "Emails" },
  { segment: "calls", label: "Calls" },
  { segment: "consent", label: "Consent" },
  { segment: "wording", label: "Wording" },
  { segment: "setup", label: "Setup" },
  { segment: "developers", label: "Developers" },
] as const;

export function DashboardNav({ customers, customerId }: { customers: { id: string; name: string }[]; customerId: string }) {
  const router = useRouter();
  const current = useSelectedLayoutSegment() ?? "texts";
  const labelId = useId();
  const row = useRef<HTMLElement>(null);

  // On a phone the pages sit in one row that scrolls sideways, so bring the current one into view.
  useEffect(() => {
    const link = row.current?.querySelector<HTMLElement>("[aria-current]");
    if (link) row.current!.scrollLeft = link.offsetLeft - row.current!.offsetLeft - 48;
  }, [current]);

  return (
    <div className="flex flex-col gap-x-6 gap-y-4 lg:gap-y-6">
      <div className="space-y-1.5">
        <p id={labelId} className="text-caption font-medium text-muted-foreground">Customer</p>
        <Select value={customerId} onValueChange={(id) => router.push(`/dashboard/${id}/${current}`)}>
          <SelectTrigger aria-labelledby={labelId} className="border-input bg-card px-3 text-ui font-semibold focus-visible:ring-ring">
            <SelectValue />
          </SelectTrigger>
          <SelectContent className="bg-card">
            {customers.map((customer) => <SelectItem key={customer.id} value={customer.id}>{customer.name}</SelectItem>)}
          </SelectContent>
        </Select>
        <Link href="/dashboard/new" className="link inline-flex min-h-8 items-center text-caption">Add a customer</Link>
      </div>
      <nav ref={row} aria-label="Dashboard" className="-mx-1 flex gap-1 overflow-x-auto px-1 py-1 lg:flex-col">
        {PAGES.map((page) => (
          <Link
            key={page.segment} href={`/dashboard/${customerId}/${page.segment}`} aria-current={page.segment === current ? "page" : undefined}
            className={cn(
              "flex min-h-10 shrink-0 items-center rounded-control px-3 text-ui font-medium transition-colors duration-150",
              page.segment === current ? "bg-primary-soft text-primary" : "text-muted-foreground hover:bg-muted hover:text-foreground",
            )}
          >
            {page.label}
          </Link>
        ))}
      </nav>
    </div>
  );
}
