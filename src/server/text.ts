/** "(512) 555-0142" and "512 555 0142" both become "+15125550142". Null when it isn't a US number. */
export function toE164(input: unknown): string | null {
  if (typeof input !== "string" || input.includes("@")) return null;
  const digits = input.replace(/\D/g, "");
  const national = digits.length === 11 && digits[0] === "1" ? digits.slice(1) : digits;
  return /^[2-9]\d{2}[2-9]\d{6}$/.test(national) ? `+1${national}` : null;
}

/** Lower case, so one inbox always means one record. Null when it isn't an email address. */
export function toEmail(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const email = input.trim().toLowerCase();
  return email.length <= 254 && /^[^\s@<>"(),:;\\[\]]{1,64}@([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(email) ? email : null;
}

/** However a person is reached: a phone number or an email address. */
export const toContact = (input: unknown): string | null => toE164(input) ?? toEmail(input);
export const isEmail = (contact: string) => contact.includes("@");

const ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" };
const escapeHtml = (text: string) => text.replace(/[&<>"]/g, (char) => ESCAPES[char]);

/** The same words as the plain text, with links that can be clicked. */
export function emailHtml(body: string): string {
  const html = body.split(/(https?:\/\/[^\s<>"]*[^\s<>".,;:!?)])/).map((part, index) =>
    index % 2 === 1 ? `<a href="${escapeHtml(part)}">${escapeHtml(part)}</a>` : escapeHtml(part).replaceAll("\n", "<br>"),
  ).join("");
  return `<!doctype html><html><body style="font:16px/1.5 sans-serif;color:#1a1f2b">${html}</body></html>`;
}

const GSM = new Set(
  "@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !\"#¤%&'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà",
);
const GSM_DOUBLE = new Set("^{}\\[~]|€");

/** How many segments a carrier bills for this text. One emoji moves it from 160 characters to 70. */
export function countSegments(body: string): number {
  let units = 0;
  for (const char of body) {
    if (GSM.has(char)) units += 1;
    else if (GSM_DOUBLE.has(char)) units += 2;
    else return body.length <= 70 ? 1 : Math.ceil(body.length / 67);
  }
  return units <= 160 ? 1 : Math.ceil(units / 153);
}

const STOP_WORDS = new Set([
  "stop", "stopall", "stop all", "unsubscribe", "unsub", "cancel", "end", "quit",
  "optout", "opt out", "opt-out", "remove", "revoke",
]);

export const isStop = (body: string) =>
  STOP_WORDS.has(body.trim().toLowerCase().replace(/[.!]+$/, ""));

export const STOP_LINE = "Reply STOP to opt out.";
export const withStopLine = (body: string) => (/\bstop\b/i.test(body) ? body : `${body.trimEnd()} ${STOP_LINE}`);
