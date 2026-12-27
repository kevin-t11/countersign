import { handle, readJson } from "@/server/api";
import { sendText } from "@/server/messages";

export const POST = (request: Request) =>
  handle(request, async ({ db, customerId }) => {
    const { replayed, ...answer } = sendText(db, customerId, await readJson(request), request.headers.get("idempotency-key"));
    return { ...answer, headers: replayed ? { "idempotent-replayed": "true" } : undefined };
  });
