import { connection } from "next/server";
import { getConfig } from "@/server/config";
import { handleTelnyx } from "@/server/carrier-events";
import { isFromTelnyx } from "@/server/providers/telnyx";
import { getCarrier, getDb } from "@/server/runtime";

const MAX_BODY = 200_000;

/** Where Telnyx reports deliveries, replies and registration news. Anything it didn't sign is refused. */
export async function POST(request: Request) {
  await connection();
  const live = getConfig();
  if (live?.carrier !== "telnyx" || !live.publicKey) return new Response("Not found", { status: 404 });
  const body = await request.text();
  if (body.length > MAX_BODY || !isFromTelnyx(live.publicKey, request.headers, body)) return new Response("Bad signature", { status: 403 });
  await handleTelnyx(getDb(), getCarrier(), JSON.parse(body));
  return new Response(null, { status: 200 });
}
