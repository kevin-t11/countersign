import { handle } from "@/server/api";
import { decide } from "@/server/consent";
import { getCustomer } from "@/server/messages";
import { getHistory } from "@/server/queries";
import { toE164 } from "@/server/text";
import { ApiError, KINDS } from "@/server/types";

export const GET = (request: Request, { params }: RouteContext<"/v1/consent/[phone]">) =>
  handle(request, async ({ db, customerId }) => {
    getCustomer(db, customerId);
    const phone = toE164(decodeURIComponent((await params).phone));
    if (!phone) throw new ApiError(400, "invalid_phone", "That isn't a US phone number.", "Use the form +15125550142.");
    const canText = Object.fromEntries(KINDS.map((kind) => [kind, decide(db, customerId, phone, kind).ok]));
    return { body: { success: true, data: { phone, can_text: canText, history: getHistory(db, customerId, phone) } } };
  });
