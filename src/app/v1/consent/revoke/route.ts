import { handle, optionalText, readJson } from "@/server/api";
import { revokeConsent } from "@/server/consent";
import { getCustomer } from "@/server/messages";
import { isEmail, toContact } from "@/server/text";
import { ApiError } from "@/server/types";

export const POST = (request: Request) =>
  handle(request, async ({ db, customerId }) => {
    getCustomer(db, customerId);
    const input = await readJson(request);
    const contact = toContact(input.phone ?? input.email);
    if (!contact) throw new ApiError(400, "invalid_contact", "Say who asked to stop.", "Send phone, like +15125550142, or email, like priya@example.com.");
    const event = revokeConsent(db, { customerId, phone: contact, source: "request", note: optionalText(input.note) ?? "Asked to stop" });
    return { status: 201, body: { success: true, data: { consent_id: event.id, [isEmail(contact) ? "email" : "phone"]: contact, hash: event.hash } } };
  });
