-- Manila3D Stays — PostgreSQL + PostGIS schema for Supabase
-- Run in the Supabase SQL editor (or `supabase db push`). Idempotent where practical.

create extension if not exists postgis;
create extension if not exists btree_gist;   -- needed for EXCLUDE (uuid =, daterange &&)
create extension if not exists pgcrypto;     -- gen_random_uuid()

-- ---------------------------------------------------------------------------
-- Enums
-- ---------------------------------------------------------------------------
do $$ begin
  create type user_role as enum ('guest', 'host', 'admin');
exception when duplicate_object then null; end $$;

do $$ begin
  create type payment_status as enum (
    'pending_payment', 'paid_held_in_escrow', 'checked_in', 'payout_released', 'disputed'
  );
exception when duplicate_object then null; end $$;

-- Later states. (Values added here can't be used by plain statements in this same run, only inside functions.)
alter type payment_status add value if not exists 'cancelled';      -- by the guest, before paying
alter type payment_status add value if not exists 'expired';        -- never paid in time
alter type payment_status add value if not exists 'no_show';        -- paid, but the guest never came
alter type payment_status add value if not exists 'refund_pending'; -- the money must go back to the guest
alter type payment_status add value if not exists 'refunded';       -- the money went back

do $$ begin
  create type block_source as enum ('native', 'airbnb_ical', 'manual');
exception when duplicate_object then null; end $$;

do $$ begin
  create type sync_status as enum ('never', 'ok', 'error');
exception when duplicate_object then null; end $$;

do $$ begin
  create type listing_type as enum ('stay', 'rent', 'sale');
exception when duplicate_object then null; end $$;

-- ---------------------------------------------------------------------------
-- profiles (1:1 with auth.users)
-- ---------------------------------------------------------------------------
create table if not exists public.profiles (
  id            uuid primary key references auth.users (id) on delete cascade,
  full_name     text,
  phone         text,
  role          user_role not null default 'guest',
  kyc_verified  boolean not null default false,
  created_at    timestamptz not null default now()
);

-- Auto-create a profile when a user signs up.
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, full_name)
  values (new.id, coalesce(new.raw_user_meta_data ->> 'full_name', new.email))
  on conflict (id) do nothing;
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Accounts made before this file was first run have no profile yet, and could not list or book.
insert into public.profiles (id, full_name)
select id, coalesce(raw_user_meta_data ->> 'full_name', email) from auth.users
on conflict (id) do nothing;

-- ---------------------------------------------------------------------------
-- towers
-- ---------------------------------------------------------------------------
create table if not exists public.towers (
  id            text primary key,                 -- slug, e.g. 'shore-residences'
  name          text not null,
  area          text not null check (area in ('BGC', 'Makati', 'Pasay MOA', 'Ortigas', 'Quezon City', 'Cubao', 'Malate', 'Binondo', 'Alabang',
    'Mandaluyong', 'San Juan', 'Pasig', 'Marikina', 'Caloocan', 'Malabon', 'Navotas', 'Valenzuela', 'Parañaque', 'Las Piñas', 'Pateros')),
  district      text not null,
  city          text not null,
  lat           double precision not null check (lat between -90 and 90),
  lng           double precision not null check (lng between -180 and 180),
  location      geography (point, 4326)
                generated always as (st_setsrid(st_makepoint(lng, lat), 4326)::geography) stored,
  total_floors  integer not null check (total_floors > 0),
  nearby_pois   jsonb not null default '[]'::jsonb, -- [{name, kind, minutes, mode}]
  created_at    timestamptz not null default now()
);
-- Databases created before the other districts were added: widen the area list.
alter table public.towers drop constraint if exists towers_area_check;
alter table public.towers add constraint towers_area_check
  check (area in ('BGC', 'Makati', 'Pasay MOA', 'Ortigas', 'Quezon City', 'Cubao', 'Malate', 'Binondo', 'Alabang',
    'Mandaluyong', 'San Juan', 'Pasig', 'Marikina', 'Caloocan', 'Malabon', 'Navotas', 'Valenzuela', 'Parañaque', 'Las Piñas', 'Pateros'));
-- Who added a building that was not in the list yet (see add_tower below); null for the ones listed here.
alter table public.towers add column if not exists added_by uuid references public.profiles (id) on delete set null;
create index if not exists towers_location_gix on public.towers using gist (location);

-- ---------------------------------------------------------------------------
-- units
-- ---------------------------------------------------------------------------
create table if not exists public.units (
  id                uuid primary key default gen_random_uuid(),
  tower_id          text not null references public.towers (id) on delete restrict,
  host_id           uuid not null references public.profiles (id) on delete cascade,
  title             text not null,
  listing_type      listing_type not null default 'stay',
  floor_number      integer not null check (floor_number > 0),
  view_orientation  text not null,
  bedrooms          integer not null default 1 check (bedrooms >= 0),
  floor_area_sqm    numeric(7,2) check (floor_area_sqm > 0),
  nightly_rate_php  integer check (nightly_rate_php > 0),          -- stays only
  cleaning_fee_php  integer not null default 0 check (cleaning_fee_php >= 0),
  monthly_rent_php  integer check (monthly_rent_php > 0),          -- long-term rentals only
  sale_price_php    bigint check (sale_price_php > 0),             -- units for sale only
  max_guests        integer not null check (max_guests > 0),
  amenities         text[] not null default '{}',
  photos            text[] not null default '{}',
  airbnb_ical_url   text,
  last_synced_at    timestamptz,
  sync_status       sync_status not null default 'never',
  sync_error        text,
  created_at        timestamptz not null default now()
);
-- Upgrade path for databases created before listing types existed (safe to re-run).
alter table public.units add column if not exists listing_type listing_type not null default 'stay';
alter table public.units add column if not exists floor_area_sqm numeric(7,2) check (floor_area_sqm > 0);
alter table public.units add column if not exists monthly_rent_php integer check (monthly_rent_php > 0);
alter table public.units add column if not exists sale_price_php bigint check (sale_price_php > 0);
alter table public.units alter column nightly_rate_php drop not null;
-- The door number ("2012", "20-F"). Private: only the host (my_units) and paid guests (guest_unit_numbers) read it.
alter table public.units add column if not exists unit_number text check (length(unit_number) between 1 and 20);

-- Each listing type must carry its own price.
alter table public.units drop constraint if exists units_price_matches_type;
alter table public.units add constraint units_price_matches_type check (
     (listing_type = 'stay' and nightly_rate_php is not null)
  or (listing_type = 'rent' and monthly_rent_php is not null)
  or (listing_type = 'sale' and sale_price_php is not null)
);

create index if not exists units_tower_idx on public.units (tower_id);
create index if not exists units_host_idx on public.units (host_id);

-- Floor must exist in the tower.
create or replace function public.check_unit_floor()
returns trigger language plpgsql as $$
declare max_floor integer;
begin
  select total_floors into max_floor from public.towers where id = new.tower_id;
  if new.floor_number > max_floor then
    raise exception 'floor_number % exceeds tower total_floors %', new.floor_number, max_floor;
  end if;
  return new;
end $$;

drop trigger if exists units_floor_check on public.units;
create trigger units_floor_check
  before insert or update of floor_number, tower_id on public.units
  for each row execute function public.check_unit_floor();

-- The other way round: a tower can't be made lower than a unit that is listed in it.
create or replace function public.check_tower_floors()
returns trigger language plpgsql security definer set search_path = public as $$
declare top_unit integer;
begin
  select max(floor_number) into top_unit from public.units where tower_id = new.id;
  if top_unit > new.total_floors then
    raise exception 'total_floors % is below a listed unit on floor %', new.total_floors, top_unit;
  end if;
  return new;
