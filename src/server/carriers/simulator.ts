import type { Carrier, OnReport, Outgoing } from "./types.ts";

/** Sends nothing. Numbers ending in 98 fail, so the failure path can be seen too. */
export function simulator(onReport: OnReport, delayMs = 600): Carrier {
  const seen = new Set<string>();
  return {
    name: "simulator",
    async send(texts: Outgoing[]) {
      for (const text of texts) {
        if (seen.has(text.id)) continue;
        seen.add(text.id);
        const fails = text.to.endsWith("98");
        setTimeout(() => {
          seen.delete(text.id);
          onReport(text.id, fails ? "failed" : "delivered", fails ? "recipient_unreachable" : null);
        }, delayMs).unref();
      }
      return texts.map(({ id }) => ({ id, outcome: "accepted" as const }));
    },
  };
}
