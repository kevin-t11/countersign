import { getConfig } from "./config.ts";
import { all, one, run, tx, type Db } from "./db.ts";
import { newId } from "./ids.ts";
import { getCustomer } from "./messages.ts";
import { ProviderError, VERTICALS, type Business, type Filing, type NumberOffer, type Onboarding } from "./providers/types.ts";
import { toE164 } from "./text.ts";
import { ApiError, type Customer, type Wording } from "./types.ts";
import { emit } from "./webhooks.ts";

export type PhoneNumber = {
  phone: string;
  customer_id: string;
  status: "pending" | "active" | "failed";
  link: "none" | "pending" | "linked" | "failed";
  test_mode: number;
  provider_id: string | null;
  reason: string | null;
  created_at: number;
};

export type Registration = {
  customer_id: string;
  details: string;
  stage: "brand" | "campaign" | "approved" | "rejected";
  brand_id: string | null;
  campaign_id: string | null;
  attempt: number;
  reason: string | null;
  submitted_at: number;
  updated_at: number;
};

const MINUTE = 60_000;
/** A real approval takes days, so asking every five minutes is plenty. The demo answers in seconds. */
const pause = () => (getConfig() ? 5 * MINUTE : 1_000);

const refused = (error: unknown): never => {
  if (error instanceof ProviderError) throw new ApiError(502, "carrier_refused", error.message, "");
  throw error;
};

export function addCustomer(db: Db, name: string, now = Date.now()): Customer {
  const clean = name.trim().replace(/\s+/g, " ");
  if (clean.length < 2 || clean.length > 60) throw new ApiError(400, "invalid_name", "Enter the business name.", "Use 2 to 60 characters.");
  const slug = clean.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "customer";
  return tx(db, () => {
    const id = one(db, "select 1 from customers where id = ?", slug) ? `${slug}-${newId("c").slice(2, 6).toLowerCase().replace(/[^a-z0-9]/g, "0")}` : slug;
    return one<Customer>(db, "insert into customers (id, name, created_at) values (?, ?, ?) returning *", id, clean, now)!;
  });
}

export const listNumbers = (db: Db, customerId: string) =>
  all<PhoneNumber>(db, "select * from phone_numbers where customer_id = ? order by created_at", customerId);

export const getRegistration = (db: Db, customerId: string) =>
  one<Registration>(db, "select * from registrations where customer_id = ?", customerId) ?? null;

export async function searchNumbers(provider: Onboarding, areaCode: string): Promise<NumberOffer[]> {
  if (!/^[2-9]\d{2}$/.test(areaCode)) throw new ApiError(400, "invalid_area_code", "That isn't an area code.", "Enter 3 digits, like 512.");
  const offers = await provider.findNumbers(areaCode).catch(refused);
  return offers.filter((offer) => toE164(offer.phone));
}

/**
 * Buys a number. The row is written first: its phone is the primary key, so
 * pressing the button twice, or two people at once, can't pay for it twice.
 */
export async function buyNumber(db: Db, provider: Onboarding, customerId: string, input: string, now = Date.now()): Promise<void> {
  getCustomer(db, customerId);
  const phone = toE164(input);
  if (!phone) throw new ApiError(400, "invalid_phone", "That isn't a US phone number.", "Pick one from the list.");
  const added = run(
    db, "insert into phone_numbers (phone, customer_id, status, check_at, created_at) values (?, ?, 'pending', ?, ?) on conflict do nothing",
    phone, customerId, now + 2 * MINUTE, now,
  );
  if (!added) throw new ApiError(409, "number_taken", "That number is already in this account.", "Pick another one.");
  try {
    await provider.buyNumber(phone, customerId);
  } catch (error) {
    if (!(error instanceof ProviderError)) throw error;
    // No answer means it may have been bought. Keep the row and look for the number on the account.
    if (!error.unknown) {
      run(db, "delete from phone_numbers where phone = ? and status = 'pending'", phone);
      refused(error);
    }
  }
  run(db, "update phone_numbers set check_at = ? where phone = ?", now, phone);
}

