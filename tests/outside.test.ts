import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { after, test } from "node:test";
import { ready } from "../src/server/providers/ready.ts";
import { all, one } from "../src/server/db.ts";
import { receiveText } from "../src/server/messages.ts";
import { ApiError } from "../src/server/types.ts";
import { deliverDue, isPrivate, saveEndpoint, sign, type WebhookEvent } from "../src/server/webhooks.ts";
import { NOON, person, SALON_NUMBER, setup } from "./helpers.ts";

type Hit = { headers: IncomingMessage["headers"]; body: string };
const servers: Server[] = [];
after(() => servers.forEach((server) => server.close()));

async function serve(answer: (hit: Hit, response: ServerResponse) => void) {
  const hits: Hit[] = [];
  const server = createServer(async (request, response) => {
    let body = "";
    for await (const chunk of request) body += chunk;
    const hit = { headers: request.headers, body };
    hits.push(hit);
    answer(hit, response);
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { hits, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
}

test("webhooks are signed, retried on a 500, and keep their event id", async () => {
  process.env.ALLOW_LOCAL_WEBHOOKS = "1";
  let healthy = false;
  const { hits, url } = await serve((_, response) => response.writeHead(healthy ? 200 : 500).end());
  const { db } = setup();
  const { secret } = saveEndpoint(db, `${url}/hook`, NOON);
  receiveText(db, { from: person(1), to: SALON_NUMBER, body: "STOP" }, NOON);

  await deliverDue(db, NOON);
  assert.equal(hits.length, 2);
  assert.equal(await deliverDue(db, NOON + 30_000), 0);
  healthy = true;
  await deliverDue(db, NOON + 61_000);
  assert.equal(hits.length, 4);
  assert.ok(all<WebhookEvent>(db, "select * from webhook_events").every((event) => event.status === "delivered" && event.attempts === 2));

  assert.equal(new Set(hits.map((hit) => hit.headers["countersign-event-id"])).size, 2);
  const [{ headers, body }] = hits;
  const signature = String(headers["countersign-signature"]);
  assert.equal(sign(secret, Number(signature.match(/^t=(\d+)/)![1]), body), signature);
  assert.equal(JSON.parse(body).event, "contact_opted_out");
  delete process.env.ALLOW_LOCAL_WEBHOOKS;
});

test("webhooks can't be pointed at a private network", async () => {
  const { db } = setup();
  for (const url of ["http://example.com/hook", "https://127.0.0.1/hook", "https://169.254.169.254/latest", "https://[::1]/hook", "nonsense"]) {
    assert.throws(() => saveEndpoint(db, url), (error: ApiError) => error.code === "invalid_webhook_url", url);
  }
  assert.ok(["10.1.2.3", "192.168.0.4", "100.64.0.1", "::ffff:127.0.0.1", "fd00::1"].every(isPrivate));
  assert.ok(["93.184.216.34", "2606:4700::1111"].every((address) => !isPrivate(address)));

  // A public name that answers with a private address is caught when it connects.
  saveEndpoint(db, "https://localhost/hook", NOON);
  receiveText(db, { from: person(1), to: SALON_NUMBER, body: "hi" }, NOON);
  await deliverDue(db, NOON);
  assert.equal(one<WebhookEvent>(db, "select * from webhook_events")!.last_response, "private_address");
});

test("the Ready adapter sends what Ready's docs ask for and reads its answers", async () => {
  const { hits, url } = await serve(({ body }, response) => {
    const { to } = JSON.parse(body);
    const [status, answer] = to.endsWith("1") ? [200, { success: true, data: { message_id: "1790", status: "queued" } }]
      : to.endsWith("2") ? [422, { success: false, error_code: "landline_no_sms", retry: "no" }]
      : [503, { success: false, error_code: "provider_busy", retry: "same_key" }];
    response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(answer));
  });
  const carrier = ready({ apiKey: "rsms_test_x", baseUrl: url, subAccountFor: () => "4812" });
  const text = (n: number) => ({ id: `msg_${n}`, customer_id: "bella-salon", channel: "text" as const, subject: null, to: person(n), from: SALON_NUMBER, body: "Hello" });
  assert.deepEqual(await carrier.send([text(1), text(2), text(3)]), [
    { id: "msg_1", outcome: "accepted", carrierId: "1790" },
    { id: "msg_2", outcome: "rejected", reason: "landline_no_sms" },
    { id: "msg_3", outcome: "retry", reason: "provider_busy" },
  ]);
  const first = hits.find((hit) => hit.headers["idempotency-key"] === "msg_1")!;
  assert.equal(first.headers["x-api-key"], "rsms_test_x");
  assert.equal(first.headers["x-sub-account-id"], "4812");
  assert.deepEqual(JSON.parse(first.body), { to: person(1), from: SALON_NUMBER, body: "Hello", consent_attested: true });
});
