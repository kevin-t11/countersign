# Countersign

A texting, email and calling API for software companies. No text or email goes out without the record of that person saying yes, and the record can't be quietly changed later.

It's a working prototype. Out of the box a simulated carrier takes everything, so nobody is texted, emailed or called. [The real thing](#sending-real-texts) needs a Telnyx account.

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
| `bun run test` | 64 tests against a real database file, about a second |
| `bun run load` | Speed of the checks and the worker |
| `bun run load:http` | Speed of the API over HTTP. Run `bun run build` first |
| `bun run typecheck`, `bun run lint` | Types and lint |
| `bun run reset` | New demo data. Stop the server first |

## Where things are

| Path | What's there |
|---|---|
| `src/server/consent.ts` | The consent log, the gate and the hash check. Start here |
| `src/server/messages.ts` | Sending one, sending many, replies and proof |
| `src/server/calls.ts` | One call from start to end: the team's phone, press 1, the person's phone |
| `src/server/email.ts` | Proving that a domain belongs to the business |
| `src/server/worker.ts` | Claiming texts and emails, limits per customer, retries and crash recovery |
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

**The sentence has to name the way you reach people.** A yes to texts isn't a yes to email, so an address is only accepted with wording that mentions email. A sales call needs wording that mentions calls. That's checked in the saved sentence itself.

**Calling a customer about their own visit needs no form, but a no still counts.** It's a person ringing a person. Anyone who opted out isn't called, and that's checked again after the team picks up, just before the other phone rings.

**Press 1 to connect.** Without it, a team member's voicemail would answer and a customer would be put through to it.

**Unsubscribing goes into the same log.** Telnyx has its own unsubscribe list, but it covers the whole account, so leaving one business's emails would block every other customer's too. It's switched off, and the link and the mail app's button both lead here. Opening the link does nothing until the button is pressed, because mail filters open every link.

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

## Email and calls

Both use the same Telnyx account, and both need `PUBLIC_URL`: every email has an unsubscribe link that must open, and a call is steered by Telnyx's events. The safe list covers them too, so add your own inbox and phone to it.

**Email.** On the Setup page, enter an address at the business's own website. The page then shows a few DNS records to add where that domain is managed. Once they're found, emails can go out. New domains start with a low daily limit at Telnyx, and it rises with use.

**Calls.** In Telnyx, create a Voice API application with an outbound voice profile and put its id in `TELNYX_CALL_APP_ID`. On the Setup page, enter the team's phone. It rings first on every call you start, and it rings when someone calls the business's number. Calls aren't recorded.

All of this follows [Telnyx's published specification](https://github.com/team-telnyx/openapi) and is tested against a stand-in server with the same answers. It has not been run with a real account yet. `CARRIER=ready` sends texts through Ready instead. Numbers, registration, email and calls are then done in Ready's own app.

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
| `TELNYX_CALL_APP_ID` | | Switches on calls. Needs `PUBLIC_URL` |
| `SAFE_LIST` | | The only phones and inboxes that can be reached, until `SEND_TO_ANYONE=yes` |
| `PUBLIC_URL` | | The address Telnyx reports to, starting with https:// |

It needs a host with a disk that stays, such as Railway, Render or Fly. It won't work on Vercel, which has no permanent disk.

## Not done

iMessage and GoHighLevel. Sending one email to a whole list, answering emails here, call recording and a call button in the browser. Separate logins for each person, reassigned phone numbers, state holidays in quiet hours and billing. This isn't legal advice.
