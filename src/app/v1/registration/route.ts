import { handle, readJson } from "@/server/api";
import { getRegistration, register } from "@/server/onboarding";
import { getCustomer } from "@/server/messages";
import { getCarrier } from "@/server/runtime";
import { ApiError } from "@/server/types";

export const GET = (request: Request) =>
  handle(request, ({ db, customerId }) => {
    getCustomer(db, customerId);
    const registration = getRegistration(db, customerId);
    return { body: { success: true, data: { stage: registration?.stage ?? "not_started", reason: registration?.reason ?? null } } };
  });

export const POST = (request: Request) =>
  handle(request, async ({ db, customerId }) => {
    const { samples, ...business } = await readJson(request);
    const steps = getCarrier().onboarding;
    if (!steps) throw new ApiError(409, "done_elsewhere", "Registration is done in your carrier's own app.", "");
    if (!Array.isArray(samples)) throw new ApiError(400, "samples_incomplete", "samples needs two example texts.", "Send samples as a list of two texts.");
    await register(db, steps, customerId, {
      business: Object.fromEntries(Object.entries(business).map(([key, value]) => [key, String(value)])), samples: samples.map(String),
    });
    return { status: 202, body: { success: true, data: { stage: "brand" } } };
  });
