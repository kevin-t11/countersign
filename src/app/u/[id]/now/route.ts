import { connection } from "next/server";
import { unsubscribe } from "@/server/messages";
import { getDb } from "@/server/runtime";

/** The unsubscribe button inside Gmail and Apple Mail. They post here themselves, and expect a plain 200 (RFC 8058). */
export async function POST(_: Request, { params }: RouteContext<"/u/[id]/now">) {
  await connection();
  unsubscribe(getDb(), { messageId: (await params).id }, "Used the unsubscribe button in their mail app");
  return new Response(null, { status: 200 });
}

/** Opening the link must not unsubscribe anyone, because mail filters open every link. */
export async function GET(request: Request, { params }: RouteContext<"/u/[id]/now">) {
  return Response.redirect(new URL(`/u/${encodeURIComponent((await params).id)}`, request.url), 303);
}
