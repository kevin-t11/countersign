/**
 * The same question as load-test.ts, asked over HTTP. Starts its own server on
 * port 3199 with a throwaway database, so run `bun run build` first.
 *   bun run load:http
 */
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const PORT = "3199";
const base = `http://localhost:${PORT}`;
const headers = { "x-api-key": "cs_test_try_me", "x-sub-account-id": "bella-salon", "content-type": "application/json" };
const folder = mkdtempSync(join(tmpdir(), "countersign-http-"));
const server = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-p", PORT], {
  env: { ...process.env, CARRIER: "simulator", WORKER: "off", DATABASE_PATH: join(folder, "load.db") }, stdio: "ignore",
});

const post = (path: string, body: unknown, extra: Record<string, string> = {}) =>
  fetch(base + path, { method: "POST", headers: { ...headers, ...extra }, body: JSON.stringify(body) });

async function measure(name: string, calls: number, textsPerCall: number, atOnce: number, call: (n: number) => Promise<Response>) {
  let next = 0;
  let failed = 0;
  const start = performance.now();
  await Promise.all(Array.from({ length: atOnce }, async () => {
    while (next < calls) {
      const response = await call(next++);
      if (!response.ok) failed += 1;
      await response.arrayBuffer();
    }
  }));
  const rate = Math.round((calls * textsPerCall) / ((performance.now() - start) / 1_000));
  console.log(`${name.padEnd(28)} ${rate.toLocaleString("en-US").padStart(8)} a second${failed ? `, ${failed} failed` : ""}`);
}

try {
  for (let tries = 0; tries < 50; tries += 1) {
    if (await fetch(base).then(() => true, () => false)) break;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  const people = Array.from({ length: 1_000 }, (_, n) => `+1512200${String(n).padStart(4, "0")}`);
  await measure("Consent records, one a call", 1_000, 1, 20, (n) => post("/v1/consent", {
    phone: people[n], kind: "reminders", source: "web_form", ip: "203.0.113.7", page_url: "https://example.com/book",
    wording: "I agree to get reminders by text. Reply STOP to opt out.",
  }));
  await measure("Texts, one a call", 3_000, 1, 32, (n) => post("/v1/messages", { to: people[n % 1_000], kind: "reminders", body: "Hello" }, { "idempotency-key": `key-${n}` }));
  await measure("Texts, 1,000 a call", 60, 1_000, 4, () => post("/v1/messages/bulk", { recipients: people, kind: "reminders", body: "Hello" }));
} finally {
  server.kill();
  rmSync(folder, { recursive: true, force: true });
}
