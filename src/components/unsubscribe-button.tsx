"use client";

import { useTransition } from "react";
import { Button } from "./ui/button";

export function UnsubscribeButton({ unsubscribe }: { unsubscribe: () => Promise<void> }) {
  const [isPending, start] = useTransition();
  return <Button look="primary" disabled={isPending} onClick={() => start(unsubscribe)}>{isPending ? "Stopping…" : "Stop these emails"}</Button>;
}
