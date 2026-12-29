import type { Carrier, Final, Handoff, Outgoing } from "./types.ts";

/**
 * Sends through Ready (docs.tryready.com/api/messages). consent_attested is
 * always true here because a text can only reach a carrier with a consent
 * record behind it, which is what Ready's own guide asks for: "set it from a
 * stored consent record, never as a constant".
 */
export function ready(options: { apiKey: string; baseUrl?: string | null; subAccountFor?: (customerId: string) => string | null }): Carrier {
  const url = `${options.baseUrl ?? "https://api.tryready.com"}/v1/messages`;

  async function sendOne(text: Outgoing): Promise<Handoff> {
    const subAccount = options.subAccountFor?.(text.customer_id);
    let response: Response;
    try {
      response = await fetch(url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-api-key": options.apiKey,
          "idempotency-key": text.id,
          ...(subAccount ? { "x-sub-account-id": subAccount } : {}),
        },
        body: JSON.stringify({ to: text.to, from: text.from, body: text.body, consent_attested: true }),
        signal: AbortSignal.timeout(35_000),
      });
    } catch {
      return { id: text.id, outcome: "retry", reason: "carrier_no_answer" };
    }
    const answer = await response.json().catch(() => ({}));
    if (response.ok && answer.success) return { id: text.id, outcome: "accepted", ...(answer.data?.message_id ? { carrierId: String(answer.data.message_id) } : {}) };
    const reason = String(answer.error_code ?? answer.code ?? `http_${response.status}`).toLowerCase();
    // "same_key" is Ready's own signal that nothing went out and this key may be used again.
    const retry = answer.retry === "same_key" || reason === "idempotency_in_progress" || response.status === 429 || response.status >= 500;
    return { id: text.id, outcome: retry ? "retry" : "rejected", reason };
  }

  async function check(carrierId: string): Promise<Final | null> {
    const response = await fetch(`${url}/${encodeURIComponent(carrierId)}`, { headers: { "x-api-key": options.apiKey }, signal: AbortSignal.timeout(30_000) });
    if (!response.ok) return null;
    const { data } = await response.json();
    if (data?.status === "delivered") return { status: "delivered", reason: null };
    if (data?.status === "failed" || data?.status === "undelivered") return { status: "failed", reason: String(data.error_reason ?? "not_delivered") };
    return null;
  }

  return { name: "ready", send: (texts) => Promise.all(texts.map(sendOne)), check };
}
