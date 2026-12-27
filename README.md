# Countersign

A texting API for software companies. No text goes out without the record of that person saying yes, and the record can't be quietly changed later.

It's a working prototype. A simulated carrier takes the texts, so nobody gets one.

## Run it

You need Node 22.18 or newer. There is no database to install.

```bash
npm install
```

```bash
npm run dev
```

Open http://localhost:3000. The demo data creates itself the first time.

| Command | What it does |
|---|---|
| `npm test` | 27 tests against a real database file, about a second |
| `npm run load` | Speed of the checks and the worker |
| `npm run load:http` | Speed of the API over HTTP. Run `npm run build` first |
| `npm run typecheck`, `npm run lint` | Types and lint |
| `npm run reset` | New demo data. Stop the server first |

## Where things are

| Path | What's there |
|---|---|
| `src/server/consent.ts` | The consent log, the gate and the hash check. Start here |
| `src/server/messages.ts` | Sending one, sending many, replies and proof |
| `src/server/worker.ts` | Claiming texts, limits per customer, retries and crash recovery |
| `src/server/quiet-hours.ts` | Texting hours by state and time zone |
| `src/server/webhooks.ts` | Signed events, retries and blocking private addresses |
| `src/server/carriers/` | The simulator, and an adapter that sends through Ready |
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

## Sending through Ready

`src/server/carriers/ready.ts` follows Ready's docs and is tested against a mock server. It has not been run against the live API.

```bash
CARRIER=ready READY_API_KEY=rsms_test_... npm run dev
```

With a live key this sends real texts and costs money.

## Settings

| Variable | Default | |
|---|---|---|
| `DATABASE_PATH` | `data/countersign.db` | |
| `DEMO` | on | `off` stops the demo data and closes the dashboard's actions, because there is no sign-in yet |
| `WORKER` | on | `off` when you run `npm run worker` on its own |
| `CARRIER` | simulator | `ready` sends through Ready |

It needs a host with a disk that stays, such as Railway, Render or Fly. It won't work on Vercel, which has no permanent disk.

## Not done

Sign-in, reassigned phone numbers, state holidays in quiet hours, billing, number purchase and carrier registration. This isn't legal advice.
