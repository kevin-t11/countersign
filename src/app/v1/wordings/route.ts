import { handle, readJson } from "@/server/api";
import { publishWording } from "@/server/consent";
import { getCustomer } from "@/server/messages";
import { listWordings } from "@/server/queries";
import { ApiError, isKind } from "@/server/types";

export const GET = (request: Request) =>
  handle(request, ({ db, customerId }) => {
    getCustomer(db, customerId);
    return { body: { success: true, data: listWordings(db, customerId) } };
  });

export const POST = (request: Request) =>
  handle(request, async ({ db, customerId }) => {
    getCustomer(db, customerId);
    const { kind, body } = await readJson(request);
    if (!isKind(kind)) throw new ApiError(400, "invalid_kind", "kind says what the wording asks for.", "Send reminders or marketing.");
    if (typeof body !== "string") throw new ApiError(400, "invalid_body", "body is the sentence people will see.", "Send body as text.");
    return { status: 201, body: { success: true, data: publishWording(db, customerId, kind, body) } };
  });
