import { connection } from "next/server";
import { proofJson } from "@/server/proof";
import { getDb } from "@/server/runtime";
import { ApiError } from "@/server/types";

/** The proof as a file. Open while the demo is on, like the rest of the dashboard. */
export async function GET(_: Request, { params }: RouteContext<"/dashboard/[customer]/texts/[id]/proof">) {
  await connection();
  const { customer, id } = await params;
  if (process.env.DEMO === "off") return new Response("Sign-in required", { status: 403 });
  try {
    return new Response(JSON.stringify(proofJson(getDb(), customer, id), null, 2), {
      headers: { "content-type": "application/json", "content-disposition": `attachment; filename="proof-${id.replace(/[^\w-]/g, "")}.json"`, "cache-control": "no-store" },
    });
  } catch (error) {
    if (error instanceof ApiError) return new Response(error.message, { status: error.status });
    throw error;
  }
}
