import { createPublicKey, verify } from "node:crypto";
import { emailHtml } from "../text.ts";
import {
  ProviderError, type Business, type Carrier, type DomainState, type Final, type Filing, type Handoff, type Leg, type LegEvent, type NumberOffer, type Outgoing,
  type OutgoingEmail,
} from "./types.ts";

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
  "10011": "daily_limit_reached", domain_graduation_limit_exceeded: "daily_limit_reached", reputation_suspended: "email_suspended",
  recipient_suppressed: "address_blocked",
};

const EMAIL_EVENTS = ["email.delivered", "email.bounced", "email.failed", "email.complained", "email_domain.verified", "email_domain.degraded", "email_domain.suspended"];
const ANSWER_WITHIN = 30;
const LONGEST_CALL = 2 * 60 * 60;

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

export function telnyx(options: { apiKey: string; profileId: string; webhookUrl: string | null; callAppId?: string | null; baseUrl?: string | null }): Carrier {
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

  async function handOver(id: string, path: string, body: Json): Promise<Handoff> {
    let answer: Answer;
    try {
      answer = await call("POST", path, body, id);
    } catch {
      // It may have gone out. The same id is an idempotency key at Telnyx, so asking again can't send it twice.
      return { id, outcome: "retry", reason: "carrier_no_answer" };
    }
    if (answer.status < 300) {
      const data = isObject(answer.body.data) ? answer.body.data : {};
      return { id, outcome: "accepted", carrierId: text(data.id) || undefined };
    }
    const reason = errorOf(answer).code;
    // A daily limit is also a 429, but it lasts until midnight. Trying again in a few seconds won't help.
    const retry = answer.status === 409 || (answer.status === 429 && !LASTING.has(reason)) || answer.status >= 500;
    return { id, outcome: retry ? "retry" : "rejected", reason };
  }

  const sendText = (message: Outgoing) => handOver(message.id, "/messages", {
    from: message.from, to: message.to, text: message.body, messaging_profile_id: options.profileId,
    ...(options.webhookUrl ? { webhook_url: options.webhookUrl, use_profile_webhooks: false } : {}),
  });

  const sendEmail = (email: OutgoingEmail) => handOver(email.id, "/email_messages", {
    from: { email: email.from, name: email.name }, to: [{ email: email.to }], reply_to: email.replyTo, subject: email.subject,
    text_body: email.body, html_body: emailHtml(email.body),
    // Puts an unsubscribe button in Gmail and Apple Mail. It leads to the same consent log as the link in the text.
    headers: { "List-Unsubscribe": `<${email.unsubscribeUrl}/now>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
  });

  /** Events carry this back, so each one says which call and which half it is about. */
  const legState = (id: string, leg: Leg) => Buffer.from(JSON.stringify({ call: id, leg })).toString("base64");

  async function dial(id: string, leg: Leg, body: Json): Promise<string> {
    const started = await ask("POST", "/calls", {
      connection_id: options.callAppId, timeout_secs: ANSWER_WITHIN, time_limit_secs: LONGEST_CALL, client_state: legState(id, leg),
      command_id: `${id}-${leg}`, webhook_url: options.webhookUrl, webhook_url_method: "POST", ...body,
    });
    return text(started.call_control_id);
  }

  const command = (legId: string, action: string, body: Json) => ask("POST", `/calls/${encodeURIComponent(legId)}/actions/${action}`, body);

  const getOwned = async (phone: string) => {
    const answer = await call("GET", `/phone_numbers?${new URLSearchParams({ "filter[phone_number]": phone })}`);
    if (answer.status >= 400) throw new ProviderError(errorOf(answer).words);
    return list(answer.body.data).find((item) => item.phone_number === phone);
  };

  return {
    name: "telnyx",
    send: (texts) => Promise.all(texts.map(sendText)),
    async check(carrierId) {
      const data = await ask("GET", `/messages/${encodeURIComponent(carrierId)}`);
      return finalOf(data);
    },
    onboarding: {
      async findNumbers(areaCode): Promise<NumberOffer[]> {
        const answer = await call("GET", `/available_phone_numbers?${new URLSearchParams([
          ["filter[country_code]", "US"], ["filter[national_destination_code]", areaCode], ["filter[phone_number_type]", "local"],
          ["filter[features][]", "sms"], ["filter[features][]", "voice"], ["filter[limit]", "8"],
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
      async forwardCalls(numberId, phone) {
        await ask("PATCH", `/phone_numbers/${encodeURIComponent(numberId)}/voice`, {
          call_forwarding: { call_forwarding_enabled: true, forwards_to: phone, forwarding_type: "always" },
        });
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
    email: {
      async addDomain(domain) {
        const existing = await call("GET", "/email_domains").catch(() => null);
        const mine = list(existing?.body.data).find((item) => item.domain === domain && item.type !== "shared");
        const id = text(mine?.id) || text((await ask("POST", "/email_domains", { domain })).id);
        // Telnyx's own unsubscribe would block an address for every customer on the account, and this log wouldn't know why.
        await ask("PATCH", `/email_domains/${encodeURIComponent(id)}`, { tracking: { open_tracking: false, click_tracking: false, unsubscribe_tracking: false } });
        if (options.webhookUrl) {
          const hooks = await call("GET", `/email_domains/${encodeURIComponent(id)}/webhooks`).catch(() => null);
          if (!list(hooks?.body.data).some((hook) => hook.url === options.webhookUrl)) {
            await ask("POST", `/email_domains/${encodeURIComponent(id)}/webhooks`, { url: options.webhookUrl, events: EMAIL_EVENTS });
          }
        }
        return id;
      },
      checkDomain: async (id) => domainState(await ask("POST", `/email_domains/${encodeURIComponent(id)}/verify`)),
      send: (emails) => Promise.all(emails.map(sendEmail)),
      async check(carrierId) {
        const { recipient_statuses: counts } = await ask("GET", `/email_messages/${encodeURIComponent(carrierId)}`);
        return emailFinal(Object.keys(isObject(counts) ? counts : {})[0]);
      },
    },
    calls: options.callAppId && options.webhookUrl ? {
      ringTeam: ({ id, from, to }) => dial(id, "team", { from, to }),
      async askToConnect(legId, callId, words) {
        await command(legId, "gather_using_speak", {
          payload: words, voice: "Telnyx.KokoroTTS.af", language: "en-US", valid_digits: "1", minimum_digits: 1, maximum_digits: 1, maximum_tries: 2,
          timeout_millis: 8_000, client_state: legState(callId, "team"), command_id: `${callId}-ask`,
        });
      },
      ringPerson: ({ id, from, to, teamLeg }) => dial(id, "person", { from, to, link_to: teamLeg, bridge_on_answer: true }),
      async hangUp(legId) {
        await command(legId, "hangup", {});
      },
      async isAlive(legId) {
        const answer = await call("GET", `/calls/${encodeURIComponent(legId)}`);
        if (answer.status >= 500 || answer.status === 429) throw new ProviderError("Telnyx didn't answer.", true);
        return isObject(answer.body.data) && answer.body.data.is_alive === true;
      },
    } : undefined,
  };
}

const LASTING = new Set(["daily_limit_reached", "email_suspended"]);

function domainState(domain: Json): DomainState {
  const records = list(domain.dns_records).map((record) => ({
    purpose: text(record.purpose), type: text(record.record_type), host: text(record.host), value: text(record.value),
    priority: typeof record.priority === "number" ? record.priority : null, required: record.required === true, found: record.status === "verified",
  })).filter((record) => record.purpose !== "mx");
  if (domain.status === "verified") return { status: "verified", records, reason: null };
  if (domain.status === "suspended") return { status: "failed", records, reason: "Telnyx suspended this domain. Their support can tell you why." };
  const missing = records.filter((record) => record.required && !record.found).map((record) => record.purpose);
  return { status: "pending", records, reason: domain.status === "degraded" ? `This domain worked before. A record is gone now: ${missing.join(" and ")}.` : null };
}

/** How an email ended, from an event name or a recipient's status. Null while it is still on its way. */
export function emailFinal(status: unknown): Final | null {
  switch (status) {
    case "delivered": return { status: "delivered", reason: null };
    case "bounced": return { status: "failed", reason: "bounced" };
    case "expired": return { status: "failed", reason: "mailbox_unreachable" };
    case "failed": case "gw_reject": case "cancelled": return { status: "failed", reason: "not_delivered" };
    case "injection_timeout": return { status: "unconfirmed", reason: "unconfirmed" };
    default: return null;
  }
}

/** Turns a Telnyx call event into one of ours. Null for the ones that change nothing. */
export function legEvent(type: string, payload: Json): LegEvent | null {
  let state: unknown;
  try {
    state = JSON.parse(Buffer.from(text(payload.client_state), "base64").toString());
  } catch {
    return null;
  }
  if (!isObject(state) || typeof state.call !== "string" || (state.leg !== "team" && state.leg !== "person")) return null;
  const about = { callId: state.call, leg: state.leg, legId: text(payload.call_control_id) } as const;
  if (type === "call.answered") return { ...about, type: "answered" };
  if (type === "call.hangup") return { ...about, type: "ended", cause: text(payload.hangup_cause) };
  if (type === "call.gather.ended") return { ...about, type: payload.status === "valid" && payload.digits === "1" ? "confirmed" : "declined" };
  return null;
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
