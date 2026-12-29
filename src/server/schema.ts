/**
 * The whole schema. Times are Unix milliseconds. Money is millionths of a dollar.
 *
 * consent_events is the source of truth and can only be added to: the two
 * triggers refuse UPDATE and DELETE, and every row carries the hash of the row
 * before it, so a change made around the triggers still shows up in verifyLog.
 * consent_now is a lookup table built from it, so checking a text is one read.
 */
export const SCHEMA = `
create table if not exists customers (
  id text primary key,
  name text not null,
  -- The number texts go out from. Null until the customer has one.
  from_number text,
  texts_per_second integer not null default 10,
  next_claim_at integer not null default 0,
  created_at integer not null
) strict;

create table if not exists api_keys (
  hash text primary key,
  hint text not null,
  created_at integer not null
) strict;

create table if not exists wordings (
  id text primary key,
  customer_id text not null references customers(id),
  kind text not null check (kind in ('reminders', 'marketing')),
  version integer not null,
  body text not null,
  created_at integer not null,
  unique (customer_id, kind, version)
) strict;

create table if not exists consent_events (
  seq integer primary key autoincrement,
  id text not null unique,
  customer_id text not null references customers(id),
  phone text not null,
  kind text not null check (kind in ('reminders', 'marketing', 'all')),
  action text not null check (action in ('granted', 'revoked')),
  source text not null check (source in ('web_form', 'keyword', 'paper', 'import', 'reply', 'request')),
  wording_id text references wordings(id),
  wording text,
  page_url text,
  ip text,
  user_agent text,
  note text,
  happened_at integer not null,
  recorded_at integer not null,
  prev_hash text not null,
  hash text not null
) strict;
create index if not exists consent_events_person on consent_events (customer_id, phone, seq);
create index if not exists consent_events_chain on consent_events (customer_id, seq);

create trigger if not exists consent_events_no_update before update on consent_events
begin select raise(abort, 'consent_events is append-only'); end;
create trigger if not exists consent_events_no_delete before delete on consent_events
begin select raise(abort, 'consent_events is append-only'); end;

create trigger if not exists wordings_no_update before update on wordings
begin select raise(abort, 'wordings is append-only'); end;
create trigger if not exists wordings_no_delete before delete on wordings
begin select raise(abort, 'wordings is append-only'); end;

create table if not exists consent_now (
  customer_id text not null,
  phone text not null,
  kind text not null,
  granted integer not null,
  event_id text not null,
  since integer not null,
  primary key (customer_id, phone, kind)
) strict, without rowid;

create table if not exists messages (
  id text primary key,
  customer_id text not null references customers(id),
  to_number text not null,
  from_number text not null,
  kind text not null,
  body text not null,
  sent_body text not null,
  segments integer not null,
  status text not null check (status in ('queued', 'sending', 'sent', 'delivered', 'failed', 'refused')),
  reason text,
  consent_event_id text references consent_events(id),
  carrier_id text,
  check_at integer,
  send_after integer not null,
  held integer not null default 0,
  attempts integer not null default 0,
  lease_until integer,
  price_micros integer not null default 0,
  created_at integer not null,
  sent_at integer,
  finished_at integer
) strict;
create index if not exists messages_due on messages (customer_id, send_after) where status = 'queued';
create index if not exists messages_leased on messages (lease_until) where status = 'sending';
create index if not exists messages_recent on messages (customer_id, created_at desc);
create index if not exists messages_consent on messages (consent_event_id);
create index if not exists messages_carrier on messages (carrier_id) where carrier_id is not null;
create index if not exists messages_check on messages (check_at) where check_at is not null;

create table if not exists phone_numbers (
  phone text primary key,
  customer_id text not null references customers(id),
  status text not null check (status in ('pending', 'active', 'failed')),
  -- Whether the carriers have linked this number to the customer's registration.
  link text not null default 'none' check (link in ('none', 'pending', 'linked', 'failed')),
  test_mode integer not null default 0,
  provider_id text,
  reason text,
  check_at integer,
  created_at integer not null
) strict;
create index if not exists phone_numbers_customer on phone_numbers (customer_id);

create table if not exists registrations (
  customer_id text primary key references customers(id),
  details text not null,
  stage text not null check (stage in ('brand', 'campaign', 'approved', 'rejected')),
  brand_id text,
  campaign_id text,
  attempt integer not null default 1,
  reason text,
  check_at integer,
  submitted_at integer not null,
  updated_at integer not null
) strict;

create table if not exists carrier_events (
  id text primary key,
  received_at integer not null
) strict, without rowid;

create table if not exists idempotency_keys (
  customer_id text not null,
  key text not null,
  request_hash text not null,
  status integer not null,
  response text not null,
  created_at integer not null,
  primary key (customer_id, key)
) strict, without rowid;

create table if not exists webhook_endpoint (
  id integer primary key check (id = 1),
  url text not null,
  secret text not null,
  created_at integer not null
) strict;

create table if not exists webhook_events (
  id text primary key,
  event text not null,
  payload text not null,
  status text not null check (status in ('pending', 'delivered', 'failed')),
  attempts integer not null default 0,
  next_attempt_at integer not null,
  last_response text,
  created_at integer not null
) strict;
create index if not exists webhook_events_due on webhook_events (next_attempt_at) where status = 'pending';
`;

export const SCHEMA_VERSION = 1;

/**
 * Brings a version 0 database up to date without touching the consent log.
 * Its customers were all demo customers with a working number, so they arrive
 * with that number linked and an approved registration.
 */
export const FROM_VERSION_0 = `
create table customers_new (
  id text primary key,
  name text not null,
  from_number text,
  texts_per_second integer not null default 10,
  next_claim_at integer not null default 0,
  created_at integer not null
) strict;
insert into customers_new select id, name, from_number, texts_per_second, next_claim_at, created_at from customers;
drop table customers;
alter table customers_new rename to customers;
alter table messages add column carrier_id text;
alter table messages add column check_at integer;
`;

export const FILL_FROM_VERSION_0 = `
insert into phone_numbers (phone, customer_id, status, link, created_at) select from_number, id, 'active', 'linked', created_at from customers;
insert into registrations (customer_id, details, stage, submitted_at, updated_at) select id, '{}', 'approved', created_at, created_at from customers;
`;
