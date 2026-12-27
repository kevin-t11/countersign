import { handle, readJson } from "@/server/api";
import { receiveText } from "@/server/messages";
import { toE164 } from "@/server/text";
import { ApiError } from "@/server/types";

/** Where a carrier delivers replies. The number they came to says which customer it is for. */
export const POST = (request: Request) =>
  handle(request, async ({ db }) => {
    const input = await readJson(request);
    const from = toE164(input.from);
    const to = toE164(input.to);
    if (!from || !to || typeof input.body !== "string") {
      throw new ApiError(400, "invalid_inbound", "from, to and body are all needed.", "Send two US phone numbers and the text.");
    }
    return { body: { success: true, data: { opted_out: receiveText(db, { from, to, body: input.body }).optedOut } } };
  }, { customer: false });
