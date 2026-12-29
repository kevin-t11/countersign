import { getConfig } from "./config.ts";
import { all, one, run, tx, type Db } from "./db.ts";
import { getCustomer } from "./messages.ts";
import { ProviderError, type DnsRecord, type DomainState, type EmailService } from "./providers/types.ts";
import { toEmail } from "./text.ts";
import { ApiError } from "./types.ts";
import { emit } from "./webhooks.ts";

export type EmailDomain = {
  customer_id: string;
  domain: string;
  sender: string;
  reply_to: string;
  postal_address: string;
  provider_id: string | null;
  records: string;
  status: DomainState["status"];
  reason: string | null;
  check_at: number | null;
  created_at: number;
};

const MINUTE = 60_000;
/** DNS changes take minutes to hours to show up, so asking every five minutes is plenty. */
const pause = () => (getConfig() ? 5 * MINUTE : 1_000);
/** After a week without the records, someone has to press the button. */
const STOP_LOOKING = 7 * 24 * 60 * MINUTE;

const FREE_MAIL = new Set(["gmail.com", "googlemail.com", "yahoo.com", "outlook.com", "hotmail.com", "live.com", "icloud.com", "me.com", "aol.com", "proton.me", "protonmail.com"]);

export const getEmailDomain = (db: Db, customerId: string) =>
  one<EmailDomain>(db, "select * from email_domains where customer_id = ?", customerId) ?? null;

export const recordsOf = (domain: EmailDomain) => JSON.parse(domain.records) as DnsRecord[];

/** Saves who the emails come from. A new domain starts unverified, and changing only the name or address keeps it verified. */
export async function setUpEmail(
  db: Db, provider: EmailService, customerId: string, input: { sender: string; replyTo: string; postalAddress: string }, now = Date.now(),
): Promise<EmailDomain> {
  getCustomer(db, customerId);
  const sender = toEmail(input.sender);
  const replyTo = toEmail(input.replyTo);
  const postalAddress = input.postalAddress.trim().replace(/\s+/g, " ");
  if (!sender) throw new ApiError(422, "invalid_sender", "That isn't an email address.", "Enter one at the business's own website, like hello@bellasalon.com.");
  const domain = sender.slice(sender.indexOf("@") + 1);
  if (FREE_MAIL.has(domain)) throw new ApiError(422, "free_mail_sender", `Nobody can send from ${domain} through software.`, "Use an address at the business's own website.");
  if (!replyTo) throw new ApiError(422, "invalid_reply_to", "Replies need somewhere to go.", "Enter an inbox someone reads.");
  if (postalAddress.length < 10 || !/\d/.test(postalAddress)) {
    throw new ApiError(422, "postal_address_missing", "US law asks for a street address in every marketing email.", "Enter the business's street, city, state and ZIP.");
  }
  if (one(db, "select 1 from email_domains where domain = ? and customer_id <> ?", domain, customerId)) {
    throw new ApiError(409, "email_domain_taken", "Another customer here already sends from that domain.", "Each business needs its own.");
  }

  const current = getEmailDomain(db, customerId);
  let providerId = current?.domain === domain ? current.provider_id : null;
  if (!providerId) {
    try {
      providerId = await provider.addDomain(domain);
    } catch (error) {
      if (error instanceof ProviderError) throw new ApiError(502, "carrier_refused", error.message, "");
      throw error;
    }
  }
  run(
    db, `insert into email_domains (customer_id, domain, sender, reply_to, postal_address, provider_id, status, check_at, created_at)
         values (?, ?, ?, ?, ?, ?, 'pending', ?, ?) on conflict (customer_id) do update set sender = excluded.sender, reply_to = excluded.reply_to,
         postal_address = excluded.postal_address, domain = excluded.domain, provider_id = excluded.provider_id, check_at = excluded.check_at,
         created_at = excluded.created_at, records = iif(domain = excluded.domain, records, '[]'),
         status = iif(domain = excluded.domain, status, 'pending'), reason = null`,
    customerId, domain, sender, replyTo, postalAddress, providerId, now, now,
  );
  await checkEmailDomain(db, provider, customerId, now);
  return getEmailDomain(db, customerId)!;
}

/** Asks for the DNS records again and saves what was found. */
export async function checkEmailDomain(db: Db, provider: EmailService, customerId: string, now = Date.now()): Promise<void> {
  const domain = getEmailDomain(db, customerId);
  if (!domain?.provider_id) throw new ApiError(404, "email_missing", "There is no email domain to check.", "Add an address first.");
  const state = await provider.checkDomain(domain.provider_id).catch((error: unknown) => {
    if (error instanceof ProviderError) return null;
    throw error;
  });
  const next = state?.status === "pending" || !state ? (now - domain.created_at < STOP_LOOKING ? now + pause() : null) : null;
  if (!state) return void run(db, "update email_domains set check_at = ? where customer_id = ?", next, customerId);
  tx(db, () => {
    run(
      db, "update email_domains set status = ?, records = ?, reason = ?, check_at = ? where customer_id = ? and provider_id = ?",
      state.status, JSON.stringify(state.records), state.reason, next, customerId, domain.provider_id,
    );
    if (state.status !== domain.status && state.status !== "pending") emit(db, `email_domain_${state.status}`, { customer_id: customerId, domain: domain.domain }, now);
  });
}

export async function checkDueDomains(db: Db, provider: EmailService, now = Date.now()): Promise<void> {
  if (!one(db, "select 1 from email_domains where check_at <= ? limit 1", now)) return;
  const due = all<{ customer_id: string }>(db, "update email_domains set check_at = ? where check_at <= ? returning customer_id", now + pause(), now);
  for (const { customer_id: id } of due) await checkEmailDomain(db, provider, id, now);
}

/** Telnyx says a domain changed. The event only means "look now". */
export const lookAtDomain = (db: Db, domain: string, now = Date.now()) =>
  run(db, "update email_domains set check_at = ? where domain = ?", now, domain);
