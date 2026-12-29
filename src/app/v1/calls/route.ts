import { handle, readJson } from "@/server/api";
import { callShape, listCalls, startCall } from "@/server/calls";
import { getCustomer } from "@/server/messages";
import { getCarrier } from "@/server/runtime";
import { ApiError } from "@/server/types";

export const GET = (request: Request) =>
  handle(request, ({ db, customerId }) => {
    getCustomer(db, customerId);
    return { body: { success: true, data: listCalls(db, customerId).map(callShape) } };
  });

/** Rings the team's phone first, then the person's. */
export const POST = (request: Request) =>
  handle(request, async ({ db, customerId }) => {
    const { calls } = getCarrier();
    if (!calls) throw new ApiError(409, "calls_off", "Calling isn't set up.", "Set TELNYX_CALL_APP_ID and PUBLIC_URL.");
    const call = await startCall(db, calls, customerId, await readJson(request));
    return { status: 201, body: { success: true, data: callShape(call) } };
  });
