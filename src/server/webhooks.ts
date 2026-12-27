import { createHmac, randomBytes } from "node:crypto";
import { lookup, type LookupAddress } from "node:dns";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { BlockList, isIP, type LookupFunction } from "node:net";
import { all, one, run, tx, type Db } from "./db.ts";
import { newId } from "./ids.ts";
import { ApiError } from "./types.ts";

export type WebhookEvent = {
  id: string;
  event: string;
  payload: string;
  status: "pending" | "delivered" | "failed";
  attempts: number;
  next_attempt_at: number;
  last_response: string | null;
  created_at: number;
};

const MINUTE = 60_000;
const RETRY_AFTER = [1, 5, 15, 40, 120, 360, 720, 1440].map((minutes) => minutes * MINUTE);
const TIMEOUT = 5_000;

/**
 * Queues an event in the same transaction as the change it describes, so a
 * crash can't leave a change nobody hears about or an event for a change that
 * was rolled back. Does nothing until a URL is saved.
 */
export function emit(db: Db, event: string, data: Record<string, unknown>, now: number) {
  if (!one(db, "select 1 from webhook_endpoint")) return;
  const id = newId("evt");
  run(
    db, "insert into webhook_events (id, event, payload, status, next_attempt_at, created_at) values (?, ?, ?, 'pending', ?, ?)",
    id, event, JSON.stringify({ id, event, timestamp: new Date(now).toISOString(), data }), now, now,
  );
}

export const sign = (secret: string, timestamp: number, body: string) =>
  `t=${timestamp},v1=${createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex")}`;

const PRIVATE = new BlockList();
for (const [address, prefix] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12],
  ["192.0.0.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["224.0.0.0", 4], ["240.0.0.0", 4],
] as const) PRIVATE.addSubnet(address, prefix, "ipv4");
for (const [address, prefix] of [["::", 128], ["::1", 128], ["fc00::", 7], ["fe80::", 10], ["ff00::", 8], ["64:ff9b::", 96]] as const) {
  PRIVATE.addSubnet(address, prefix, "ipv6");
}

export const isPrivate = (address: string) => PRIVATE.check(address, isIP(address) === 6 ? "ipv6" : "ipv4");

/** Checked when the connection is made, not before, so a DNS answer can't change in between. */
const publicOnly: LookupFunction = (hostname, options, done) => {
  lookup(hostname, { ...options, all: true }, (error, found) => {
    const addresses = found as LookupAddress[] | undefined;
    const failure = error ?? (!addresses?.length || addresses.some((item) => isPrivate(item.address)) ? new Error("private_address") : null);
    if (failure) return done(failure, "", 4);
    if (options.all) return done(null, addresses!);
    done(null, addresses![0].address, addresses![0].family);
  });
};

const allowLocal = () => process.env.ALLOW_LOCAL_WEBHOOKS === "1";

export function saveEndpoint(db: Db, input: string, now = Date.now()): { url: string; secret: string } {
  const url = URL.canParse(input) ? new URL(input) : null;
  const host = url?.hostname.replace(/^\[|\]$/g, "") ?? "";
  if (!url || (url.protocol !== "https:" && !allowLocal()) || (isIP(host) && isPrivate(host) && !allowLocal()) || url.username) {
    throw new ApiError(400, "invalid_webhook_url", "That webhook URL can't be used.", "Use a public https URL.");
  }
  const secret = `whsec_${randomBytes(24).toString("base64url")}`;
  run(
    db, `insert into webhook_endpoint (id, url, secret, created_at) values (1, ?, ?, ?)
         on conflict (id) do update set url = excluded.url, secret = excluded.secret, created_at = excluded.created_at`,
    url.href, secret, now,
  );
  return { url: url.href, secret };
}

function post(url: string, secret: string, event: WebhookEvent): Promise<{ status: number }> {
  const target = new URL(url);
  const body = event.payload;
  return new Promise((resolve, reject) => {
    const send = target.protocol === "https:" ? httpsRequest : httpRequest;
    const request = send(target, {
      method: "POST",
      timeout: TIMEOUT,
      signal: AbortSignal.timeout(TIMEOUT),
      ...(allowLocal() ? {} : { lookup: publicOnly }),
      headers: {
        "content-type": "application/json",
        "content-length": Buffer.byteLength(body),
        "countersign-event-id": event.id,
        "countersign-signature": sign(secret, Math.floor(Date.now() / 1000), body),
      },
    }, (response) => {
      response.resume();
      resolve({ status: response.statusCode ?? 0 });
    });
    request.on("error", reject);
    request.end(body);
  });
}

/** Sends what is due. Each try pushes the next one back first, so two workers never send the same try. */
export async function deliverDue(db: Db, now = Date.now(), limit = 50): Promise<number> {
  const endpoint = one<{ url: string; secret: string }>(db, "select url, secret from webhook_endpoint");
  if (!endpoint) return 0;
  if (!one(db, "select 1 from webhook_events where status = 'pending' and next_attempt_at <= ? limit 1", now)) return 0;
  const due = tx(db, () => {
    const events = all<WebhookEvent>(
      db, "select * from webhook_events where status = 'pending' and next_attempt_at <= ? order by next_attempt_at limit ?", now, limit,
    );
    for (const event of events) {
      run(
        db, "update webhook_events set attempts = attempts + 1, next_attempt_at = ? where id = ?",
        now + (RETRY_AFTER[event.attempts] ?? MINUTE), event.id,
      );
    }
    return events;
  });
  await Promise.all(due.map(async (event) => {
    let answer: string;
    let status: WebhookEvent["status"];
    try {
      const response = await post(endpoint.url, endpoint.secret, event);
      answer = String(response.status);
      const retry = response.status >= 500 || response.status === 408 || response.status === 429;
      status = response.status >= 200 && response.status < 300 ? "delivered" : retry ? "pending" : "failed";
    } catch (error) {
      answer = error instanceof Error ? error.message : "no_answer";
      status = "pending";
    }
    if (status === "pending" && event.attempts + 1 > RETRY_AFTER.length) status = "failed";
    run(db, "update webhook_events set status = ?, last_response = ? where id = ?", status, answer.slice(0, 120), event.id);
  }));
  return due.length;
}
