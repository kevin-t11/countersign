/**
 * A stand-in for api.telnyx.com with the paths, fields and quirks in its
 * published specification: some answers are wrapped in data and the
 * registration ones aren't, a repeated idempotency key replays the first
 * answer, and a campaign reference can be used only once.
 *   node tests/telnyx-mock.ts 4010
 */
import { generateKeyPairSync, sign } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

type Json = Record<string, unknown>;
export type Hit = { method: string; path: string; query: URLSearchParams; headers: Record<string, string>; body: Json };

export function telnyxMock() {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const rawKey = publicKey.export({ format: "der", type: "spki" }).subarray(12).toString("base64");
  const hits: Hit[] = [];
  const state = {
    /** Turned by tests to see what happens on each answer. */
    brand: { status: "OK", identityStatus: "VERIFIED" } as Json,
    campaign: { status: "ACTIVE", campaignStatus: "MNO_PROVISIONED" } as Json,
    link: { assignmentStatus: "ASSIGNED" } as Json,
    message: "delivered",
    fail: null as null | { path: string; status: number; error?: Json; hangUp?: boolean },
    owned: new Map<string, string>(),
    messages: new Map<string, Json>(),
    keys: new Map<string, string>(),
    references: new Set<string>(),
  };
  let count = 0;

  const server: Server = createServer(async (request, response) => {
    let raw = "";
    for await (const chunk of request) raw += chunk;
    const url = new URL(request.url!, "http://mock");
    const path = url.pathname.replace(/^\/v2/, "");
    const body: Json = raw ? JSON.parse(raw) : {};
    const headers = request.headers as Record<string, string>;
    hits.push({ method: request.method!, path, query: url.searchParams, headers, body });
    const answer = (status: number, json: Json) => response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(json));
    const refuse = (status: number, code: string, title: string, detail: string) => answer(status, { errors: [{ code, title, detail }] });

    if (headers.authorization !== "Bearer KEY_TEST") return refuse(401, "10009", "Authentication failed", "Could not understand the provided credentials");
    if (state.fail && path.startsWith(state.fail.path)) {
      if (state.fail.hangUp) return void request.socket.destroy();
      return answer(state.fail.status, { errors: [state.fail.error ?? { code: "10007", title: "Unexpected error", detail: "An unexpected error occured." }] });
    }

    const id = () => `mock-${++count}`;
    const route = `${request.method} ${path}`;
    if (route === "POST /messages") {
      const key = headers["idempotency-key"];
      const messageId = (key && state.keys.get(key)) || id();
      if (key) state.keys.set(key, messageId);
      const message = { id: messageId, record_type: "message", direction: "outbound", from: { phone_number: body.from }, to: [{ phone_number: body.to, status: "queued" }], text: body.text, errors: [] };
      state.messages.set(messageId, message);
      return answer(200, { data: message });
    }
    if (route.startsWith("GET /messages/")) {
      const message = state.messages.get(path.split("/")[2])!;
      return answer(200, { data: { ...message, to: [{ phone_number: (message.to as Json[])[0].phone_number, status: state.message }] } });
    }
    if (route === "GET /available_phone_numbers") {
      const area = url.searchParams.get("filter[national_destination_code]");
      return answer(200, { data: [1, 2].map((n) => ({
        record_type: "available_phone_number", phone_number: `+1${area}555017${n}`,
        region_information: [{ region_type: "rate_center", region_name: "AUSTIN" }, { region_type: "state", region_name: "TX" }],
        cost_information: { upfront_cost: "1.00", monthly_cost: "1.00", currency: "USD" },
      })) });
    }
    if (route === "POST /number_orders") {
      const [{ phone_number: phone }] = body.phone_numbers as { phone_number: string }[];
      state.owned.set(phone, id());
      return answer(200, { data: { id: id(), record_type: "number_order", status: "pending" } });
    }
    if (route === "GET /phone_numbers") {
      const phone = url.searchParams.get("filter[phone_number]")!;
      const owned = state.owned.get(phone);
      return answer(200, { data: owned ? [{ id: owned, record_type: "phone_number", phone_number: phone, status: "active" }] : [], meta: {} });
    }
    if (/^PATCH \/phone_numbers\/[^/]+\/messaging$/.test(route)) return answer(200, { data: { ...body, record_type: "messaging_settings" } });
    if (route === "POST /10dlc/brand") return answer(200, { brandId: id(), status: "REGISTRATION_PENDING", displayName: body.displayName });
    if (route.startsWith("GET /10dlc/brand/")) return answer(200, { brandId: path.split("/")[3], ...state.brand });
    if (route === "POST /10dlc/campaignBuilder") {
      const reference = String(body.referenceId);
      if (state.references.has(reference)) return refuse(400, "10015", "Bad Request", "referenceId has already been used.");
      state.references.add(reference);
      return answer(200, { campaignId: id(), status: "ACTIVE", campaignStatus: "TCR_PENDING" });
    }
    if (route.startsWith("GET /10dlc/campaign/")) return answer(200, { campaignId: path.split("/")[3], ...state.campaign });
    if (route === "POST /10dlc/phone_number_campaigns") return answer(200, { ...body, assignmentStatus: "PENDING_ASSIGNMENT" });
    if (route.startsWith("GET /10dlc/phone_number_campaigns/")) return answer(200, { phoneNumber: decodeURIComponent(path.split("/")[3]), ...state.link });
    return refuse(404, "10005", "Resource not found", "The requested resource or URL could not be found.");
  });

  return {
    state, hits, publicKey: rawKey,
    calls: (method: string, path: string) => hits.filter((hit) => hit.method === method && hit.path === path),
    async listen(port = 0) {
      await new Promise<void>((resolve) => server.listen(port, "127.0.0.1", resolve));
      return `http://127.0.0.1:${(server.address() as AddressInfo).port}/v2`;
    },
    close: () => server.close(),
    /** Signs an event the way Telnyx does: Ed25519 over "timestamp|body". */
    signed(event: Json, at = Date.now()) {
      const body = JSON.stringify(event);
      const timestamp = String(Math.floor(at / 1_000));
      return { body, headers: { "telnyx-timestamp": timestamp, "telnyx-signature-ed25519": sign(null, Buffer.from(`${timestamp}|${body}`), privateKey).toString("base64") } };
    },
  };
}

if (process.argv[1]?.endsWith("telnyx-mock.ts")) {
  const mock = telnyxMock();
  console.log(JSON.stringify({ url: await mock.listen(Number(process.argv[2] ?? 0)), publicKey: mock.publicKey }));
  process.on("message", (message: { sign?: Json; set?: Partial<typeof mock.state> }) => {
    if (message.set) Object.assign(mock.state, message.set);
    process.send?.(message.sign ? mock.signed(message.sign) : mock.hits.map(({ method, path, body }) => ({ method, path, body })));
  });
}
