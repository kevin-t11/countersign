/**
 * Every price on the site comes from here.
 *
 * READY:     published at tryready.com/pricing on 2026-12-29.
 * WHOLESALE: published at telnyx.com/pricing on 2026-12-29, pay as you go.
 *            A call has two halves, the team's phone and the person's, so its minute is paid twice.
 * OURS:      a proposal, set to leave a margin over WHOLESALE. Nobody is charged it today.
 */
export type RateCard = {
  registration: number;
  number: number;
  textOut: number;
  textIn: number;
  email: number;
  callMinute: number;
};

/** Per 28 days, segment, email or minute. Carrier fees included. */
export const READY: RateCard = {
  registration: 25,
  number: 2,
  textOut: 0.0075 + 0.0045,
  textIn: 0.0075 + 0.003,
  email: 39 / 1_000,
  callMinute: 0.025,
};

const MONTH_TO_28_DAYS = (12 * 28) / 365;

export const WHOLESALE: RateCard = {
  registration: 10 * MONTH_TO_28_DAYS,
  number: 1.1 * MONTH_TO_28_DAYS,
  textOut: 0.004 + 0.0038,
  textIn: 0.004 + 0.0035,
  email: 0.3 / 1_000,
  callMinute: 2 * (0.002 + 0.005),
};

export const OURS: RateCard = {
  registration: 15,
  number: 1.5,
  textOut: 0.0095,
  textIn: 0.0085,
  email: 0.5 / 1_000,
  callMinute: 0.02,
};

export type Usage = { customers: number; sent: number; received: number; emails: number; minutes: number };

export function monthlyBill(card: RateCard, usage: Usage): number {
  const each = card.registration + card.number + usage.sent * card.textOut + usage.received * card.textIn + usage.emails * card.email + usage.minutes * card.callMinute;
  return usage.customers * each;
}

export const priceMicros = (segments: number) => Math.round(OURS.textOut * 1_000_000) * segments;

export const EMAIL_MICROS = Math.round(OURS.email * 1_000_000);

/** By the started minute, like Ready. A call nobody answered is free. */
export const callMicros = (talked: number) => Math.round(OURS.callMinute * 1_000_000) * Math.ceil(talked / 60_000);
