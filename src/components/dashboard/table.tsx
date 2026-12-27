import type { ReactNode } from "react";
import { Card } from "@/components/page";

/** One table look for the whole dashboard. Below 768px each row becomes a stacked block. */
export function Table({ label, columns, children }: { label: string; columns: readonly string[]; children: ReactNode }) {
  return (
    <Card className="overflow-hidden">
      <table className="w-full text-ui max-md:block">
        <caption className="sr-only">{label}</caption>
        <thead className="max-md:sr-only">
          <tr className="[&>th:first-child]:ps-6 [&>th:last-child]:pe-6">
            {columns.map((column) => (
              <th key={column} scope="col" className="px-3 py-3 text-start text-caption font-medium whitespace-nowrap text-muted-foreground">{column}</th>
            ))}
          </tr>
        </thead>
        <tbody className="max-md:block">{children}</tbody>
      </table>
    </Card>
  );
}

export function Row({ children }: { children: ReactNode }) {
  return (
    <tr className="relative border-t border-border transition-colors duration-150 has-[a]:hover:bg-muted/60 max-md:block max-md:space-y-1 max-md:px-6 max-md:py-4 max-md:first:border-t-0 max-md:[&>td]:block md:[&>td]:px-3 md:[&>td]:py-3.5 md:[&>td]:align-top md:[&>td:first-child]:ps-6 md:[&>td:first-child]:whitespace-nowrap md:[&>td:last-child]:pe-6 md:[&>td:last-child]:whitespace-nowrap">
      {children}
    </tr>
  );
}
