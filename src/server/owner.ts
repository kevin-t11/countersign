import { createHash, timingSafeEqual } from "node:crypto";
import { getConfig } from "./config.ts";

const digest = (value: string) => createHash("sha256").update(value).digest();

/**
 * Whether a request may use the dashboard. The demo is open to everyone. Live
 * mode asks for the password from the settings, through the browser's own prompt.
 */
export function isOwner(authorization: string | null): boolean {
  const live = getConfig();
  if (!live) return process.env.DEMO !== "off";
  const [scheme, encoded = ""] = (authorization ?? "").split(" ");
  if (scheme.toLowerCase() !== "basic") return false;
  const decoded = Buffer.from(encoded, "base64").toString("utf8");
  return timingSafeEqual(digest(decoded.slice(decoded.indexOf(":") + 1)), digest(live.dashboardPassword));
}
