import { handle } from "@/server/api";
import { decide, decideCall } from "@/server/consent";
import { getCustomer } from "@/server/messages";
import { getHistory } from "@/server/queries";
import { isEmail, toContact } from "@/server/text";
import { ApiError, KINDS, type Kind } from "@/server/types";

export const GET = (request: Request, { params }: RouteContext<"/v1/consent/[phone]">) =>
  handle(request, async ({ db, customerId }) => {
    getCustomer(db, customerId);
    const contact = toContact(decodeURIComponent((await params).phone));
    if (!contact) throw new ApiError(400, "invalid_contact", "That isn't a US phone number or an email address.", "Use the form +15125550142 or priya@example.com.");
    const each = (allows: (kind: Kind) => boolean) => Object.fromEntries(KINDS.map((kind) => [kind, allows(kind)]));
    const canSend = each((kind) => decide(db, customerId, contact, kind).ok);
    const answer = isEmail(contact) ? { email: contact, can_email: canSend }
      : { phone: contact, can_text: canSend, can_call: each((kind) => decideCall(db, customerId, contact, kind).ok) };
    return { body: { success: true, data: { ...answer, history: getHistory(db, customerId, contact) } } };
  });
