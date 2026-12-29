import { toContact } from "./text.ts";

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
  /** Telnyx only: the voice app calls are placed with. Null leaves calling off. */
  callAppId: string | null;
  dashboardPassword: string;
  ownApiKey: string;
  /** The phones and inboxes that may be reached. Null means anyone who agreed. */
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
  const contacts = listed.map(toContact);
  const anyone = env.SEND_TO_ANYONE === "yes";
  if (contacts.includes(null)) problems.push(`SAFE_LIST: "${listed[contacts.indexOf(null)]}" isn't a US phone number or an email address`);
  if (!anyone && contacts.length === 0) problems.push("SAFE_LIST: the phones and inboxes you may reach while testing, like +15125550142,you@example.com. Set SEND_TO_ANYONE=yes only when you are ready for real customers");

  if (problems.length > 0) throw new Error(`Real texts are switched on, but the setup isn't finished:\n${problems.map((line) => `  - ${line}`).join("\n")}\n`);
  return {
    carrier, apiKey, profileId, publicKey, publicUrl, dashboardPassword, ownApiKey,
    callAppId: env.TELNYX_CALL_APP_ID?.trim() || null,
    baseUrl: env.CARRIER_BASE_URL?.trim() || null,
    safeList: anyone ? null : new Set(contacts as string[]),
  };
}

let current: Live | null | undefined;
export const getConfig = (): Live | null => (current === undefined ? (current = readConfig(process.env)) : current);

/** The address links in emails start with. The demo runs on this machine, so its links do too. */
export const publicUrl = () => getConfig()?.publicUrl ?? (process.env.PUBLIC_URL?.trim().replace(/\/+$/, "") || `http://localhost:${process.env.PORT ?? 3000}`);
