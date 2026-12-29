import { handle, readJson } from "@/server/api";
import { buyNumber, listNumbers, searchNumbers } from "@/server/onboarding";
import type { Onboarding } from "@/server/providers/types";
import { getCarrier } from "@/server/runtime";
import { ApiError } from "@/server/types";

function onboarding(): Onboarding {
  const steps = getCarrier().onboarding;
  if (!steps) throw new ApiError(409, "done_elsewhere", "Numbers are bought in your carrier's own app.", "Add the number on the Setup page once you have it.");
  return steps;
}

/** ?area_code=512 lists numbers for sale. Without it, the customer's own numbers. */
export const GET = (request: Request) =>
  handle(request, async ({ db, customerId }) => {
    const areaCode = new URL(request.url).searchParams.get("area_code");
    if (areaCode !== null) return { body: { success: true, data: await searchNumbers(onboarding(), areaCode) } };
    const numbers = listNumbers(db, customerId).map(({ phone, status, link, reason }) => ({ phone, status, registered: link === "linked", reason }));
    return { body: { success: true, data: numbers } };
  });

export const POST = (request: Request) =>
  handle(request, async ({ db, customerId }) => {
    const phone = String((await readJson(request)).phone ?? "");
    await buyNumber(db, onboarding(), customerId, phone);
    return { status: 202, body: { success: true, data: { phone, status: "pending" } } };
  });
