import { NextResponse, type NextRequest } from "next/server";
import { isOwner } from "./server/owner.ts";

/** Keeps the dashboard closed in live mode. Its actions check again on their own. */
export function proxy(request: NextRequest) {
  if (isOwner(request.headers.get("authorization"))) return NextResponse.next();
  return new NextResponse("Sign in with any user name and your dashboard password.", {
    status: 401, headers: { "www-authenticate": 'Basic realm="Countersign", charset="UTF-8"', "cache-control": "no-store" },
  });
}

export const config = { matcher: ["/dashboard", "/dashboard/:path*"] };
