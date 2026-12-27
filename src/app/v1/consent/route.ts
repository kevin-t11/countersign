import { handle, optionalText, readJson, readTime } from "@/server/api";
import { grantConsent } from "@/server/consent";
import { getCustomer } from "@/server/messages";
import { toE164 } from "@/server/text";
import { ApiError, isKind, type Source } from "@/server/types";

const SOURCES: readonly Source[] = ["web_form", "keyword", "paper", "import"];

export const POST = (request: Request) =>
  handle(request, async ({ db, customerId }) => {
    getCustomer(db, customerId);
    const input = await readJson(request);
    const phone = toE164(input.phone);
    const source = SOURCES.find((item) => item === input.source);
    if (!phone) throw new ApiError(400, "invalid_phone", "phone isn't a US phone number.", "Send it like +15125550142.");
    if (!isKind(input.kind)) throw new ApiError(400, "invalid_kind", "kind says what they agreed to.", "Send reminders or marketing.");
    if (!source) throw new ApiError(400, "invalid_source", "source says how they agreed.", `Send ${SOURCES.join(", ")}.`);
    const { event, open, why } = grantConsent(db, {
      customerId, phone, kind: input.kind, source, wordingId: optionalText(input.wording_id), wording: optionalText(input.wording),
      pageUrl: optionalText(input.page_url), ip: optionalText(input.ip), userAgent: optionalText(input.user_agent),
      note: optionalText(input.note), happenedAt: readTime(input.happened_at),
    });
    return {
      status: 201,
      body: { success: true, data: { consent_id: event.id, phone, kind: event.kind, can_text: open, why_not: why, hash: event.hash } },
    };
  });