/** For a number bought in the carrier's own app. */
export async function addOwnNumber(db: Db, provider: Onboarding | null, customerId: string, input: string, now = Date.now()): Promise<void> {
  getCustomer(db, customerId);
  const phone = toE164(input);
  if (!phone) throw new ApiError(400, "invalid_phone", "That isn't a US phone number.", "Enter 10 digits, like (512) 555-0142.");
  if (one(db, "select 1 from phone_numbers where phone = ?", phone)) throw new ApiError(409, "number_taken", "That number is already in this account.", "");
  if (provider && !(await provider.getNumber(phone).catch(refused))) {
    throw new ApiError(404, "number_not_owned", "Your carrier account doesn't have that number.", "Check the digits, or buy a new one here.");
  }
  tx(db, () => {
    run(
      db, "insert into phone_numbers (phone, customer_id, status, link, check_at, created_at) values (?, ?, ?, ?, ?, ?)",
      phone, customerId, provider ? "pending" : "active", provider ? "none" : "linked", provider ? now : null, now,
    );
    if (!provider) run(db, "update customers set from_number = coalesce(from_number, ?) where id = ?", phone, customerId);
  });
}

export async function setTestMode(db: Db, provider: Onboarding, customerId: string, phone: string, on: boolean): Promise<void> {
  const number = one<PhoneNumber>(db, "select * from phone_numbers where phone = ? and customer_id = ?", phone, customerId);
  if (!number?.provider_id || number.status !== "active") throw new ApiError(409, "number_not_ready", "This number isn't ready yet.", "Try again in a minute.");
  await provider.setTestMode(number.provider_id, on).catch(refused);
  run(db, "update phone_numbers set test_mode = ? where phone = ?", on ? 1 : 0, phone);
}

type Rule = [field: keyof Business, isGood: (value: string) => boolean, fix: string];
const RULES: Rule[] = [
  ["legalName", (value) => value.length >= 2, "Enter the legal name exactly as it is on your IRS letter."],
  ["brandName", (value) => value.length >= 2, "Enter the name customers know."],
  ["ein", (value) => /^\d{9}$/.test(value), "Enter the 9 digit tax ID (EIN)."],
  ["street", (value) => value.length >= 3, "Enter the street address."],
  ["city", (value) => value.length >= 2, "Enter the city."],
  ["state", (value) => /^[A-Z]{2}$/.test(value), "Enter the state as 2 letters, like TX."],
  ["zip", (value) => /^\d{5}$/.test(value), "Enter a 5 digit ZIP code."],
  ["phone", (value) => toE164(value) !== null, "Enter the business phone, like (512) 555-0142."],
  ["email", (value) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value), "Enter a contact email."],
  ["website", (value) => URL.canParse(value) && /^https?:/.test(value), "Enter the website, starting with https://"],
];

export function readBusiness(input: Record<string, string>): Business {
  const get = (name: string) => (input[name] ?? "").trim();
  const business: Business = {
    legalName: get("legalName"), brandName: get("brandName"), ein: get("ein").replace(/\D/g, ""), isNonprofit: input.isNonprofit === "yes",
    vertical: (get("vertical") in VERTICALS ? get("vertical") : "PROFESSIONAL") as Business["vertical"],
    street: get("street"), city: get("city"), state: get("state").toUpperCase(), zip: get("zip"),
    phone: toE164(get("phone")) ?? "", email: get("email"), website: get("website"),
  };
  const wrong = RULES.filter(([field, isGood]) => !isGood(String(business[field])));
  if (wrong.length > 0) {
    throw new ApiError(422, "business_incomplete", "Some details are missing.", wrong.map(([, , fix]) => fix).join(" "), { fields: wrong.map(([field]) => field) });
  }
  return business;
}

type Details = { business: Business; samples: [string, string] };

function readSamples(samples: string[]): [string, string] {
  const [first = "", second = ""] = samples.map((sample) => sample.trim());
  if (first.length < 20 || second.length < 20) throw new ApiError(422, "samples_incomplete", "Carriers read two example texts.", "Write two real ones, at least 20 characters each.");
  if (![first, second].some((sample) => /\bstop\b/i.test(sample))) throw new ApiError(422, "samples_need_stop", "Neither example says how to opt out.", "End one of them with: Reply STOP to opt out.");
  return [first, second];
}

const latestWording = (db: Db, customerId: string) =>
  one<Wording>(db, "select * from wordings where customer_id = ? order by kind desc, version desc limit 1", customerId);

/**
 * Files a business with the carriers. Costs money, so the row is written before
 * anything is sent, and a business already on file is never filed again: after
 * a refused campaign, only the campaign goes out again.
 */
