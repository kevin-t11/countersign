import { handle, readJson } from "@/server/api";
import { saveEndpoint } from "@/server/webhooks";

export const PUT = (request: Request) =>
  handle(request, async ({ db }) => ({ body: { success: true, data: saveEndpoint(db, String((await readJson(request)).url ?? "")) } }), { customer: false });
