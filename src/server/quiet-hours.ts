import { areaOf, type Area } from "./areas.ts";

/**
 * Texting hours by state, in the recipient's local time, as [open, close) hours.
 * Follows the table Ready publishes at docs.tryready.com/compliance, without
 * state holidays. Engineering defaults, not legal advice.
 */
type Hours = readonly [open: number, close: number] | null;
type Week = { weekday: Hours; saturday?: Hours; sunday?: Hours };

const FEDERAL: Week = { weekday: [8, 21] };
const BY_STATE: Record<string, Week> = {
  FL: { weekday: [8, 20] },
  OK: { weekday: [8, 20] },
  MD: { weekday: [8, 20] },
  WA: { weekday: [8, 20] },
  MA: { weekday: [8, 20] },
  CT: { weekday: [9, 20] },
  MN: { weekday: [9, 21] },
  KY: { weekday: [10, 21] },
  PA: { weekday: [9, 19], sunday: null },
  MS: { weekday: [8, 20], sunday: null },
  UT: { weekday: [8, 21], sunday: null },
  SD: { weekday: [9, 21], sunday: null },
  LA: { weekday: [8, 20], sunday: null },
  TX: { weekday: [9, 21], sunday: [12, 21] },
  RI: { weekday: [9, 18], saturday: [10, 17], sunday: null },
};

const formats = new Map<string, Intl.DateTimeFormat>();
function localTime(zone: string, at: number): { day: string; hour: number } {
  let format = formats.get(zone);
  if (!format) {
    format = new Intl.DateTimeFormat("en-US", { timeZone: zone, weekday: "short", hour: "numeric", hourCycle: "h23" });
    formats.set(zone, format);
  }
  const parts = format.formatToParts(at);
  return {
    day: parts.find((part) => part.type === "weekday")!.value,
    hour: Number(parts.find((part) => part.type === "hour")!.value),
  };
}

function isOpen(area: Area, at: number): boolean {
  const week = (area.state && BY_STATE[area.state]) || FEDERAL;
  return area.zones.every((zone) => {
    const { day, hour } = localTime(zone, at);
    const hours =
      day === "Sun" && week.sunday !== undefined ? week.sunday
      : day === "Sat" && week.saturday !== undefined ? week.saturday
      : week.weekday;
    return hours !== null && hour >= hours[0] && hour < hours[1];
  });
}

const QUARTER_HOUR = 15 * 60_000;

/** The earliest moment, `at` or later, when this number may be texted. */
export function nextAllowed(phone: string, at: number): number {
  const area = areaOf(phone);
  if (isOpen(area, at)) return at;
  let next = Math.ceil(at / QUARTER_HOUR) * QUARTER_HOUR;
  while (!isOpen(area, next)) next += QUARTER_HOUR;
  return next;
}

/** nextAllowed for a big list: people who share an area code share the answer. */
export function allowedClock(at: number): (phone: string) => number {
  const answers = new Map<string, number>();
  return (phone) => {
    const code = phone.slice(2, 5);
    let answer = answers.get(code);
    if (answer === undefined) answers.set(code, (answer = nextAllowed(phone, at)));
    return answer;
  };
}
