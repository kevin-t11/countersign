import type { Carrier, Filing, OnReport, Outgoing } from "./types.ts";

const STEP = 4_000;

/** Ids carry the time they were made, so the simulator can answer "how long ago was this filed?" without storing anything. */
const stamp = (kind: string) => `sim-${kind}-${Date.now()}`;
const age = (id: string) => Date.now() - Number(id.split("-").at(-1));
const filing = (id: string): Filing => (age(id) > STEP ? { state: "approved" } : { state: "waiting" });

/**
 * Sends nothing and buys nothing. Phones ending in 98 can't be reached, and a
 * business whose tax ID starts with 00 is refused, so those paths can be seen too.
 */
export function simulator(onReport: OnReport, delayMs = 600): Carrier {
  const seen = new Set<string>();
  const refusedBrands = new Set<string>();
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
    onboarding: {
      async findNumbers(areaCode) {
        return [1, 2, 3, 4].map((n) => ({ phone: `+1${areaCode}55501${40 + n * 7}`, place: "Example number", upfront: 0, monthly: 1.1 }));
      },
      async buyNumber() {},
      async getNumber(phone) {
        return { id: `sim-${phone}`, state: "active" };
      },
      async setTestMode() {},
      async fileBrand(business) {
        const id = stamp("brand");
        if (business.ein.startsWith("00")) refusedBrands.add(id);
        return id;
      },
      async getBrand(id) {
        const answer = filing(id);
        if (answer.state === "waiting" || !refusedBrands.has(id)) return answer;
        return { state: "refused", reason: "The legal name and tax ID don't match IRS records. Check both against your IRS letter." };
      },
      async fileCampaign() {
        return stamp("campaign");
      },
      async getCampaign(id) {
        return filing(id);
      },
      async linkNumber() {},
      async getLink() {
        return { state: "approved" };
      },
    },
  };
}
