# Countersign

A texting API for software companies. No text goes out without the record of that person saying yes, and the record can't be quietly changed later.

It's a working prototype. Out of the box a simulated carrier takes the texts, so nobody gets one. [Real texts](#sending-real-texts) need a Telnyx account.

## Run it

You need [Bun](https://bun.sh) 1.4.5 or newer. There is no database to install.

```bash
bun install
```

```bash
bun dev
```

Open http://localhost:3000. The demo data creates itself the first time.

| Command | What it does |
|---|---|
| `bun run test` | 41 tests against a real database file, about a second |
| `bun run load` | Speed of the checks and the worker |
| `bun run load:http` | Speed of the API over HTTP. Run `bun run build` first |
| `bun run typecheck`, `bun run lint` | Types and lint |
| `bun run reset` | New demo data. Stop the server first |

## Where things are

| Path | What's there |
|---|---|
| `src/server/consent.ts` | The consent log, the gate and the hash check. Start here |
| `src/server/messages.ts` | Sending one, sending many, replies and proof |
| `src/server/worker.ts` | Claiming texts, limits per customer, retries and crash recovery |
| `src/server/quiet-hours.ts` | Texting hours by state and time zone |
| `src/server/webhooks.ts` | Signed events, retries and blocking private addresses |
| `src/server/onboarding.ts` | Buying numbers and registering businesses, without paying twice |
| `src/server/config.ts` | Live mode and its safeguards |
| `src/server/providers/` | Telnyx, Ready and the simulator |
| `src/app/v1/` | The API routes. They only read the request and call `src/server` |
| `src/app/dashboard/` | The dashboard |
| `src/components/motion/` | [beUI](https://beui.dev) components, as its installer copied them in. `src/components/ui/` gives them this project's look |

## Decisions worth questioning

**The log is the truth, and `consent_now` is a shortcut.** Every yes and no is a new row in `consent_events`. Two triggers refuse updates and deletes. `consent_now` holds the latest answer for each person and kind, so checking a text is one read.

**The hash chain shows changes. It doesn't prevent them.** Each record holds the hash of the one before it, so an edited or missing row is found. Someone with full control of the database could rewrite the whole chain. Every `POST /v1/consent` answer returns the new hash, so a customer who keeps those can catch that too.

**Consent is checked twice.** Once when the text is accepted, and again in the transaction that hands it to a worker. Someone who replies STOP while their text waits doesn't get it. What's left is the moment between that check and the carrier's own server.

**A yes covers one kind of text.** Agreeing to reminders isn't agreeing to offers.

**An import can't undo a STOP.** It's kept in the history and changes nothing. The person has to opt in again themselves.

**One turn a second for each customer.** The worker takes at most `texts_per_second` texts per customer per turn, and the turn is taken in the database. The limit holds with any number of workers, and one large campaign can't hold up everyone else.

**A crashed send is repeated with the same message id.** The carrier has to treat that id as an idempotency key. Ready does.

**The same Idempotency-Key for a different text is an error.** Replaying the first answer would tell the caller a text was sent that never was.

**SQLite.** It makes this one command to run. The worker's claim takes a write lock for the whole database, which is fine on one machine. On Postgres it would be `for update skip locked`.

## Sending real texts

Real texts cost money and reach real phones, so the server won't start in live mode until every safeguard is set. If something is missing, it tells you what.

1. Open an account at [Telnyx](https://telnyx.com), add a card, and create a messaging profile. Copy its id and an API key.
2. Copy `.env.example` to `.env.local` and fill in the live part. Put your own phone in `SAFE_LIST`.
3. Run `bun dev`, open http://localhost:3000/dashboard and sign in with any user name and your `DASHBOARD_PASSWORD`.
4. Add a customer. On its Setup page, buy a number and register the business.
5. Record consent for your own phone, then send it a text.

**Registration comes from the phone companies, and it takes days.** They block business texts from numbers that aren't registered, and they check the legal name and tax ID (EIN) against IRS records. Until it's approved, a number can only use test mode, which sends the carrier's own test message to the phone you verified with them.

**The safe list is the last check before a phone rings.** While it's set, a text to any other phone stops, whether it came from the dashboard, the API or a list. Remove it with `SEND_TO_ANYONE=yes` when you're ready for real customers.

**Set `PUBLIC_URL` when the app is online.** Telnyx then reports deliveries, replies and registration news as they happen, and each report's signature is checked. Without it, the app asks for results every so often, and replies such as STOP don't reach it. Telnyx still blocks people who opted out.

The connection follows [Telnyx's published specification](https://github.com/team-telnyx/openapi) and is tested against a stand-in server with the same answers. It has not been run with a real account yet. `CARRIER=ready` sends through Ready instead, with numbers and registration done in Ready's own app.

## Settings

| Variable | Default | |
|---|---|---|
| `DATABASE_PATH` | `data/countersign.db`, or `data/live.db` in live mode | Demo and real data never share a file |
| `DEMO` | on | `off` stops the demo data and closes the dashboard |
| `WORKER` | on | `off` when you run `bun run worker` on its own |
| `CARRIER` | simulator | `telnyx` or `ready` switches on real texts |
| `TELNYX_API_KEY`, `TELNYX_PROFILE_ID` | | Needed for `telnyx` |
| `TELNYX_PUBLIC_KEY` | | Needed with `PUBLIC_URL`, to check that reports come from Telnyx |
| `DASHBOARD_PASSWORD`, `API_KEY` | | Needed in live mode. The demo key stops working |
| `SAFE_LIST` | | The only phones that may be texted, until `SEND_TO_ANYONE=yes` |
| `PUBLIC_URL` | | The address Telnyx reports to, starting with https:// |

It needs a host with a disk that stays, such as Railway, Render or Fly. It won't work on Vercel, which has no permanent disk.

## Not done

Email, calls, iMessage and GoHighLevel. Separate logins for each person, reassigned phone numbers, state holidays in quiet hours and billing. This isn't legal advice.
