import { handle, readJson } from "@/server/api";
import { setTeamPhone } from "@/server/calls";
import { getCarrier } from "@/server/runtime";

export const POST = (request: Request) =>
  handle(request, async ({ db, customerId }) => {
    const phone = await setTeamPhone(db, getCarrier().onboarding ?? null, customerId, String((await readJson(request)).phone ?? ""));
    return { body: { success: true, data: { phone } } };
  });
