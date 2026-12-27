"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

/** Reloads the page's data while a text is still on its way, for up to 15 seconds. */
export function LiveRefresh({ waitingFor }: { waitingFor: string }) {
  const router = useRouter();
  useEffect(() => {
    if (!waitingFor) return;
    let left = 15;
    const timer = setInterval(() => {
      router.refresh();
      if ((left -= 1) === 0) clearInterval(timer);
    }, 1_000);
    return () => clearInterval(timer);
  }, [router, waitingFor]);
  return null;
}
