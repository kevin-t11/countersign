import { handle, optionalText, readJson } from "@/server/api";
import { revokeConsent } from "@/server/consent";
import { getCustomer } from "@/server/messages";
import { toE164 } from "@/server/text";
import { ApiError } from "@/server/types";

export const POST = (request: Request) =>
  handle(request, async ({ db, customerId }) => {
    getCustomer(db, customerId);
    const input = await readJson(request);
    const phone = toE164(input.phone);
    if (!phone) throw new ApiError(400, "invalid_phone", "phone isn't a US phone number.", "Send it like +15125550142.");
    const event = revokeConsent(db, { customerId, phone, source: "request", note: optionalText(input.note) ?? "Asked to stop" });
    return { status: 201, body: { success: true, data: { consent_id: event.id, phone, hash: event.hash } } };
  });
