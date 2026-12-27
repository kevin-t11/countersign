import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/** Every page is a PageHeader followed by Sections, so titles, spacing and edges land in the same place. */
export function PageHeader({ title, description, action }: { title: ReactNode; description: ReactNode; action?: ReactNode }) {
  return (
    <header className="flex items-start justify-between gap-x-8 gap-y-4 max-sm:flex-col">
      <div className="min-w-0 flex-1 space-y-2">
        <h1 className="text-title break-words">{title}</h1>
        <p className="measure text-muted-foreground">{description}</p>
      </div>
      {action ? <div className="flex shrink-0 flex-wrap gap-3">{action}</div> : null}
    </header>
  );
}

export function Section({ title, description, children, className }: { title: string; description?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cn("space-y-4", className)}>
      <div className="space-y-1">
        <h2 className="text-heading">{title}</h2>
        {description ? <p className="measure text-ui text-muted-foreground">{description}</p> : null}
      </div>
      {children}
    </section>
  );
}

export const Page = ({ children }: { children: ReactNode }) => <div className="space-y-10">{children}</div>;

export function Card({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("rounded-panel border border-transparent bg-card shadow-raised", className)}>{children}</div>;
}

export function Empty({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Card className="px-6 py-10">
      <p className="font-semibold">{title}</p>
      <div className="mt-1 text-ui text-muted-foreground">{children}</div>
    </Card>
  );
}

/** Label and value pairs, one per row. */
export function Facts({ items }: { items: readonly (readonly [label: string, value: ReactNode])[] }) {
  return (
    <dl className="divide-y divide-border text-ui">
      {items.map(([label, value]) => (
        <div key={label} className="grid gap-x-6 gap-y-0.5 py-3 sm:grid-cols-[11rem_minmax(0,1fr)]">
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="min-w-0 break-words">{value}</dd>
        </div>
      ))}
    </dl>
  );
}
