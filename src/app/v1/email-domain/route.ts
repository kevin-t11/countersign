import { handle, readJson } from "@/server/api";
import { getEmailDomain, recordsOf, setUpEmail, type EmailDomain } from "@/server/email";
import { getCustomer } from "@/server/messages";
import { getCarrier } from "@/server/runtime";
import { ApiError } from "@/server/types";

const shape = (domain: EmailDomain) => ({
  domain: domain.domain, status: domain.status, sender: domain.sender, reply_to: domain.reply_to, postal_address: domain.postal_address,
  reason: domain.reason, dns_records: recordsOf(domain),
});

export const GET = (request: Request) =>
  handle(request, ({ db, customerId }) => {
    getCustomer(db, customerId);
    const domain = getEmailDomain(db, customerId);
    return { body: { success: true, data: domain && shape(domain) } };
  });

export const POST = (request: Request) =>
  handle(request, async ({ db, customerId }) => {
    const { email } = getCarrier();
    if (!email) throw new ApiError(409, "email_off", "Email isn't available with this carrier.", "It works with Telnyx.");
    const input = await readJson(request);
    const domain = await setUpEmail(db, email, customerId, {
      sender: String(input.sender ?? ""), replyTo: String(input.reply_to ?? ""), postalAddress: String(input.postal_address ?? ""),
    });
    return { status: 201, body: { success: true, data: shape(domain) } };
  });