export async function register(
  db: Db, provider: Onboarding, customerId: string, input: { business: Record<string, string>; samples: string[] }, now = Date.now(),
): Promise<void> {
  getCustomer(db, customerId);
  const details: Details = { business: readBusiness(input.business), samples: readSamples(input.samples) };
  if (!latestWording(db, customerId)) {
    throw new ApiError(409, "wording_missing", "Carriers want to see the sentence people agree to.", "Publish it on the Wording page first.");
  }
  const brandId = tx(db, () => {
    const current = getRegistration(db, customerId);
    if (current && current.stage !== "rejected") throw new ApiError(409, "already_registered", "This business is already filed.", "Its progress is on the Setup page.");
    run(
      db, `insert into registrations (customer_id, details, stage, check_at, submitted_at, updated_at) values (?, ?, 'brand', ?, ?, ?)
           on conflict (customer_id) do update set details = excluded.details, stage = 'brand', reason = null, campaign_id = null,
           attempt = attempt + 1, check_at = excluded.check_at, submitted_at = excluded.submitted_at, updated_at = excluded.updated_at`,
      customerId, JSON.stringify(details), now + 10 * MINUTE, now, now,
    );
    return current?.brand_id ?? null;
  });
  try {
    const id = brandId ?? await provider.fileBrand(details.business, customerId);
    run(db, "update registrations set brand_id = ?, check_at = ? where customer_id = ?", id, now, customerId);
  } catch (error) {
    if (!(error instanceof ProviderError)) throw error;
    reject(db, customerId, error.unknown ? `${error.message} ${MAY_HAVE_GONE}` : error.message, true);
    refused(error);
  }
}

const MAY_HAVE_GONE = "Look in your carrier account before you file again, because this may have gone through.";

function reject(db: Db, customerId: string, reason: string, dropBrand: boolean, now = Date.now()) {
  run(
    db, `update registrations set stage = 'rejected', reason = ?, check_at = null, updated_at = ?${dropBrand ? ", brand_id = null" : ""} where customer_id = ?`,
    reason, now, customerId,
  );
  emit(db, "registration_rejected", { customer_id: customerId, reason }, now);
}

