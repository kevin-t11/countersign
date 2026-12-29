import { handle, optionalText, readJson, readTime } from "@/server/api";
import { grantConsent } from "@/server/consent";
import { getCustomer } from "@/server/messages";
import { isEmail, toContact } from "@/server/text";
import { ApiError, isKind, type Source } from "@/server/types";

const SOURCES: readonly Source[] = ["web_form", "keyword", "paper", "import"];

export const POST = (request: Request) =>
  handle(request, async ({ db, customerId }) => {
    getCustomer(db, customerId);
    const input = await readJson(request);
    const contact = toContact(input.phone ?? input.email);
    const source = SOURCES.find((item) => item === input.source);
    if (input.phone && input.email) throw new ApiError(400, "one_at_a_time", "This has both a phone and an email.", "Make one call for each, so each has its own record.");
    if (!contact) throw new ApiError(400, "invalid_contact", "Say who agreed.", "Send phone, like +15125550142, or email, like priya@example.com. One record covers one of them.");
    if (!isKind(input.kind)) throw new ApiError(400, "invalid_kind", "kind says what they agreed to.", "Send reminders or marketing.");
    if (!source) throw new ApiError(400, "invalid_source", "source says how they agreed.", `Send ${SOURCES.join(", ")}.`);
    const { event, open, why } = grantConsent(db, {
      customerId, phone: contact, kind: input.kind, source, wordingId: optionalText(input.wording_id), wording: optionalText(input.wording),
      pageUrl: optionalText(input.page_url), ip: optionalText(input.ip), userAgent: optionalText(input.user_agent),
      note: optionalText(input.note), happenedAt: readTime(input.happened_at),
    });
    return {
      status: 201,
      body: { success: true, data: { consent_id: event.id, [isEmail(contact) ? "email" : "phone"]: contact, kind: event.kind, can_send: open, why_not: why, hash: event.hash } },
    };
  });