end $$;

drop trigger if exists towers_floor_check on public.towers;
create trigger towers_floor_check
  before update of total_floors on public.towers
  for each row execute function public.check_tower_floors();

-- ---------------------------------------------------------------------------
-- bookings
-- check_in / check_out are DATEs; check_out is exclusive (checkout morning).
-- ---------------------------------------------------------------------------
create table if not exists public.bookings (
  id                  uuid primary key default gen_random_uuid(),
  unit_id             uuid not null references public.units (id) on delete restrict,
  guest_id            uuid references public.profiles (id) on delete set null, -- null = signed-out guest
  guest_name          text not null,
  guest_email         text not null,
  guest_phone         text not null,
  guests              integer not null check (guests > 0),
  check_in            date not null,
  check_out           date not null,
  nights              integer generated always as (check_out - check_in) stored,
  nightly_rate_php    integer not null,
  cleaning_fee_php    integer not null,
  platform_fee_php    integer not null default 0,
  total_php           integer not null check (total_php >= 0),
  payment_status      payment_status not null default 'pending_payment',
  guest_id_doc_url    text,
  pmo_pass_generated  boolean not null default false,
  access_token        uuid not null default gen_random_uuid(), -- lets signed-out guests view their trip
  paid_at             timestamptz,
  checked_in_at       timestamptz,
  payout_released_at  timestamptz,
  disputed_at         timestamptz,
  dispute_reason      text,
  created_at          timestamptz not null default now(),
  constraint bookings_dates_valid check (check_out > check_in),
  -- No two bookings for the same unit may overlap ([check_in, check_out) half-open).
  constraint bookings_no_overlap exclude using gist (
    unit_id with =,
    daterange(check_in, check_out, '[)') with &&
  )
);
-- Upgrade path (safe to re-run).
alter table public.bookings add column if not exists expires_at timestamptz;         -- an unpaid booking holds its dates until then
alter table public.bookings add column if not exists dates_released_at timestamptz;  -- set when the dates are free again
alter table public.bookings add column if not exists cancelled_at timestamptz;
alter table public.bookings add column if not exists no_show_at timestamptz;
alter table public.bookings add column if not exists resolved_at timestamptz;        -- a dispute was decided
alter table public.bookings add column if not exists resolution_note text;
alter table public.bookings add column if not exists refunded_at timestamptz;
alter table public.bookings add column if not exists payment_provider text;
alter table public.bookings add column if not exists payment_reference text;
alter table public.bookings add column if not exists late_payment_at timestamptz;    -- money came that could not pay for this booking
alter table public.bookings add column if not exists late_refunded_at timestamptz;   -- and was sent back
create unique index if not exists bookings_payment_reference_idx on public.bookings (payment_provider, payment_reference);
update public.bookings set expires_at = now() + interval '30 minutes' where payment_status = 'pending_payment' and expires_at is null;
alter table public.bookings drop constraint if exists bookings_no_overlap;
alter table public.bookings add constraint bookings_no_overlap exclude using gist (
  unit_id with =,
  daterange(check_in, check_out, '[)') with &&
) where (dates_released_at is null);

create index if not exists bookings_unit_idx on public.bookings (unit_id);
create index if not exists bookings_guest_idx on public.bookings (guest_id);
create unique index if not exists bookings_access_token_idx on public.bookings (access_token);

-- Payout state machine enforced in the database as well as in lib/payout.ts.
create or replace function public.enforce_payment_transition()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  was text := old.payment_status::text;
  next text := new.payment_status::text;
begin
  if next = was then
    return new;
  end if;
  if not (
       (was = 'pending_payment'     and next in ('paid_held_in_escrow', 'cancelled', 'expired'))
    or (was = 'paid_held_in_escrow' and next in ('checked_in', 'no_show', 'disputed', 'refund_pending'))
    or (was = 'checked_in'          and next in ('payout_released', 'disputed'))
    or (was = 'no_show'             and next in ('payout_released', 'disputed'))
    or (was = 'disputed'            and next in ('payout_released', 'refund_pending'))
    or (was = 'refund_pending'      and next = 'refunded')
  ) then
    raise exception 'invalid payment_status transition % -> %', was, next;
  end if;
  if next = 'payout_released' and was = 'checked_in'
     and (old.checked_in_at is null or now() < old.checked_in_at + interval '24 hours') then
    raise exception 'payout can only be released 24 hours after check-in';
  end if;
  if next = 'payout_released' and was = 'no_show'
     and (old.no_show_at is null or now() < old.no_show_at + interval '24 hours') then
    raise exception 'payout can only be released 24 hours after a no-show is reported';
  end if;
  -- The dates open again when the stay is off; a refund during or after the stay leaves the calendar alone.
  if next in ('cancelled', 'expired')
     or (next = 'refund_pending' and (now() at time zone 'Asia/Manila')::date < old.check_in) then
    new.dates_released_at := now();
    delete from public.blocked_dates where booking_id = old.id;
  elsif next = 'paid_held_in_escrow' then
    update public.blocked_dates set hold_expires_at = null where booking_id = old.id;
  end if;
  return new;
end $$;

drop trigger if exists bookings_payment_transition on public.bookings;
create trigger bookings_payment_transition
  before update of payment_status on public.bookings
  for each row execute function public.enforce_payment_transition();

-- ---------------------------------------------------------------------------
-- blocked_dates
-- start_date inclusive, end_date exclusive (same convention as iCal DTEND).
-- ---------------------------------------------------------------------------
create table if not exists public.blocked_dates (
  id            uuid primary key default gen_random_uuid(),
  unit_id       uuid not null references public.units (id) on delete cascade,
  external_uid  text not null,              -- iCal UID; for native rows the booking id / generated id
  start_date    date not null,
  end_date      date not null,
  source        block_source not null,
  booking_id    uuid references public.bookings (id) on delete cascade,
  note          text,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  constraint blocked_dates_valid check (end_date > start_date),
  -- iCal upserts are keyed strictly by UID, never by date range.
  constraint blocked_dates_uid_unique unique (unit_id, source, external_uid),
  -- Platform-owned blocks (native bookings + manual host blocks) can never overlap.
  -- Imported Airbnb events are excluded from the constraint so a conflicting external
  -- booking is still recorded (and surfaced to the host) instead of failing the sync.
  constraint blocked_dates_no_overlap exclude using gist (
    unit_id with =,
    daterange(start_date, end_date, '[)') with &&
  ) where (source <> 'airbnb_ical')
);
create index if not exists blocked_dates_unit_idx on public.blocked_dates (unit_id, start_date);
-- Set while the booking behind it is unpaid; after that moment the dates count as free.
alter table public.blocked_dates add column if not exists hold_expires_at timestamptz;
update public.blocked_dates d set hold_expires_at = b.expires_at
  from public.bookings b where b.id = d.booking_id and b.payment_status = 'pending_payment' and d.hold_expires_at is null;

-- Closes unpaid bookings whose time is up. Runs every minute (pg_cron, below) and right before dates are taken.
create or replace function public.expire_unpaid_bookings(p_unit_id uuid default null)
returns integer language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  update public.bookings set payment_status = 'expired'
    where payment_status = 'pending_payment' and expires_at <= now() and (p_unit_id is null or unit_id = p_unit_id);
  get diagnostics n = row_count;
  return n;
end $$;

-- A host's manual block may take the place of an unpaid booking that ran out.
create or replace function public.clear_expired_holds()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.source = 'manual' then
    perform public.expire_unpaid_bookings(new.unit_id);
  end if;
  return new;
