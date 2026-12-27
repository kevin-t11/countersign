import { handle } from "@/server/api";
import { proofJson } from "@/server/proof";

export const GET = (request: Request, { params }: RouteContext<"/v1/messages/[id]/proof">) =>
  handle(request, async ({ db, customerId }) => ({ body: { success: true, data: proofJson(db, customerId, (await params).id) } }));
