import { randomUUID } from "node:crypto";
import { connection } from "next/server";
import { one, type Db } from "./db.ts";
import { sha256 } from "./ids.ts";
import { getDb } from "./runtime.ts";
import { ApiError } from "./types.ts";

type Context = { db: Db; request: Request; customerId: string };
type Reply = { status?: number; body: Record<string, unknown>; headers?: Record<string, string> };

const MAX_BODY = 1_000_000;

export async function readJson(request: Request): Promise<Record<string, unknown>> {
  const text = await request.text();
  if (text.length > MAX_BODY) throw new ApiError(413, "body_too_large", "The request is over 1 MB.", "Split it into smaller calls.");
  try {
    const value: unknown = JSON.parse(text);
    if (value && typeof value === "object" && !Array.isArray(value)) return value as Record<string, unknown>;
  } catch {}
  throw new ApiError(400, "invalid_json", "The request body isn't a JSON object.", "Send JSON with a content-type of application/json.");
}

const optional = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim() : null);
export { optional as optionalText };

/** ISO 8601 or Unix milliseconds. */
export function readTime(value: unknown): number | null {
  if (value === undefined || value === null) return null;
  const time = typeof value === "number" ? value : typeof value === "string" ? Date.parse(value) : NaN;
  if (Number.isFinite(time)) return Math.trunc(time);
  throw new ApiError(400, "invalid_time", "That time can't be read.", "Send ISO 8601, like 2026-03-04T14:17:09Z.");
}

/** Checks the key, runs the handler, and turns every refusal into the same shape. */
export async function handle(
  request: Request, work: (context: Context) => Reply | Promise<Reply>, options: { customer?: boolean } = {},
): Promise<Response> {
  await connection();
  const requestId = randomUUID();
  const respond = ({ status = 200, body, headers }: Reply) =>
    Response.json(body, { status, headers: { "x-request-id": requestId, "cache-control": "no-store", ...headers } });
  try {
    const db = getDb();
    const key = request.headers.get("x-api-key") ?? request.headers.get("authorization")?.replace(/^Bearer /i, "");
    if (!key || !one(db, "select 1 from api_keys where hash = ?", sha256(key))) {
      throw new ApiError(401, "invalid_api_key", "The API key is missing or wrong.", "Send it in the X-API-Key header.");
    }
    const customerId = request.headers.get("x-sub-account-id") ?? "";
    if (options.customer !== false && !customerId) {
      throw new ApiError(400, "sub_account_required", "Say which customer this is for.", "Send their id in the X-Sub-Account-Id header.");
    }
    return respond(await work({ db, request, customerId }));
  } catch (error) {
    if (error instanceof ApiError) {
      return respond({ status: error.status, body: { success: false, error: error.message, error_code: error.code, fix: error.fix, ...error.extra } });
    }
    console.error(requestId, error);
    return respond({
      status: 500,
      body: { success: false, error: "Something failed on our side. Nothing was sent.", error_code: "internal_error", fix: "Try again with the same Idempotency-Key.", request_id: requestId },
    });
  }
}
