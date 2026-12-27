/**
 * Every price on the site comes from here.
 *
 * READY:     published at tryready.com/pricing on 2026-12-26.
 * WHOLESALE: published at telnyx.com/pricing on 2026-12-26, pay as you go.
 * OURS:      a proposal, set to leave a margin over WHOLESALE. Nobody is charged it today.
 */
export type RateCard = {
  registration: number;
  number: number;
  textOut: number;
  textIn: number;
};

/** All per 28 days or per segment, carrier fees included. */
export const READY: RateCard = {
  registration: 25,
  number: 2,
  textOut: 0.0075 + 0.0045,
  textIn: 0.0075 + 0.003,
};

const MONTH_TO_28_DAYS = (12 * 28) / 365;

export const WHOLESALE: RateCard = {
  registration: 10 * MONTH_TO_28_DAYS,
  number: 1.1 * MONTH_TO_28_DAYS,
  textOut: 0.004 + 0.0038,
  textIn: 0.004 + 0.0035,
};

export const OURS: RateCard = {
  registration: 15,
  number: 1.5,
  textOut: 0.0095,
  textIn: 0.0085,
};

export function monthlyBill(card: RateCard, usage: { customers: number; sent: number; received: number }): number {
  const each = card.registration + card.number + usage.sent * card.textOut + usage.received * card.textIn;
  return usage.customers * each;
}

export const priceMicros = (segments: number) => Math.round(OURS.textOut * 1_000_000) * segments;
