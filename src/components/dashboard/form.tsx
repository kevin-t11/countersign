"use client";

import { useActionState, useEffect, useRef, type ReactNode } from "react";
import type { FormState } from "@/app/dashboard/actions";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

type Action = (state: FormState, form: FormData) => Promise<FormState>;

/** A form that posts to a server action, says what happened, and keeps what was typed if it was refused. */
export function ActionForm({ action, submit, pending, children }: {
  action: Action; submit: string; pending: string; children: (values: Record<string, string>) => ReactNode;
}) {
  const [state, run, isPending] = useActionState(action, null);
  const message = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    if (state && !state.ok) message.current?.focus();
  }, [state]);

  return (
    <form action={run} className="space-y-6">
      <div key={state?.ok === false ? "retry" : "new"} className="space-y-5">{children(state?.values ?? {})}</div>
      <p
        ref={message} tabIndex={-1} role="status"
        className={cn("text-ui font-medium outline-none empty:hidden", state?.ok ? "text-success" : "text-destructive")}
      >
        {state?.message}
      </p>
      {state?.secret ? <p className="rounded-control bg-muted p-3 font-mono text-caption break-all">{state.secret}</p> : null}
      <Button type="submit" look="primary" disabled={isPending} className="w-full">{isPending ? pending : submit}</Button>
    </form>
  );
}