end $$;
drop trigger if exists blocked_dates_clear_holds on public.blocked_dates;
create trigger blocked_dates_clear_holds
  before insert on public.blocked_dates
  for each row execute function public.clear_expired_holds();

-- Atomic availability check + booking + native block in one transaction.
-- guest_id is always taken from the caller's session (null for signed-out guests).
-- An email address or phone number without the usual variations (a+1@x.com, +63 917... and 0917...).
create or replace function public.plain_email(p text) returns text language sql immutable set search_path = public as $$
  select regexp_replace(lower(trim(p)), '\+[^@]*@', '@');
$$;
create or replace function public.plain_phone(p text) returns text language sql immutable set search_path = public as $$
  select right(regexp_replace(p, '\D', '', 'g'), 10);
$$;

create or replace function public.create_booking(
  p_unit_id uuid, p_guest_name text, p_guest_email text, p_guest_phone text,
  p_guests integer, p_check_in date, p_check_out date, p_guest_id_doc_url text
) returns public.bookings
language plpgsql security definer set search_path = public as $$
declare
  u public.units;
  b public.bookings;
  n integer := p_check_out - p_check_in;
begin
  select * into u from public.units where id = p_unit_id for update;
  if not found then raise exception 'unit_not_found'; end if;
  if u.listing_type <> 'stay' or u.nightly_rate_php is null then raise exception 'not_bookable'; end if;
  -- the same limits as app/api/bookings: this function can also be called without the site
  if n is null or n not between 1 and 30 or p_check_in < (now() at time zone 'Asia/Manila')::date then
    raise exception 'invalid_dates';
  end if;
  if p_guests is null or p_guests < 1 or p_guests > u.max_guests then raise exception 'too_many_guests'; end if;
  if length(trim(coalesce(p_guest_name, ''))) not between 1 and 120
     or length(coalesce(p_guest_email, '')) > 200 or coalesce(p_guest_email, '') !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
     or coalesce(p_guest_phone, '') !~ '^[+0-9][0-9 ()-]{6,19}$' then
    raise exception 'invalid_guest';
  end if;
  -- the ID must really have been uploaded
  if not exists (select 1 from storage.objects o
                 where o.bucket_id = 'guest-ids' and 'storage://guest-ids/' || o.name = p_guest_id_doc_url) then
    raise exception 'id_required';
  end if;
  perform public.expire_unpaid_bookings();
  -- At most 2 unpaid bookings per visitor (account, email or phone) and 3 per unit; the same as MAX_HOLDS in
  -- lib/payout.ts. One at a time per visitor, or many sent at once would all see a free place.
  perform pg_advisory_xact_lock(3, hashtext(public.plain_email(p_guest_email)));
  perform pg_advisory_xact_lock(4, hashtext(public.plain_phone(p_guest_phone)));
  if auth.uid() is not null then perform pg_advisory_xact_lock(5, hashtext(auth.uid()::text)); end if;
  if (select count(*) from public.bookings k where k.payment_status = 'pending_payment'
        and (k.guest_id = auth.uid() or public.plain_email(k.guest_email) = public.plain_email(p_guest_email)
             or public.plain_phone(k.guest_phone) = public.plain_phone(p_guest_phone))) >= 2
     or (select count(*) from public.bookings k where k.payment_status = 'pending_payment' and k.unit_id = p_unit_id) >= 3 then
    raise exception 'too_many_holds';
  end if;
  if exists (
    select 1 from public.blocked_dates d
    where d.unit_id = p_unit_id
      and daterange(d.start_date, d.end_date, '[)') && daterange(p_check_in, p_check_out, '[)')
  ) then
    raise exception 'dates_unavailable' using errcode = '23P01';
  end if;

  insert into public.bookings (
    unit_id, guest_id, guest_name, guest_email, guest_phone, guests, check_in, check_out,
    nightly_rate_php, cleaning_fee_php, platform_fee_php, total_php, guest_id_doc_url, expires_at
  ) values (
    p_unit_id, auth.uid(), trim(p_guest_name), trim(p_guest_email), p_guest_phone, p_guests, p_check_in, p_check_out,
    u.nightly_rate_php, u.cleaning_fee_php, 0, u.nightly_rate_php * n + u.cleaning_fee_php, p_guest_id_doc_url,
    now() + interval '30 minutes' -- the same as UNPAID_HOLD_MS in lib/payout.ts
  ) returning * into b;

  insert into public.blocked_dates (unit_id, external_uid, start_date, end_date, source, booking_id, note, hold_expires_at)
  values (p_unit_id, b.id::text, p_check_in, p_check_out, 'native', b.id, 'Manila3D Stays booking', b.expires_at);

  return b;
end $$;

