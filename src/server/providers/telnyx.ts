import { createPublicKey, verify } from "node:crypto";
import { ProviderError, type Business, type Carrier, type Final, type Filing, type Handoff, type NumberOffer, type Outgoing } from "./types.ts";

type Json = Record<string, unknown>;
type Answer = { status: number; body: Json };

const isObject = (value: unknown): value is Json => typeof value === "object" && value !== null && !Array.isArray(value);
const text = (value: unknown) => (typeof value === "string" ? value : "");
const list = (value: unknown) => (Array.isArray(value) ? value.filter(isObject) : []);
const slug = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 60);

/** Codes from developers.telnyx.com that a sender can do something about. */
const REASONS: Record<string, string> = {
  "40300": "number_not_registered", "40301": "registration_suspended", "40302": "registration_suspended", "40310": "sending_too_fast",
  "40311": "daily_limit_reached", "40320": "blocked_as_spam", "40321": "link_blocked",
};

function errorOf({ status, body }: Answer): { code: string; words: string } {
  const [first] = list(body.errors);
  const code = text(first?.code) || String(first?.code ?? "");
  return { code: REASONS[code] ?? (slug(text(first?.title)) || `http_${status}`), words: text(first?.detail) || text(first?.title) || text(body.description) || `Telnyx answered ${status}.` };
}

const words = (value: unknown): string =>
  typeof value === "string" ? value
  : Array.isArray(value) ? value.map((item) => (isObject(item) ? text(item.description) : text(item))).filter(Boolean).join(" ")
  : "";

const APPROVED = new Set(["MNO_PROVISIONED", "MNO_ACCEPTED"]);
const REFUSED = new Set(["TCR_FAILED", "TCR_SUSPENDED", "TCR_EXPIRED", "TELNYX_FAILED", "MNO_REJECTED", "MNO_PROVISIONING_FAILED"]);

