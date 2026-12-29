import { toE164 } from "./text.ts";

/**
 * Two modes. In the demo nothing leaves this machine. In live mode texts are
 * real and cost money, so the server won't start until it knows who may open
 * the dashboard, who may call the API and which phones may be texted.
 */
export type Live = {
  carrier: "telnyx" | "ready";
  apiKey: string;
  baseUrl: string | null;
  /** Telnyx only: the messaging profile new numbers join, and the key its webhooks are signed with. */
  profileId: string;
  publicKey: string;
  /** Where the carrier can reach this server. Without it, results are fetched by asking instead. */
  publicUrl: string | null;
  dashboardPassword: string;
  ownApiKey: string;
  /** Null means anyone who agreed may be texted. */
  safeList: ReadonlySet<string> | null;
};

type Env = Record<string, string | undefined>;

export function readConfig(env: Env): Live | null {
  const carrier = env.CARRIER?.trim();
  if (!carrier || carrier === "simulator") return null;
  if (carrier !== "telnyx" && carrier !== "ready") throw new Error(`CARRIER is "${carrier}". Use telnyx, ready or simulator.`);

  const problems: string[] = [];
  const need = (name: string, why: string, isGood: (value: string) => boolean = Boolean) => {
    const value = env[name]?.trim() ?? "";
    if (!isGood(value)) problems.push(`${name}: ${why}`);
    return value;
  };

  const apiKey = carrier === "telnyx"
    ? need("TELNYX_API_KEY", "your key from portal.telnyx.com, under API Keys")
    : need("READY_API_KEY", "your key from Ready, under Settings, Developers");
  const profileId = carrier === "telnyx" ? need("TELNYX_PROFILE_ID", "the id of your messaging profile in Telnyx") : "";
  const publicUrl = env.PUBLIC_URL?.trim().replace(/\/+$/, "") || null;
  if (publicUrl && !/^https:\/\//.test(publicUrl)) problems.push("PUBLIC_URL: has to start with https://");
  const publicKey = carrier === "telnyx" && publicUrl
    ? need("TELNYX_PUBLIC_KEY", "needed with PUBLIC_URL, to check that events really come from Telnyx")
    : "";
  const dashboardPassword = need("DASHBOARD_PASSWORD", "at least 12 characters, for opening the dashboard", (value) => value.length >= 12);
  const ownApiKey = need("API_KEY", "at least 24 characters, for calling your API. The demo key is turned off", (value) => value.length >= 24);

  const listed = (env.SAFE_LIST ?? "").split(",").map((item) => item.trim()).filter(Boolean);
  const phones = listed.map(toE164);
  const anyone = env.SEND_TO_ANYONE === "yes";
  if (phones.includes(null)) problems.push(`SAFE_LIST: "${listed[phones.indexOf(null)]}" isn't a US phone number`);
  if (!anyone && phones.length === 0) problems.push("SAFE_LIST: the phones you may text while testing, like +15125550142,+15125550143. Set SEND_TO_ANYONE=yes only when you are ready for real customers");

  if (problems.length > 0) throw new Error(`Real texts are switched on, but the setup isn't finished:\n${problems.map((line) => `  - ${line}`).join("\n")}\n`);
  return {
    carrier, apiKey, profileId, publicKey, publicUrl, dashboardPassword, ownApiKey,
    baseUrl: env.CARRIER_BASE_URL?.trim() || null,
    safeList: anyone ? null : new Set(phones as string[]),
  };
}

let current: Live | null | undefined;
export const getConfig = (): Live | null => (current === undefined ? (current = readConfig(process.env)) : current);
