import { handle, readJson } from "@/server/api";
import { addCustomer, getRegistration, listNumbers } from "@/server/onboarding";
import { listCustomers } from "@/server/queries";

export const GET = (request: Request) =>
  handle(request, ({ db }) => ({
    body: {
      success: true,
      data: listCustomers(db).map(({ id, name }) => ({
        id, name, registration: getRegistration(db, id)?.stage ?? "not_started",
        numbers: listNumbers(db, id).map(({ phone, status, link }) => ({ phone, status, registered: link === "linked" })),
      })),
    },
  }), { customer: false });

export const POST = (request: Request) =>
  handle(request, async ({ db }) => {
    const { id, name } = addCustomer(db, String((await readJson(request)).company_name ?? ""));
    return { status: 201, body: { success: true, data: { id, name } } };
  }, { customer: false });
