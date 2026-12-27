import { areaOf } from "../server/areas.ts";

/** "+15125550142" becomes "(512) 555-0142". */
export const formatPhone = (phone: string) => `(${phone.slice(2, 5)}) ${phone.slice(5, 8)}-${phone.slice(8)}`;

export const zoneOf = (phone: string) => areaOf(phone).zones[0];

const formats = new Map<string, Intl.DateTimeFormat>();
function format(name: string, zone: string, options: Intl.DateTimeFormatOptions, time: number) {
  const key = `${name} ${zone}`;
  let formatter = formats.get(key);
  if (!formatter) formats.set(key, (formatter = new Intl.DateTimeFormat("en-US", { timeZone: zone, ...options })));
  return formatter.format(time);
}

/** Mar 4, 2:17 PM */
export const shortTime = (time: number, zone: string) =>
  format("short", zone, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }, time);

/** Mar 4, 2026 */
export const day = (time: number, zone: string) => format("day", zone, { month: "short", day: "numeric", year: "numeric" }, time);

/** March 4, 2026 at 2:17 PM CST */
export const fullTime = (time: number, zone: string) =>
  format("full", zone, { month: "long", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" }, time);

/** Thursday at 9:00 AM */
export const weekdayTime = (time: number, zone: string) =>
  `${format("weekday", zone, { weekday: "long" }, time)} at ${format("clock", zone, { hour: "numeric", minute: "2-digit" }, time)}`;

const number = new Intl.NumberFormat("en-US");
export const count = (value: number) => number.format(value);

const dollars = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const wholeDollars = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
export const money = (value: number) => (value >= 1_000 ? wholeDollars : dollars).format(value);

const smallDollars = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 4 });
export const perText = (value: number) => smallDollars.format(value);
