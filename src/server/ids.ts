import { createHash, randomBytes } from "node:crypto";

export const newId = (prefix: string) => `${prefix}_${randomBytes(9).toString("base64url")}`;

export const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

/** JSON with sorted keys, so the same data always gives the same hash. */
export function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value)
      .filter(([, item]) => item !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : 1));
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${stableJson(item)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}
