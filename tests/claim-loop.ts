/** One worker process for worker.test.ts. Time moves a second per loop so the per-second limit doesn't slow the test. */
import type { Outgoing } from "../src/server/providers/types.ts";
import { one, openDb } from "../src/server/db.ts";
import { claim, dispatch } from "../src/server/worker.ts";

const [path, start] = process.argv.slice(2);
const db = openDb(path);
const sent: Outgoing[] = [];
let now = Number(start);
while (one(db, "select 1 from messages where status in ('queued', 'sending')")) {
  const texts = claim(db, (now += 1_000));
  sent.push(...texts);
  await dispatch(db, { name: "test", send: async (batch) => batch.map(({ id }) => ({ id, outcome: "accepted" })) }, texts);
  await new Promise((resolve) => setTimeout(resolve, 5));
}
process.send!(sent, () => process.exit(0));
