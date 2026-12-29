import type { Carrier, Filing, Handoff, LegEvent } from "./types.ts";

const STEP = 4_000;

type Listeners = {
  onReport: (id: string, status: "delivered" | "failed", reason: string | null) => void;
  onLeg?: (event: LegEvent) => void;
};

/** Ids carry the time they were made, so the simulator can answer "how long ago was this filed?" without storing anything. */
const stamp = (kind: string) => `sim-${kind}-${Date.now()}`;
const age = (id: string) => Date.now() - Number(id.split("-").at(-1));
const filing = (id: string): Filing => (age(id) > STEP ? { state: "approved" } : { state: "waiting" });
const later = (work: () => void, ms: number) => void setTimeout(work, ms).unref();

/**
 * Sends nothing, rings nothing and buys nothing. Phones ending in 98 can't be
 * reached, addresses starting with "bounce" bounce, and a business whose tax ID
 * starts with 00 is refused, so those paths can be seen too.
 */
export function simulator({ onReport, onLeg = () => {} }: Listeners, delayMs = 600): Carrier {
  const seen = new Set<string>();
  const refusedBrands = new Set<string>();
  const hungUp = new Set<string>();

  async function send(messages: { id: string; to: string }[]): Promise<Handoff[]> {
    for (const { id, to } of messages) {
      if (seen.has(id)) continue;
      seen.add(id);
      const problem = to.endsWith("98") ? "recipient_unreachable" : to.startsWith("bounce") ? "bounced" : null;
      later(() => {
        seen.delete(id);
        onReport(id, problem ? "failed" : "delivered", problem);
      }, delayMs);
    }
    return messages.map(({ id }) => ({ id, outcome: "accepted" as const }));
  }

  /** Reports a step of a call, unless that half was hung up first. */
  const report = (event: LegEvent, ms: number) => later(() => {
    if (!hungUp.has(event.legId)) onLeg(event);
  }, ms);

  return {
    name: "simulator",
    send,
    onboarding: {
      async findNumbers(areaCode) {
        return [1, 2, 3, 4].map((n) => ({ phone: `+1${areaCode}55501${40 + n * 7}`, place: "Example number", upfront: 0, monthly: 1.1 }));
      },
      async buyNumber() {},
      async getNumber(phone) {
        return { id: `sim-${phone}`, state: "active" };
      },
      async setTestMode() {},
      async forwardCalls() {},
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
    email: {
      addDomain: async (domain) => stamp(`domain-${domain}`),
      async checkDomain(id) {
        const domain = id.split("-").slice(2, -1).join("-");
        const found = age(id) > STEP;
        const record = (purpose: string, host: string, value: string, required: boolean) => ({ purpose, type: "TXT", host, value, priority: null, required, found });
        return {
          status: found ? "verified" : "pending", reason: null,
          records: [
            record("ownership", domain, `domain-verification=${id.slice(-13)}`, true),
            record("dkim", `demo1._domainkey.${domain}`, "v=DKIM1; k=rsa; p=MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEA0demo", true),
            record("spf", domain, "v=spf1 include:spf.example.com ~all", false),
            record("dmarc", `_dmarc.${domain}`, "v=DMARC1; p=none", false),
          ],
        };
      },
      send,
    },
    calls: {
      async ringTeam({ id }) {
        const legId = `sim-team-${id}`;
        report({ callId: id, leg: "team", legId, type: "answered" }, 1_500);
        return legId;
      },
      async askToConnect(legId, callId) {
        report({ callId, leg: "team", legId, type: "confirmed" }, 1_500);
      },
      async ringPerson({ id, to }) {
        const legId = `sim-person-${id}`;
        if (to.endsWith("98")) report({ callId: id, leg: "person", legId, type: "ended", cause: "timeout" }, 3_000);
        else {
          report({ callId: id, leg: "person", legId, type: "answered" }, 2_000);
          report({ callId: id, leg: "person", legId, type: "ended", cause: "normal_clearing" }, 9_000);
        }
        return legId;
      },
      async hangUp(legId) {
        hungUp.add(legId);
      },
      isAlive: async (legId) => !hungUp.has(legId),
    },
  };
}
