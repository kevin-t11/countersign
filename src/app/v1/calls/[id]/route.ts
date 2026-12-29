import { handle } from "@/server/api";
import { callShape, getCall } from "@/server/calls";
import { ApiError } from "@/server/types";

export const GET = (request: Request, { params }: RouteContext<"/v1/calls/[id]">) =>
  handle(request, async ({ db, customerId }) => {
    const call = getCall(db, (await params).id);
    if (call?.customer_id !== customerId) throw new ApiError(404, "call_not_found", "No call has that id.", "Check the id and the customer.");
    return { body: { success: true, data: callShape(call) } };
  });
