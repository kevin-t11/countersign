import { handle, readJson } from "@/server/api";
import { sendBulk } from "@/server/messages";

export const POST = (request: Request) =>
  handle(request, async ({ db, customerId }) => sendBulk(db, customerId, await readJson(request)));
