import Link from "next/link";
import type { ReactNode } from "react";
import { ButtonLink } from "@/components/ui/button";

export const DEMO_PATH = "/dashboard/bella-salon/texts";

const LINKS = [
  { href: "/pricing", label: "Pricing" },
  { href: "/ready", label: "For Ready" },
] as const;

export function Wordmark({ href = "/" }: { href?: string }) {
  return (
    <Link href={href} className="inline-flex min-h-10 items-center rounded-md text-[1.1875rem] font-bold tracking-[-0.02em]">
      Countersign
    </Link>
  );
}

export function SiteShell({ children }: { children: ReactNode }) {
  return (
    <div className="mx-auto flex min-h-dvh max-w-6xl flex-col px-5 sm:px-8">
      <header className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 py-5">
        <Wordmark />
        <nav aria-label="Main" className="flex items-center gap-5 sm:gap-7">
          {LINKS.map((link) => (
            <Link key={link.href} href={link.href} className="inline-flex min-h-10 items-center rounded-md text-ui font-medium text-muted-foreground transition-colors duration-150 hover:text-foreground">
              {link.label}
            </Link>
          ))}
          <ButtonLink href={DEMO_PATH} className="max-sm:hidden">Open the demo</ButtonLink>
        </nav>
      </header>
      <main id="main" className="flex-1 pt-10 pb-24 sm:pt-14">{children}</main>
      <footer className="flex flex-wrap justify-between gap-x-8 gap-y-2 border-t border-border py-6 text-caption text-muted-foreground">
        <p>A working prototype. It sends no real texts and isn’t legal advice.</p>
        <p>Not affiliated with Ready.</p>
      </footer>
    </div>
  );
}
