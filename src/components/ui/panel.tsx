"use client";

import { useLayoutEffect, useState, type ReactNode } from "react";
import { Drawer } from "@/components/motion/drawer";
import { Button } from "./button";
import { CrossIcon } from "./icons";

/** A button that opens a form in beUI's drawer. */
export function Panel({ trigger, look = "primary", title, description, children }: {
  trigger: ReactNode; look?: "primary" | "secondary"; title: string; description: string; children: ReactNode;
}) {
  const [open, setOpen] = useState(false);

  // Next keeps recent pages mounted but hidden, so an open panel has to be closed on the way out.
  useLayoutEffect(() => () => setOpen(false), []);

  return (
    <>
      <Button look={look} aria-haspopup="dialog" onClick={() => setOpen(true)}>{trigger}</Button>
      <Drawer open={open} onOpenChange={setOpen} ariaLabel={title} className="w-full max-w-md" backdropClassName="bg-foreground/30 backdrop-blur-none">
        <div className="space-y-6 overflow-y-auto overscroll-contain p-6 sm:p-8">
          <div className="flex items-start justify-between gap-4">
            <div className="space-y-1">
              <h2 className="text-title">{title}</h2>
              <p className="text-ui text-muted-foreground">{description}</p>
            </div>
            <button
              type="button" aria-label="Close" onClick={() => setOpen(false)}
              className="-me-2 -mt-1 grid size-10 shrink-0 place-items-center rounded-control text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <CrossIcon className="size-5" />
            </button>
          </div>
          {children}
        </div>
      </Drawer>
    </>
  );
}
