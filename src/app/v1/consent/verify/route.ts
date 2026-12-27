import { handle } from "@/server/api";
import { verifyLog } from "@/server/consent";
import { getCustomer } from "@/server/messages";

export const GET = (request: Request) =>
  handle(request, ({ db, customerId }) => {
    getCustomer(db, customerId);
    const { ok, events, head, brokenAt } = verifyLog(db, customerId);
    return { body: { success: true, data: { intact: ok, events, head, broken_at: brokenAt } } };
  });