async function fileCampaign(db: Db, provider: Onboarding, registration: Registration, now: number) {
  const { business, samples } = JSON.parse(registration.details) as Details;
  const wording = latestWording(db, registration.customer_id)!;
  // Moving check_at first means no other worker files the same campaign. If this process dies here,
  // the retry carries the same reference and the registry refuses the double.
  run(db, "update registrations set stage = 'campaign', check_at = ?, updated_at = ? where customer_id = ?", now + 10 * MINUTE, now, registration.customer_id);
  try {
    const id = await provider.fileCampaign({
      reference: `${registration.customer_id}-${registration.attempt}`, brandId: registration.brand_id!,
      description: `${business.brandName} texts its own customers about their appointments, orders and account, and sends offers to those who also agreed to offers.`,
      optIn: `People agree on the business's own form (${business.website}) by accepting this sentence: "${wording.body}" The sentence, the time, the page and the IP address are saved with each sign-up, and no text is sent without that record.`,
      samples, help: `${business.brandName}: for help, email ${business.email}. Reply STOP to opt out.`,
      hasLinks: samples.some((sample) => /https?:\/\//.test(sample)),
    });
    run(db, "update registrations set campaign_id = ?, check_at = ? where customer_id = ?", id, now + pause(), registration.customer_id);
  } catch (error) {
    if (!(error instanceof ProviderError)) throw error;
    if (!error.unknown) reject(db, registration.customer_id, error.message, false);
  }
}

/** A filing that can't be read right now is simply asked about again later. */
const ask = (question: Promise<Filing>): Promise<Filing> => question.catch(() => ({ state: "waiting" }));

async function advanceRegistration(db: Db, provider: Onboarding, registration: Registration, now: number) {
  const { customer_id: id, stage, brand_id: brandId, campaign_id: campaignId } = registration;
  if (stage === "brand" && !brandId) {
    // The server stopped halfway through filing. Filing twice costs twice, so a person decides.
    reject(db, id, `Filing was interrupted. ${MAY_HAVE_GONE}`, true);
  } else if (stage === "brand" && brandId) {
    const filing = await ask(provider.getBrand(brandId));
    if (filing.state === "refused") reject(db, id, filing.reason, true);
    if (filing.state === "approved") await fileCampaign(db, provider, registration, now);
  } else if (stage === "campaign" && !campaignId) {
    await fileCampaign(db, provider, registration, now);
  } else if (stage === "campaign" && campaignId) {
    const filing = await ask(provider.getCampaign(campaignId));
    if (filing.state === "refused") reject(db, id, filing.reason, false);
    if (filing.state === "approved") {
      tx(db, () => {
        run(db, "update registrations set stage = 'approved', reason = null, check_at = null, updated_at = ? where customer_id = ?", now, id);
        run(db, "update phone_numbers set check_at = ? where customer_id = ? and status = 'active' and link in ('none', 'failed')", now, id);
        emit(db, "registration_approved", { customer_id: id }, now);
      });
    }
  }
}

const NEVER_ARRIVED = 30 * MINUTE;

async function advanceNumber(db: Db, provider: Onboarding, number: PhoneNumber, now: number) {
  const { phone, customer_id: customerId } = number;
  const settle = (fields: string, ...values: (string | number | null)[]) => run(db, `update phone_numbers set ${fields} where phone = ?`, ...values, phone);

  if (number.status === "pending") {
    const owned = await provider.getNumber(phone).catch(() => null);
    if (owned?.state === "active") {
      const team = one<{ team_phone: string | null }>(db, "select team_phone from customers where id = ?", customerId)?.team_phone;
      // The number works either way, so a failure here doesn't hold it up. Saving the team's phone again retries it.
      if (team) await provider.forwardCalls(owned.id, team).catch((error: unknown) => console.error("forwarding:", error));
      tx(db, () => {
        settle("status = 'active', provider_id = ?, check_at = ?", owned.id, now);
        run(db, "update customers set from_number = coalesce(from_number, ?) where id = ?", phone, customerId);
        emit(db, "number_active", { customer_id: customerId, phone }, now);
      });
    } else if (owned?.state === "failed" || now - number.created_at > NEVER_ARRIVED) {
      settle("status = 'failed', reason = ?, check_at = null", "The carrier couldn't set up this number. Pick another one.");
    }
    return;
  }
  const campaign = one<{ campaign_id: string }>(db, "select campaign_id from registrations where customer_id = ? and stage = 'approved'", customerId);
  if (!campaign?.campaign_id) {
    settle("check_at = null");
  } else if (number.link === "pending") {
    const filing = await ask(provider.getLink(phone));
    if (filing.state === "approved") settle("link = 'linked', reason = null, check_at = null");
    if (filing.state === "refused") settle("link = 'failed', reason = ?, check_at = null", filing.reason);
  } else if (number.link !== "linked") {
    settle("link = 'pending'");
    try {
      await provider.linkNumber(phone, campaign.campaign_id);
    } catch (error) {
      if (!(error instanceof ProviderError)) throw error;
      if (!error.unknown) settle("link = 'failed', reason = ?, check_at = null", error.message);
    }
  }
}

/** Moves every waiting filing one step. Taking a row pushes its next check back first, so two workers never take the same step. */
export async function advance(db: Db, provider: Onboarding, now = Date.now()): Promise<void> {
  if (one(db, "select 1 from registrations where check_at <= ? limit 1", now)) {
    const due = all<Registration>(db, "update registrations set check_at = ? where check_at <= ? returning *", now + pause(), now);
    for (const registration of due) await advanceRegistration(db, provider, registration, now);
  }
  if (one(db, "select 1 from phone_numbers where check_at <= ? limit 1", now)) {
    const due = all<PhoneNumber>(db, "update phone_numbers set check_at = ? where check_at <= ? returning *", now + Math.min(pause(), 15_000), now);
    for (const number of due) await advanceNumber(db, provider, number, now);
  }
}

/** A carrier event about a filing. The event only says "look now"; the answer always comes from asking. */
export function lookNow(db: Db, now = Date.now()) {
  // Not a campaign that is being filed this moment: looking too early would file it twice.
  run(db, "update registrations set check_at = ? where check_at is not null and (campaign_id is not null or (stage = 'brand' and brand_id is not null))", now);
  run(db, "update phone_numbers set check_at = ? where check_at is not null", now);
}