-- ---------------------------------------------------------------------------
-- payments (only the site's server reads or writes these two tables)
-- ---------------------------------------------------------------------------
-- A payment page opened at the provider. It stays open here until it is known to be paid or closed for good.
create table if not exists public.payment_sessions (
  id            text primary key,
  booking_id    uuid not null references public.bookings (id) on delete cascade,
  checkout_url  text not null,
  created_at    timestamptz not null default now(),
  closed_at     timestamptz
);
create index if not exists payment_sessions_open_idx on public.payment_sessions (created_at) where closed_at is null;
create index if not exists payment_sessions_booking_idx on public.payment_sessions (booking_id);

-- Money that has to go back, one row per payment, so that no payment is ever refunded twice.
create table if not exists public.refunds (
  provider           text not null,
  payment_reference  text not null,
  booking_id         uuid not null references public.bookings (id),
  amount_centavos    integer not null check (amount_centavos > 0),
  reason             text not null check (reason in ('late', 'duplicate', 'wrong_amount', 'booking')),
  status             text not null default 'due' check (status in ('due', 'sending', 'sent', 'failed')),
  error              text,
  refund_reference   text,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  primary key (provider, payment_reference)
);
alter table public.payment_sessions enable row level security;
alter table public.refunds enable row level security;
revoke all on public.payment_sessions, public.refunds from anon, authenticated;

-- ---------------------------------------------------------------------------
-- inquiries (about rentals, units for sale and, while online booking is off, staycations)
-- ---------------------------------------------------------------------------
create table if not exists public.inquiries (
  id                      uuid primary key default gen_random_uuid(),
  unit_id                 uuid not null references public.units (id) on delete cascade,
  name                    text not null check (length(name) between 1 and 120),
  email                   text not null check (length(email) between 3 and 200),
  phone                   text not null check (length(phone) between 7 and 30),
  message                 text not null default '' check (length(message) <= 2000),
  preferred_viewing_date  date,
  check_in                date,
  check_out               date,
  guests                  integer,
  created_at              timestamptz not null default now()
);
alter table public.inquiries add column if not exists check_in date;
alter table public.inquiries add column if not exists check_out date;
alter table public.inquiries add column if not exists guests integer;
alter table public.inquiries drop constraint if exists inquiries_stay_check;
alter table public.inquiries add constraint inquiries_stay_check check (
     (check_in is null and check_out is null and guests is null)
  or (check_in is not null and check_out is not null and guests is not null
      and check_out > check_in and check_out - check_in <= 30 and guests between 1 and 20)
);
create index if not exists inquiries_unit_idx on public.inquiries (unit_id, created_at desc);
create index if not exists inquiries_email_idx on public.inquiries (lower(email), created_at desc);

-- Spam limit: 10 an hour per unit and 5 a day per email address, also when the site is bypassed.
create or replace function public.limit_inquiries()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  new.created_at := now(); -- never the sender's own clock
  -- one at a time per unit and per address, or many sent at once would all see a free place
  perform pg_advisory_xact_lock(1, hashtext(new.unit_id::text));
  perform pg_advisory_xact_lock(2, hashtext(lower(new.email)));
  if (select count(*) from public.inquiries where unit_id = new.unit_id and created_at > now() - interval '1 hour') >= 10
     or (select count(*) from public.inquiries where lower(email) = lower(new.email) and created_at > now() - interval '1 day') >= 5 then
    raise exception 'too_many_inquiries';
  end if;
  return new;
end $$;
drop trigger if exists inquiries_limit on public.inquiries;
create trigger inquiries_limit before insert on public.inquiries
  for each row execute function public.limit_inquiries();

-- ---------------------------------------------------------------------------
-- add_tower: a signed-in host lists a unit in a building that has no row yet. The site takes the building's
-- name and place from the map (public/geo/buildings.json), never from the host. Only the site's server
-- (service role key) may call it: the database can't tell a real building's name from an invented one.
-- ---------------------------------------------------------------------------
drop function if exists public.add_tower(text, text, text, text, double precision, double precision, integer); -- hosts could call it
create or replace function public.add_tower(
  p_host uuid, p_id text, p_name text, p_area text, p_city text, p_lat double precision, p_lng double precision, p_total_floors integer
) returns text language plpgsql security definer set search_path = public as $$
begin
  if p_host is null then
    raise exception 'a building is added for a host' using errcode = '42501';
  end if;
  if p_id is null or p_id !~ '^osm-(way|relation)-[0-9]{1,15}$'
     or p_name is null or length(btrim(p_name)) not between 1 and 200
     or p_city is null or length(p_city) not between 1 and 60
     or p_lat is null or p_lat not between 14.30 and 14.85
     or p_lng is null or p_lng not between 120.85 and 121.20
     or p_total_floors is null or p_total_floors not between 1 and 120 then
    raise exception 'invalid_building';
  end if;
  if exists (select 1 from towers where id = p_id) then
    return p_id;
  end if;
  if (select count(*) from towers where added_by = p_host) >= 50 then
    raise exception 'too_many_buildings';
  end if;
  insert into profiles (id) values (p_host) on conflict (id) do nothing;
  insert into towers (id, name, area, district, city, lat, lng, total_floors, added_by)
  values (p_id, btrim(p_name), p_area, p_area, p_city, p_lat, p_lng, p_total_floors, p_host)
  on conflict (id) do nothing;
  return p_id;
end $$;
revoke all on function public.add_tower(uuid, text, text, text, text, double precision, double precision, integer) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Table privileges
-- Newer Supabase projects no longer grant table access to the API roles automatically,
-- which shows up as "permission denied" (42501). Grant explicitly; RLS below still
-- decides which ROWS each role can see or change.
-- ---------------------------------------------------------------------------
grant usage on schema public to anon, authenticated, service_role;
grant select on public.towers, public.blocked_dates to anon, authenticated;
grant insert, update, delete on public.units, public.blocked_dates to authenticated;
-- units: everyone may read them except the host's private Airbnb address and its sync errors.
-- A host reads those through my_units(). A new public column must be added to this list
-- and to UNIT_COLUMNS in lib/repo/supabase.ts.
revoke select on public.units from anon, authenticated;
grant select (id, tower_id, host_id, title, listing_type, floor_number, view_orientation, bedrooms, floor_area_sqm,
  nightly_rate_php, cleaning_fee_php, monthly_rent_php, sale_price_php, max_guests, amenities, photos,
  last_synced_at, sync_status, created_at) on public.units to anon, authenticated;
-- bookings: made only by create_booking() and changed only by update_booking_status(), so nobody can write
-- their own price or status. access_token is left out: with it a host could act as the guest.
revoke all on public.bookings from anon, authenticated;
grant select (id, unit_id, guest_id, guest_name, guest_email, guest_phone, guests, check_in, check_out, nights,
  nightly_rate_php, cleaning_fee_php, platform_fee_php, total_php, payment_status, guest_id_doc_url,
  pmo_pass_generated, paid_at, checked_in_at, payout_released_at, disputed_at, dispute_reason, created_at,
  expires_at, dates_released_at, cancelled_at, no_show_at, resolved_at, resolution_note, refunded_at)
  on public.bookings to authenticated;
grant select on public.profiles to authenticated;
grant insert on public.inquiries to anon, authenticated;
grant select on public.inquiries to authenticated;
grant all on all tables in schema public to service_role;
grant execute on function public.create_booking(uuid, text, text, text, integer, date, date, text) to anon, authenticated, service_role;
grant execute on function public.add_tower(uuid, text, text, text, text, double precision, double precision, integer) to service_role;

-- ---------------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------------
alter table public.profiles      enable row level security;
alter table public.towers        enable row level security;
alter table public.units         enable row level security;
alter table public.bookings      enable row level security;
alter table public.blocked_dates enable row level security;
alter table public.inquiries     enable row level security;

-- inquiries: anyone may send one, with dates for a staycation and without for the rest; only that unit's host can read them.
drop policy if exists inquiries_public_insert on public.inquiries;
create policy inquiries_public_insert on public.inquiries
  for insert to anon, authenticated with check (
    exists (select 1 from public.units u where u.id = unit_id and (u.listing_type = 'stay') = (check_in is not null))
  );
drop policy if exists inquiries_host_read on public.inquiries;
create policy inquiries_host_read on public.inquiries
  for select using (
    exists (select 1 from public.units u where u.id = unit_id and u.host_id = auth.uid())
  );

-- profiles: users read/update their own row.
drop policy if exists profiles_select_own on public.profiles;
create policy profiles_select_own on public.profiles
  for select using (auth.uid() = id);
drop policy if exists profiles_update_own on public.profiles;
create policy profiles_update_own on public.profiles
  for update using (auth.uid() = id) with check (auth.uid() = id);
-- Role and KYC flags are not self-editable: only name/phone columns are updatable by users.
revoke update on public.profiles from anon, authenticated;
grant update (full_name, phone) on public.profiles to authenticated;

-- towers: public catalogue, read-only for clients (managed by admins / service role).
drop policy if exists towers_public_read on public.towers;
create policy towers_public_read on public.towers for select using (true);

-- units: anyone can browse; hosts manage their own units.
drop policy if exists units_public_read on public.units;
create policy units_public_read on public.units for select using (true);
drop policy if exists units_host_insert on public.units;
create policy units_host_insert on public.units
  for insert with check (auth.uid() = host_id);
drop policy if exists units_host_update on public.units;
create policy units_host_update on public.units
  for update using (auth.uid() = host_id) with check (auth.uid() = host_id);
drop policy if exists units_host_delete on public.units;
create policy units_host_delete on public.units
  for delete using (auth.uid() = host_id);

-- bookings: guests see their own; hosts see bookings for their units.
-- Nobody inserts directly: only create_booking() (security definer) or the service role.
drop policy if exists bookings_guest_read on public.bookings;
create policy bookings_guest_read on public.bookings
  for select using (auth.uid() = guest_id);
drop policy if exists bookings_host_read on public.bookings;
create policy bookings_host_read on public.bookings
  for select using (
    exists (select 1 from public.units u where u.id = unit_id and u.host_id = auth.uid())
  );
drop policy if exists bookings_guest_insert on public.bookings; -- from older versions of this file

-- blocked_dates: availability is public (dates only); hosts manage blocks on their units.
drop policy if exists blocked_public_read on public.blocked_dates;
create policy blocked_public_read on public.blocked_dates for select using (true);
drop policy if exists blocked_host_write on public.blocked_dates;
create policy blocked_host_write on public.blocked_dates
  for all using (
    source <> 'native'
    and exists (select 1 from public.units u where u.id = unit_id and u.host_id = auth.uid())
  ) with check (
    source <> 'native'
    and exists (select 1 from public.units u where u.id = unit_id and u.host_id = auth.uid())
  );

-- ---------------------------------------------------------------------------
-- Storage: private bucket for guest ID documents (PMO lobby authorization)
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('guest-ids', 'guest-ids', false, 5242880, array['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'application/pdf'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- Photos of the listings: anyone can see them; a host adds and removes only files in the folder named
-- after their own account.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('unit-photos', 'unit-photos', true, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;
drop policy if exists unit_photos_insert on storage.objects;
create policy unit_photos_insert on storage.objects
  for insert to authenticated with check (bucket_id = 'unit-photos' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists unit_photos_select_own on storage.objects;
create policy unit_photos_select_own on storage.objects
  for select to authenticated using (bucket_id = 'unit-photos' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists unit_photos_delete on storage.objects;
create policy unit_photos_delete on storage.objects
  for delete to authenticated using (bucket_id = 'unit-photos' and (storage.foldername(name))[1] = auth.uid()::text);

-- ---------------------------------------------------------------------------
-- Seed towers (coordinates are approximate building locations; verify before launch)
-- ---------------------------------------------------------------------------
insert into public.towers (id, name, area, district, city, lat, lng, total_floors, nearby_pois) values
  ('shore-residences', 'Shore Residences', 'Pasay MOA', 'Mall of Asia Complex', 'Pasay', 14.5416, 120.98498, 20,
   '[{"name":"SM Mall of Asia","kind":"mall","minutes":11,"mode":"walk"},{"name":"SM by the Bay","kind":"landmark","minutes":13,"mode":"walk"},{"name":"MOA EDSA Carousel terminal","kind":"transit","minutes":9,"mode":"walk"}]'),
  ('sea-residences', 'Sea Residences', 'Pasay MOA', 'Mall of Asia Complex', 'Pasay', 14.53394, 120.98628, 15,
   '[{"name":"SM Mall of Asia","kind":"mall","minutes":6,"mode":"walk"},{"name":"MOA Arena","kind":"landmark","minutes":8,"mode":"walk"},{"name":"MOA EDSA Carousel terminal","kind":"transit","minutes":10,"mode":"walk"}]'),
  ('shell-residences', 'Shell Residences', 'Pasay MOA', 'Mall of Asia Complex', 'Pasay', 14.53657, 120.98642, 17,
   '[{"name":"SM Mall of Asia","kind":"mall","minutes":8,"mode":"walk"},{"name":"MOA EDSA Carousel terminal","kind":"transit","minutes":6,"mode":"walk"},{"name":"MRT-3 Taft Ave","kind":"transit","minutes":12,"mode":"ride"}]'),
  ('air-residences', 'Air Residences', 'Makati', 'Ayala Ave Extension', 'Makati', 14.56244, 121.01457, 60,
   '[{"name":"Cash & Carry Mall","kind":"mall","minutes":13,"mode":"walk"},{"name":"Ayala Triangle Gardens","kind":"park","minutes":10,"mode":"ride"},{"name":"MRT-3 Ayala","kind":"transit","minutes":12,"mode":"ride"}]'),
  ('gramercy-residences', 'The Gramercy Residences', 'Makati', 'Century City, Poblacion', 'Makati', 14.5656, 121.0284, 73,
   '[{"name":"Century City Mall","kind":"mall","minutes":2,"mode":"walk"},{"name":"Poblacion bars","kind":"landmark","minutes":8,"mode":"walk"},{"name":"MRT-3 Buendia","kind":"transit","minutes":10,"mode":"ride"}]'),
  ('jazz-residences', 'Jazz Residences', 'Makati', 'Bel-Air', 'Makati', 14.56397, 121.0218, 41,
   '[{"name":"Century City Mall","kind":"mall","minutes":11,"mode":"walk"},{"name":"Rockwell Power Plant Mall","kind":"mall","minutes":12,"mode":"ride"},{"name":"MRT-3 Buendia","kind":"transit","minutes":12,"mode":"ride"}]'),
  ('one-uptown-residence', 'One Uptown Residence', 'BGC', 'Uptown Bonifacio', 'Taguig', 14.55697, 121.05301, 45,
   '[{"name":"Uptown Mall","kind":"mall","minutes":2,"mode":"walk"},{"name":"Mitsukoshi BGC","kind":"mall","minutes":7,"mode":"walk"},{"name":"BGC Bus Uptown stop","kind":"transit","minutes":4,"mode":"walk"}]'),
  ('uptown-parksuites', 'Uptown Parksuites', 'BGC', 'Uptown Bonifacio', 'Taguig', 14.55857, 121.05362, 47,
   '[{"name":"Uptown Mall","kind":"mall","minutes":3,"mode":"walk"},{"name":"Uptown Parade","kind":"landmark","minutes":3,"mode":"walk"},{"name":"BGC Bus Uptown stop","kind":"transit","minutes":5,"mode":"walk"}]'),
  ('forbeswood-heights', 'Forbeswood Heights', 'BGC', 'Forbes Town Center', 'Taguig', 14.55206, 121.04443, 18,
   '[{"name":"Burgos Circle","kind":"park","minutes":3,"mode":"walk"},{"name":"BGC High Street","kind":"mall","minutes":12,"mode":"walk"},{"name":"Market! Market!","kind":"mall","minutes":8,"mode":"ride"}]'),
  ('exchange-regency', 'The Exchange Regency', 'Ortigas', 'Ortigas Center', 'Pasig', 14.5832, 121.0634, 42,
   '[{"name":"SM Megamall","kind":"mall","minutes":11,"mode":"walk"},{"name":"Robinsons Galleria","kind":"mall","minutes":12,"mode":"walk"},{"name":"MRT-3 Ortigas","kind":"transit","minutes":13,"mode":"walk"}]'),
  ('ga-tower-1', 'GA Tower 1', 'Ortigas', 'EDSA Boni', 'Mandaluyong', 14.5741, 121.0478, 40,
   '[{"name":"MRT-3 Boni","kind":"transit","minutes":3,"mode":"walk"},{"name":"SM Megamall","kind":"mall","minutes":10,"mode":"ride"},{"name":"Greenfield District","kind":"landmark","minutes":9,"mode":"walk"}]'),
  ('banhao-tower', 'Banhao Tower', 'Binondo', 'San Nicolas', 'Manila', 14.5978, 120.9702, 40,
   '[{"name":"Binondo Church","kind":"landmark","minutes":8,"mode":"walk"},{"name":"Lucky Chinatown Mall","kind":"mall","minutes":11,"mode":"walk"},{"name":"Escolta Street","kind":"landmark","minutes":12,"mode":"walk"}]'),
  ('chateau-lorraine', 'Chateau Lorraine', 'Binondo', 'Santa Cruz', 'Manila', 14.6051, 120.9806, 22,
   '[{"name":"LRT-1 Doroteo Jose","kind":"transit","minutes":3,"mode":"walk"},{"name":"LRT-2 Recto","kind":"transit","minutes":6,"mode":"walk"},{"name":"Quiapo Church","kind":"landmark","minutes":11,"mode":"walk"}]'),
  ('aspire-tower', 'Aspire Tower', 'Malate', 'Malate', 'Manila', 14.5665, 120.9853, 48,
   '[{"name":"Manila Baywalk","kind":"landmark","minutes":5,"mode":"walk"},{"name":"Robinsons Manila","kind":"mall","minutes":14,"mode":"walk"},{"name":"LRT-1 Vito Cruz","kind":"transit","minutes":7,"mode":"ride"}]'),
  ('mahogany-tower', 'Mahogany Tower', 'Malate', 'Paco', 'Manila', 14.5855, 120.9965, 19,
   '[{"name":"Paco Park","kind":"park","minutes":13,"mode":"walk"},{"name":"SM City Manila","kind":"mall","minutes":9,"mode":"ride"},{"name":"LRT-1 United Nations","kind":"transit","minutes":8,"mode":"ride"}]'),
  ('the-crestmont', 'The Crestmont', 'Quezon City', 'South Triangle', 'Quezon City', 14.643, 121.0373, 49,
   '[{"name":"MRT-3 Quezon Ave","kind":"transit","minutes":3,"mode":"walk"},{"name":"Eton Centris","kind":"mall","minutes":4,"mode":"walk"},{"name":"Tomas Morato restaurants","kind":"landmark","minutes":9,"mode":"ride"}]'),
  ('high-park-tower-2', 'High Park Tower 2', 'Quezon City', 'Vertis North', 'Quezon City', 14.6477, 121.0384, 48,
   '[{"name":"Ayala Malls Vertis North","kind":"mall","minutes":3,"mode":"walk"},{"name":"MRT-3 Quezon Ave","kind":"transit","minutes":9,"mode":"walk"},{"name":"Ninoy Aquino Parks & Wildlife","kind":"park","minutes":11,"mode":"walk"}]'),
  ('manhattan-heights-c', 'Manhattan Heights Tower C', 'Cubao', 'Araneta City', 'Quezon City', 14.6206, 121.0572, 31,
   '[{"name":"Smart Araneta Coliseum","kind":"landmark","minutes":6,"mode":"walk"},{"name":"Gateway Mall","kind":"mall","minutes":8,"mode":"walk"},{"name":"LRT-2 Araneta Center-Cubao","kind":"transit","minutes":8,"mode":"walk"}]'),
  ('one-beverly-place', 'One Beverly Place', 'Cubao', 'Greenhills', 'San Juan', 14.6045, 121.0526, 32,
   '[{"name":"Greenhills Shopping Center","kind":"mall","minutes":8,"mode":"walk"},{"name":"MRT-3 Santolan-Annapolis","kind":"transit","minutes":8,"mode":"walk"},{"name":"Smart Araneta Coliseum","kind":"landmark","minutes":12,"mode":"ride"}]'),
  ('studio-city-tower-1', 'Studio City Tower 1', 'Alabang', 'Filinvest City', 'Muntinlupa', 14.4245, 121.0343, 18,
   '[{"name":"Festival Mall","kind":"mall","minutes":13,"mode":"walk"},{"name":"Alabang Town Center","kind":"mall","minutes":6,"mode":"ride"},{"name":"South Station bus terminal","kind":"transit","minutes":9,"mode":"ride"}]'),
  ('mondrian-residences', 'Mondrian Residences', 'Alabang', 'Filinvest City', 'Muntinlupa', 14.4191, 121.0353, 22,
   '[{"name":"Festival Mall","kind":"mall","minutes":8,"mode":"walk"},{"name":"Alabang Town Center","kind":"mall","minutes":7,"mode":"ride"},{"name":"South Station bus terminal","kind":"transit","minutes":8,"mode":"ride"}]'),
  ('livingstone-tower', 'Livingstone Tower', 'Mandaluyong', 'Hulo', 'Mandaluyong', 14.56812, 121.03661, 53,
   '[{"name":"Power Plant Mall","kind":"mall","minutes":6,"mode":"walk"},{"name":"Hulo Ferry Station","kind":"transit","minutes":5,"mode":"walk"},{"name":"Makati Poblacion Park","kind":"park","minutes":5,"mode":"walk"}]'),
  ('paloverde-tower', 'Paloverde Tower', 'Mandaluyong', 'Malamig', 'Mandaluyong', 14.57549, 121.04335, 31,
   '[{"name":"San Roque Parish Church","kind":"landmark","minutes":5,"mode":"walk"},{"name":"Mandaluyong City Hall","kind":"landmark","minutes":8,"mode":"ride"},{"name":"MRT-3 Guadalupe","kind":"transit","minutes":15,"mode":"walk"}]'),
  ('little-baguio-terraces-1', 'Little Baguio Terraces Tower 1', 'San Juan', 'N. Domingo Street', 'San Juan', 14.61036, 121.0302, 24,
   '[{"name":"Ermitaño Linear Park","kind":"park","minutes":4,"mode":"walk"},{"name":"Robinsons Magnolia","kind":"mall","minutes":14,"mode":"walk"},{"name":"Mount Carmel Shrine","kind":"landmark","minutes":7,"mode":"walk"}]'),
  ('west-residences', 'West Residences', 'San Juan', 'Pasadena', 'San Juan', 14.60706, 121.03439, 38,
   '[{"name":"Mary the Queen Parish Church","kind":"landmark","minutes":14,"mode":"walk"},{"name":"Robinsons Magnolia","kind":"mall","minutes":14,"mode":"walk"},{"name":"Sunshine Plaza","kind":"mall","minutes":13,"mode":"walk"}]'),
  ('the-grove-tower-c', 'The Grove Tower C', 'Pasig', 'Ugong', 'Pasig', 14.58632, 121.08153, 36,
   '[{"name":"The Marketplace","kind":"mall","minutes":3,"mode":"walk"},{"name":"SM Center Pasig","kind":"mall","minutes":8,"mode":"walk"},{"name":"Opus Mall","kind":"mall","minutes":12,"mode":"walk"}]'),
  ('the-grove-tower-a', 'The Grove Tower A', 'Pasig', 'Ugong', 'Pasig', 14.58609, 121.08238, 25,
   '[{"name":"The Marketplace","kind":"mall","minutes":4,"mode":"walk"},{"name":"Bridgetowne Obstacle Park","kind":"park","minutes":15,"mode":"walk"},{"name":"Opus Mall","kind":"mall","minutes":13,"mode":"walk"}]'),
  ('valderama-tower', 'Valderama Tower', 'Marikina', 'Santo Niño', 'Marikina', 14.63515, 121.10492, 19,
   '[{"name":"Blue Wave Mall","kind":"mall","minutes":7,"mode":"walk"},{"name":"Marikina Sports Complex","kind":"landmark","minutes":10,"mode":"walk"},{"name":"Marikina River Park","kind":"park","minutes":13,"mode":"ride"}]'),
  ('cordova-tower', 'Cordova Tower', 'Marikina', 'Santo Niño', 'Marikina', 14.6362, 121.10117, 12,
   '[{"name":"Blue Wave Mall","kind":"mall","minutes":2,"mode":"walk"},{"name":"Marikina Sports Complex","kind":"landmark","minutes":5,"mode":"walk"},{"name":"Marikina City Hall","kind":"landmark","minutes":7,"mode":"walk"}]'),
  ('torre-de-florencia', 'Torre de Florencia', 'Caloocan', 'Monumento', 'Caloocan', 14.65403, 120.98293, 22,
   '[{"name":"SM City Grand Central","kind":"mall","minutes":3,"mode":"walk"},{"name":"LRT-1 Monumento","kind":"transit","minutes":2,"mode":"walk"},{"name":"Araneta Square Mall","kind":"mall","minutes":5,"mode":"walk"}]'),
  ('sun-suites-residences', 'Sun Suites Residences', 'Valenzuela', 'MacArthur Highway', 'Valenzuela', 14.67551, 120.9808, 4,
   '[{"name":"National Shrine of Our Lady of Fatima","kind":"landmark","minutes":12,"mode":"walk"},{"name":"Valenzuela Family Park","kind":"park","minutes":10,"mode":"ride"},{"name":"Ever Supermarket","kind":"mall","minutes":5,"mode":"walk"}]'),
  ('bayview-international-1', 'Bayview International Tower 1', 'Parañaque', 'Roxas Boulevard, Tambo', 'Parañaque', 14.51894, 120.99406, 20,
   '[{"name":"Ayala Malls Manila Bay","kind":"mall","minutes":14,"mode":"walk"},{"name":"Solaire Resort","kind":"landmark","minutes":9,"mode":"ride"},{"name":"Palacio de Memoria","kind":"landmark","minutes":2,"mode":"walk"}]'),
  ('chateau-de-baie', 'Chateau de Baie', 'Parañaque', 'Roxas Boulevard, Baclaran', 'Parañaque', 14.52758, 120.99404, 21,
   '[{"name":"Ayala Malls Manila Bay","kind":"mall","minutes":11,"mode":"walk"},{"name":"Solaire Resort","kind":"landmark","minutes":9,"mode":"ride"},{"name":"NAIA Terminal 4","kind":"transit","minutes":12,"mode":"walk"}]'),
  ('south-residences-1', 'South Residences Tower 1', 'Las Piñas', 'Almanza Uno', 'Las Piñas', 14.43065, 121.0101, 15,
   '[{"name":"SM Southmall","kind":"mall","minutes":7,"mode":"walk"},{"name":"The Village Square","kind":"mall","minutes":8,"mode":"ride"},{"name":"Las Piñas Doctors Hospital","kind":"landmark","minutes":13,"mode":"walk"}]'),
  ('elizabeth-tower-2', 'Elizabeth Tower 2', 'Pateros', 'Ususan', 'Taguig', 14.5361, 121.07196, 6,
   '[{"name":"Garden of Memories","kind":"park","minutes":5,"mode":"walk"},{"name":"Pateros Coliseum","kind":"landmark","minutes":10,"mode":"walk"},{"name":"Plaza de Borja, Pateros","kind":"landmark","minutes":8,"mode":"ride"}]')
on conflict (id) do nothing;

-- ---------------------------------------------------------------------------
-- Guest-facing RPCs (signed-out guests hold a per-booking access_token)
-- ---------------------------------------------------------------------------
create or replace function public.get_bookings_by_tokens(p_tokens uuid[])
returns setof public.bookings
language sql stable security definer set search_path = public as $$
  select * from public.bookings where access_token = any (p_tokens) order by check_in;
$$;

-- A signed-in guest's own bookings, on any device (with their access tokens, which the table itself hides).
create or replace function public.my_bookings()
returns setof public.bookings
language sql stable security definer set search_path = public as $$
  select * from public.bookings where guest_id = auth.uid() order by check_in;
$$;

-- A host's own units with the private columns.
create or replace function public.my_units()
returns setof public.units
language sql stable security definer set search_path = public as $$
  select * from public.units where host_id = auth.uid() order by created_at;
$$;

revoke all on function public.my_bookings(), public.my_units() from public, anon;
grant execute on function public.my_bookings(), public.my_units() to authenticated;

-- What a guest may do with their own booking: cancel, check in, report a problem. Never pay or release:
-- 'paid_held_in_escrow' comes only from confirm_payment().
create or replace function public.update_booking_status(
  p_id uuid, p_token uuid, p_status payment_status, p_dispute_reason text default null
) returns public.bookings
language plpgsql security definer set search_path = public as $$
declare
  b public.bookings;
  wanted text := p_status::text;
begin
  if wanted not in ('checked_in', 'disputed', 'cancelled', 'refund_pending') then
    raise exception 'status % cannot be set by guests', wanted;
  end if;
  select * into b from public.bookings where id = p_id and access_token = p_token for update;
  if not found then raise exception 'booking_not_found'; end if;
  if b.payment_status = p_status then raise exception 'already %', wanted; end if;
  if wanted = 'checked_in' and (now() at time zone 'Asia/Manila')::date < b.check_in then
    raise exception 'check-in opens on the check-in date';
  end if;
  if wanted = 'refund_pending' and (b.payment_status <> 'paid_held_in_escrow'
     or now() > (b.check_in::timestamp at time zone 'Asia/Manila') - interval '48 hours') then
    raise exception 'free cancellation ends 48 hours before the check-in day';
  end if;
  update public.bookings set
    payment_status = p_status,
    checked_in_at  = case when wanted = 'checked_in' then now() else checked_in_at end,
    cancelled_at   = case when wanted in ('cancelled', 'refund_pending') then now() else cancelled_at end,
    disputed_at    = case when wanted = 'disputed' then now() else disputed_at end,
    dispute_reason = case when wanted = 'disputed' then left(coalesce(p_dispute_reason, 'No reason given'), 1000) else dispute_reason end
  where id = p_id
  returning * into b;
  return b;
end $$;

-- The only way a booking becomes paid: called by the site's server after the payment provider confirmed the money.
create or replace function public.confirm_payment(p_id uuid, p_provider text, p_reference text, p_amount_php integer)
returns public.bookings language plpgsql security definer set search_path = public as $$
declare b public.bookings;
begin
  if coalesce(p_provider, '') = '' or coalesce(p_reference, '') = '' then raise exception 'payment_reference_missing'; end if;
  select * into b from public.bookings where id = p_id for update;
  if not found then raise exception 'booking_not_found'; end if;
  if b.payment_provider = p_provider and b.payment_reference = p_reference then return b; end if; -- told twice
  if p_amount_php is distinct from b.total_php then raise exception 'wrong_amount'; end if;
  update public.bookings set payment_status = 'paid_held_in_escrow', paid_at = now(), pmo_pass_generated = true,
    expires_at = null, payment_provider = p_provider, payment_reference = p_reference
  where id = p_id returning * into b;
  return b;
end $$;

-- What the server calls for every payment the provider reports. Money that can't pay for the booking any more
-- (too late, twice, or the wrong amount) is never dropped: it is put down for a refund.
create or replace function public.record_payment(p_id uuid, p_provider text, p_reference text, p_centavos integer)
returns text language plpgsql security definer set search_path = public as $$
declare b public.bookings;
begin
  select * into b from public.bookings where id = p_id for update;
  if not found then raise exception 'booking_not_found'; end if;
  if b.payment_provider = p_provider and b.payment_reference = p_reference then return 'paid'; end if; -- told twice
  if exists (select 1 from public.refunds where provider = p_provider and payment_reference = p_reference) then return 'refund'; end if;
  if b.payment_status = 'pending_payment' and p_centavos = b.total_php * 100 then
    perform public.confirm_payment(p_id, p_provider, p_reference, b.total_php);
    return 'paid';
  end if;
  insert into public.refunds (provider, payment_reference, booking_id, amount_centavos, reason) values (
    p_provider, p_reference, p_id, p_centavos,
    case when b.payment_status = 'pending_payment' then 'wrong_amount' when b.paid_at is not null then 'duplicate' else 'late' end);
  update public.bookings set late_payment_at = now(), late_refunded_at = null where id = p_id;
  return 'refund';
end $$;

-- Before the server asks the provider for a refund: only one caller at a time gets the row. A call that never
-- reported back can be tried again after 5 minutes (the provider refuses to send back more than was paid).
create or replace function public.claim_refund(p_provider text, p_reference text)
returns setof public.refunds language sql security definer set search_path = public as $$
  update public.refunds set status = 'sending', error = null, updated_at = now()
  where provider = p_provider and payment_reference = p_reference
    and (status in ('due', 'failed') or (status = 'sending' and updated_at < now() - interval '5 minutes'))
  returning *;
$$;

create or replace function public.finish_refund(p_provider text, p_reference text, p_sent boolean, p_refund_reference text, p_error text)
returns void language plpgsql security definer set search_path = public as $$
declare r public.refunds;
begin
  update public.refunds set status = case when p_sent then 'sent' else 'failed' end, error = left(p_error, 500),
    refund_reference = coalesce(p_refund_reference, refund_reference), updated_at = now()
  where provider = p_provider and payment_reference = p_reference and status <> 'sent' returning * into r;
  if not found or not p_sent then return; end if;
  if r.reason = 'booking' then
    update public.bookings set payment_status = 'refunded', refunded_at = now() where id = r.booking_id and payment_status = 'refund_pending';
  else
    update public.bookings set late_refunded_at = now() where id = r.booking_id;
  end if;
end $$;

-- Puts the payment of a cancelled or decided booking down for a refund.
create or replace function public.queue_booking_refund(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin -- plpgsql: an sql function can't name a status that this same run adds
  insert into public.refunds (provider, payment_reference, booking_id, amount_centavos, reason)
  select payment_provider, payment_reference, id, total_php * 100, 'booking' from public.bookings
  where id = p_id and payment_status = 'refund_pending' and payment_reference is not null
  on conflict do nothing;
end $$;

-- The door number, for guests who paid and whose stay is still on.
create or replace function public.guest_unit_numbers(p_tokens uuid[])
returns table (booking_id uuid, unit_number text) language sql stable security definer set search_path = public as $$
  select b.id, u.unit_number from public.bookings b join public.units u on u.id = b.unit_id
  where (b.access_token = any (p_tokens) or b.guest_id = auth.uid()) and u.unit_number is not null
    and b.payment_status in ('paid_held_in_escrow', 'checked_in', 'payout_released', 'disputed');
$$;

-- The host of the unit reports that a paid guest never came, from the day after check-in. The guest then has
-- 24 hours to object before the payout is released.
create or replace function public.report_no_show(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare b public.bookings;
begin
  select k.* into b from public.bookings k join public.units u on u.id = k.unit_id
    where k.id = p_id and u.host_id = auth.uid() for update of k;
  if not found then raise exception 'booking_not_found'; end if;
  if (now() at time zone 'Asia/Manila')::date <= b.check_in then
    raise exception 'a no-show can be reported from the day after check-in';
  end if;
  if b.payment_status::text = 'no_show' then return; end if;
  update public.bookings set payment_status = 'no_show', no_show_at = now() where id = p_id;
end $$;

-- Site admins (profiles.role = 'admin', set in the SQL editor) decide disputes and note refunds that were sent.
create or replace function public.require_admin()
returns void language plpgsql stable security definer set search_path = public as $$
begin
  if not exists (select 1 from public.profiles where id = auth.uid() and role = 'admin') then
    raise exception 'admins only' using errcode = '42501';
  end if;
end $$;

create or replace function public.admin_cases()
returns setof public.bookings language plpgsql stable security definer set search_path = public as $$
begin
  perform public.require_admin();
  return query select * from public.bookings where payment_status::text in ('disputed', 'refund_pending') order by created_at;
end $$;

-- Payments that could not pay for a booking and are not sent back yet, and refunds that failed.
create or replace function public.admin_refunds()
returns table (provider text, payment_reference text, booking_id uuid, amount_centavos integer, reason text, status text, error text,
  created_at timestamptz, guest_name text, guest_email text, guest_phone text)
language plpgsql stable security definer set search_path = public as $$
begin
  perform public.require_admin();
  return query select r.provider, r.payment_reference, r.booking_id, r.amount_centavos, r.reason, r.status, r.error,
      r.created_at, b.guest_name, b.guest_email, b.guest_phone
    from public.refunds r join public.bookings b on b.id = r.booking_id where r.status <> 'sent' order by r.created_at;
end $$;

-- The admin sent the money back by hand, outside the site.
create or replace function public.admin_refund_sent(p_provider text, p_reference text)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform public.require_admin();
  perform public.finish_refund(p_provider, p_reference, true, 'by hand', null);
end $$;

create or replace function public.admin_settle(p_id uuid, p_status payment_status, p_note text default null)
returns public.bookings language plpgsql security definer set search_path = public as $$
declare
  b public.bookings;
  wanted text := p_status::text;
begin
  perform public.require_admin();
  select * into b from public.bookings where id = p_id for update;
  if not found then raise exception 'booking_not_found'; end if;
  if not ((b.payment_status::text = 'disputed' and wanted in ('payout_released', 'refund_pending'))
       or (b.payment_status::text = 'refund_pending' and wanted = 'refunded')) then
    raise exception 'a booking that is % can''t become %', b.payment_status, wanted;
  end if;
  update public.bookings set
    payment_status     = p_status,
    resolved_at        = case when wanted = 'refunded' then resolved_at else now() end,
    resolution_note    = coalesce(left(p_note, 1000), resolution_note),
    payout_released_at = case when wanted = 'payout_released' then now() else payout_released_at end,
    refunded_at        = case when wanted = 'refunded' then now() else refunded_at end
  where id = p_id returning * into b;
  if wanted = 'refunded' then
    update public.refunds set status = 'sent', refund_reference = coalesce(refund_reference, 'by hand'), error = null, updated_at = now()
      where booking_id = p_id and reason = 'booking';
  end if;
  return b;
end $$;

revoke all on function public.expire_unpaid_bookings(uuid), public.confirm_payment(uuid, text, text, integer), public.require_admin() from public, anon, authenticated;
grant execute on function public.expire_unpaid_bookings(uuid), public.confirm_payment(uuid, text, text, integer) to service_role;
revoke all on function public.record_payment(uuid, text, text, integer), public.claim_refund(text, text),
  public.finish_refund(text, text, boolean, text, text), public.queue_booking_refund(uuid) from public, anon, authenticated;
grant execute on function public.record_payment(uuid, text, text, integer), public.claim_refund(text, text),
  public.finish_refund(text, text, boolean, text, text), public.queue_booking_refund(uuid) to service_role;
revoke all on function public.admin_refunds(), public.admin_refund_sent(text, text) from public, anon;
grant execute on function public.admin_refunds(), public.admin_refund_sent(text, text) to authenticated;
grant execute on function public.guest_unit_numbers(uuid[]) to anon, authenticated, service_role;
revoke all on function public.report_no_show(uuid), public.admin_cases(), public.admin_settle(uuid, payment_status, text) from public, anon;
grant execute on function public.report_no_show(uuid), public.admin_cases(), public.admin_settle(uuid, payment_status, text) to authenticated;

-- Every minute, in the database itself, so it also works while the site is off.
do $$ begin
  create extension if not exists pg_cron;
  perform cron.schedule('expire-unpaid-bookings', '* * * * *', 'select public.expire_unpaid_bookings()');
exception when others then
  raise notice 'pg_cron is not available (%). Unpaid bookings still give way when someone books or looks at the dates.', sqlerrm;
end $$;

grant execute on function public.get_bookings_by_tokens(uuid[]) to anon, authenticated, service_role;
grant execute on function public.update_booking_status(uuid, uuid, payment_status, text) to anon, authenticated, service_role;

-- Guests (signed in or not) may upload ID documents but never list or read them.
drop policy if exists guest_ids_insert on storage.objects;
create policy guest_ids_insert on storage.objects
  for insert to anon, authenticated with check (bucket_id = 'guest-ids');