export function telnyx(options: { apiKey: string; profileId: string; webhookUrl: string | null; baseUrl?: string | null }): Carrier {
  const base = options.baseUrl ?? "https://api.telnyx.com/v2";

  async function call(method: string, path: string, body?: Json, key?: string): Promise<Answer> {
    const response = await fetch(base + path, {
      method,
      headers: {
        authorization: `Bearer ${options.apiKey}`,
        ...(body ? { "content-type": "application/json" } : {}),
        ...(key ? { "idempotency-key": key } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(30_000),
    });
    const parsed: unknown = await response.json().catch(() => null);
    return { status: response.status, body: isObject(parsed) ? parsed : {} };
  }

  /** For everything except sending. Some registration calls wrap their answer in data and some don't. */
  async function ask(method: string, path: string, body?: Json): Promise<Json> {
    let answer: Answer;
    try {
      answer = await call(method, path, body);
    } catch {
      throw new ProviderError("Telnyx didn't answer. Check again in a minute before you retry.", true);
    }
    if (answer.status >= 400) throw new ProviderError(errorOf(answer).words, answer.status >= 500);
    return isObject(answer.body.data) ? answer.body.data : answer.body;
  }

  async function sendOne(message: Outgoing): Promise<Handoff> {
    let answer: Answer;
    try {
      answer = await call("POST", "/messages", {
        from: message.from, to: message.to, text: message.body, messaging_profile_id: options.profileId,
        ...(options.webhookUrl ? { webhook_url: options.webhookUrl, use_profile_webhooks: false } : {}),
      }, message.id);
    } catch {
      // It may have gone out. The same id is an idempotency key at Telnyx, so asking again can't send it twice.
      return { id: message.id, outcome: "retry", reason: "carrier_no_answer" };
    }
    if (answer.status < 300) {
      const data = isObject(answer.body.data) ? answer.body.data : {};
      return { id: message.id, outcome: "accepted", carrierId: text(data.id) || undefined };
    }
    const retry = answer.status === 409 || answer.status === 429 || answer.status >= 500;
    return { id: message.id, outcome: retry ? "retry" : "rejected", reason: errorOf(answer).code };
  }

  const getOwned = async (phone: string) => {
    const answer = await call("GET", `/phone_numbers?${new URLSearchParams({ "filter[phone_number]": phone })}`);
    if (answer.status >= 400) throw new ProviderError(errorOf(answer).words);
    return list(answer.body.data).find((item) => item.phone_number === phone);
  };

  return {
    name: "telnyx",
    send: (texts) => Promise.all(texts.map(sendOne)),
    async check(carrierId) {
      const data = await ask("GET", `/messages/${encodeURIComponent(carrierId)}`);
      return finalOf(data);
    },
    onboarding: {
      async findNumbers(areaCode): Promise<NumberOffer[]> {
        const answer = await call("GET", `/available_phone_numbers?${new URLSearchParams([
          ["filter[country_code]", "US"], ["filter[national_destination_code]", areaCode], ["filter[phone_number_type]", "local"],
          ["filter[features][]", "sms"], ["filter[limit]", "8"],
        ])}`);
        if (answer.status >= 400) throw new ProviderError(errorOf(answer).words);
        return list(answer.body.data).map((item) => {
          const regions = list(item.region_information);
          const named = (type: string) => text(regions.find((region) => region.region_type === type)?.region_name);
          const cost = isObject(item.cost_information) ? item.cost_information : {};
          return {
            phone: text(item.phone_number), place: [named("rate_center") || named("location"), named("state")].filter(Boolean).join(", "),
            upfront: Number(cost.upfront_cost ?? 0), monthly: Number(cost.monthly_cost ?? 0),
          };
        });
      },
      async buyNumber(phone, reference) {
        await ask("POST", "/number_orders", {
          phone_numbers: [{ phone_number: phone }], messaging_profile_id: options.profileId, customer_reference: reference,
        });
      },
      async getNumber(phone) {
        const owned = await getOwned(phone);
        if (!owned) return null;
        const state = text(owned.status);
        return { id: text(owned.id), state: state === "active" ? "active" : /failed|deleted|ported-out/.test(state) ? "failed" : "waiting" };
      },
      async setTestMode(numberId, on) {
        await ask("PATCH", `/phone_numbers/${encodeURIComponent(numberId)}/messaging`, { test_mode: on, messaging_profile_id: options.profileId });
      },
      async fileBrand(business: Business) {
        const brand = await ask("POST", "/10dlc/brand", {
          entityType: business.isNonprofit ? "NON_PROFIT" : "PRIVATE_PROFIT",
          displayName: business.brandName, companyName: business.legalName, ein: business.ein, vertical: business.vertical,
          street: business.street, city: business.city, state: business.state, postalCode: business.zip, country: "US",
          phone: business.phone, email: business.email, website: business.website,
          ...(options.webhookUrl ? { webhookURL: options.webhookUrl } : {}),
        });
        return text(brand.brandId);
      },
      async getBrand(brandId): Promise<Filing> {
        const brand = await ask("GET", `/10dlc/brand/${encodeURIComponent(brandId)}`);
        const identity = text(brand.identityStatus);
        if (brand.status === "REGISTRATION_FAILED") return { state: "refused", reason: words(brand.failureReasons) || "The registry refused this business." };
        if (brand.status !== "OK" || !identity) return { state: "waiting" };
        if (identity === "VERIFIED" || identity === "VETTED_VERIFIED") return { state: "approved" };
        return { state: "refused", reason: words(brand.failureReasons) || "The legal name and tax ID don't match IRS records. Check both against your IRS letter." };
      },
      async fileCampaign(campaign) {
        const filed = await ask("POST", "/10dlc/campaignBuilder", {
          brandId: campaign.brandId, referenceId: campaign.reference, usecase: "MIXED",
          subUsecases: ["CUSTOMER_CARE", "ACCOUNT_NOTIFICATION", "MARKETING"],
          description: campaign.description, messageFlow: campaign.optIn, sample1: campaign.samples[0], sample2: campaign.samples[1],
          helpMessage: campaign.help, helpKeywords: "HELP,INFO", optinKeywords: "START", optoutKeywords: "STOP,UNSUBSCRIBE,CANCEL,END,QUIT",
          optoutMessage: "You're unsubscribed and won't get more texts.", subscriberOptin: true, subscriberOptout: true, subscriberHelp: true,
          embeddedLink: campaign.hasLinks, embeddedPhone: false, numberPool: false, ageGated: false, directLending: false,
          termsAndConditions: true, autoRenewal: true,
          ...(options.webhookUrl ? { webhookURL: options.webhookUrl } : {}),
        });
        return text(filed.campaignId);
      },
      async getCampaign(campaignId): Promise<Filing> {
        const campaign = await ask("GET", `/10dlc/campaign/${encodeURIComponent(campaignId)}`);
        const status = text(campaign.campaignStatus);
        if (APPROVED.has(status)) return { state: "approved" };
        if (REFUSED.has(status) || campaign.status === "EXPIRED") return { state: "refused", reason: words(campaign.failureReasons) || `The carriers answered ${status || "EXPIRED"}.` };
        return { state: "waiting" };
      },
      async linkNumber(phone, campaignId) {
        await ask("POST", "/10dlc/phone_number_campaigns", { phoneNumber: phone, campaignId });
      },
      async getLink(phone): Promise<Filing> {
        const link = await ask("GET", `/10dlc/phone_number_campaigns/${encodeURIComponent(phone)}`);
        if (link.assignmentStatus === "ASSIGNED") return { state: "approved" };
        if (link.assignmentStatus === "FAILED_ASSIGNMENT") return { state: "refused", reason: words(link.failureReasons) || "The carriers refused this number." };
        return { state: "waiting" };
      },
    },
  };
}

/** Reads the outcome out of a Telnyx message, from a webhook or from asking. */
export function finalOf(message: Json): Final | null {
  const [recipient] = list(message.to);
  const [error] = list(message.errors);
  const code = text(error?.code) || String(error?.code ?? "");
  switch (recipient?.status) {
    case "delivered": return { status: "delivered", reason: null };
    case "delivery_unconfirmed": return { status: "unconfirmed", reason: "unconfirmed" };
    case "sending_failed":
    case "delivery_failed": return { status: "failed", reason: REASONS[code] ?? (slug(text(error?.title)) || "not_delivered") };
    default: return null;
  }
}

const FIVE_MINUTES = 300;
/** The fixed bytes that turn a raw Ed25519 key into a form Node can load. */
const ED25519_PREFIX = Buffer.from("302a300506032b6570032100", "hex");

/** Telnyx signs "timestamp|body". An old timestamp is refused, so a copied request can't be sent again later. */
export function isFromTelnyx(publicKey: string, headers: Headers, body: string, now = Date.now()): boolean {
  const timestamp = headers.get("telnyx-timestamp") ?? "";
  const signature = headers.get("telnyx-signature-ed25519") ?? "";
  if (!/^\d+$/.test(timestamp) || Math.abs(now / 1000 - Number(timestamp)) > FIVE_MINUTES) return false;
  const raw = Buffer.from(publicKey, "base64");
  const signed = Buffer.from(signature, "base64");
  if (raw.length !== 32 || signed.length !== 64) return false;
  const key = createPublicKey({ key: Buffer.concat([ED25519_PREFIX, raw]), format: "der", type: "spki" });
  return verify(null, Buffer.from(`${timestamp}|${body}`), key, signed);
}
