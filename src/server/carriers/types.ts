export type Outgoing = { id: string; customer_id: string; to: string; from: string; body: string };

export type Handoff =
  | { id: string; outcome: "accepted" }
  | { id: string; outcome: "rejected"; reason: string }
  /** Nothing went out. Safe to try again. */
  | { id: string; outcome: "retry"; reason: string };

/**
 * A carrier must treat a message id as an idempotency key: the worker hands the
 * same id over again after a crash, and the person must still get one text.
 */
export interface Carrier {
  readonly name: string;
  send(texts: Outgoing[]): Promise<Handoff[]>;
}

export type OnReport = (id: string, status: "delivered" | "failed", reason: string | null) => void;
