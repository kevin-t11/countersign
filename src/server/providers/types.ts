export type Outgoing = { id: string; customer_id: string; to: string; from: string; body: string };

export type Handoff =
  | { id: string; outcome: "accepted"; carrierId?: string }
  | { id: string; outcome: "rejected"; reason: string }
  /** Nothing went out. Safe to try again. */
  | { id: string; outcome: "retry"; reason: string };

export type Final = { status: "delivered" | "failed" | "unconfirmed"; reason: string | null };

/**
 * A carrier must treat a message id as an idempotency key: the worker hands the
 * same id over again after a crash, and the person must still get one text.
 */
export interface Carrier {
  readonly name: string;
  send(texts: Outgoing[]): Promise<Handoff[]>;
  /** What became of a text, or null while it is still on its way. */
  check?(carrierId: string): Promise<Final | null>;
  /** Buying numbers and registering businesses. Absent when that is done in the carrier's own app. */
  readonly onboarding?: Onboarding;
}

export type OnReport = (id: string, status: "delivered" | "failed", reason: string | null) => void;

export type NumberOffer = { phone: string; place: string; upfront: number; monthly: number };

export const VERTICALS = {
  PROFESSIONAL: "Professional services", RETAIL: "Retail", HOSPITALITY: "Restaurants and hotels", HEALTHCARE: "Health care",
  REAL_ESTATE: "Real estate", CONSTRUCTION: "Construction and home repair", TRANSPORTATION: "Cars and transport",
  EDUCATION: "Education", ENTERTAINMENT: "Sports and entertainment", TECHNOLOGY: "Technology", INSURANCE: "Insurance",
  FINANCIAL: "Finance", LEGAL: "Legal", NGO: "Nonprofit",
} as const;

export type Business = {
  legalName: string;
  brandName: string;
  ein: string;
  isNonprofit: boolean;
  vertical: keyof typeof VERTICALS;
  street: string;
  city: string;
  state: string;
  zip: string;
  phone: string;
  email: string;
  website: string;
};

export type Campaign = { reference: string; brandId: string; description: string; optIn: string; samples: [string, string]; help: string; hasLinks: boolean };

/** Where a filing stands. "refused" always says why. */
export type Filing = { state: "waiting" } | { state: "approved" } | { state: "refused"; reason: string };

/** Thrown when the carrier says no to a request, with words a person can act on. */
export class ProviderError extends Error {
  /** True when the request may have gone through even though no answer came back. */
  readonly unknown: boolean;
  constructor(message: string, unknown = false) {
    super(message);
    this.unknown = unknown;
  }
}

export interface Onboarding {
  findNumbers(areaCode: string): Promise<NumberOffer[]>;
  buyNumber(phone: string, reference: string): Promise<void>;
  /** Null while the number isn't on the account yet. */
  getNumber(phone: string): Promise<{ id: string; state: "waiting" | "active" | "failed" } | null>;
  setTestMode(numberId: string, on: boolean): Promise<void>;
  fileBrand(business: Business, reference: string): Promise<string>;
  getBrand(brandId: string): Promise<Filing>;
  fileCampaign(campaign: Campaign): Promise<string>;
  getCampaign(campaignId: string): Promise<Filing>;
  linkNumber(phone: string, campaignId: string): Promise<void>;
  getLink(phone: string): Promise<Filing>;
}
