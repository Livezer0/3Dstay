-- =============================================================================
-- Manila3D Stays: checks the rules of schema.sql on your own database.
-- Paste this whole file into the Supabase SQL Editor and click Run, after schema.sql.
-- It makes two pretend hosts and two pretend guests, tries things they must not be able to do,
-- and undoes everything again: nothing it creates is kept.
-- Good result: every row says PASS.
-- =============================================================================
drop table if exists pg_temp.check_results;
create temp table check_results (nr integer, result text, what text, got text);

-- Runs one statement as a visitor (null) or a signed-in user, through the same rules as the site's public key.
create or replace function pg_temp.attempt(p_user uuid, p_sql text) returns text language plpgsql as $$
declare n bigint; r text;
begin
  begin
    perform set_config('request.jwt.claims', coalesce(json_build_object('sub', p_user, 'role', 'authenticated')::text, '{}'), true);
    perform set_config('request.jwt.claim.sub', coalesce(p_user::text, ''), true);
    perform set_config('role', case when p_user is null then 'anon' else 'authenticated' end, true);
    execute p_sql;
    get diagnostics n = row_count;
    r := n || ' rows';
  exception when others then
    r := 'refused: ' || sqlerrm;
  end;
  perform set_config('role', 'none', true);
  return r;
end $$;

do $check$
declare
  host_a  uuid := gen_random_uuid();
  host_b  uuid := gen_random_uuid();
  guest_a uuid := gen_random_uuid();
  guest_b uuid := gen_random_uuid();
  unit_a  uuid := gen_random_uuid();
  day     date := (now() at time zone 'Asia/Manila')::date + 60;
  book    text;
  c       record;
  got     text;
  log     jsonb := '[]';
begin
  begin
    insert into auth.users (id, email) values
      (host_a, host_a || '@check.invalid'), (host_b, host_b || '@check.invalid'),
      (guest_a, guest_a || '@check.invalid'), (guest_b, guest_b || '@check.invalid');
    insert into public.profiles (id) values (host_a), (host_b), (guest_a), (guest_b) on conflict (id) do nothing;
    insert into public.towers (id, name, area, district, city, lat, lng, total_floors)
      values ('check-tower', 'Check Tower', 'Makati', 'Makati', 'Makati', 14.55, 121.02, 10);
    insert into public.units (id, tower_id, host_id, title, floor_number, view_orientation, nightly_rate_php, max_guests, airbnb_ical_url)
      values (unit_a, 'check-tower', host_a, 'Check unit', 5, 'N', 1000, 2, 'https://calendar.invalid/private.ics');
    book := format('select public.create_booking(%L, ''Check Guest'', ''g@check.invalid'', ''09170000000'', 1, ', unit_a) || '%L, %L, null)';

    for c in
      select * from (values
        -- listing and floors
        (1,  'A host can list a unit on the top floor', host_a,
             format('insert into public.units (tower_id, host_id, title, floor_number, view_orientation, nightly_rate_php, max_guests) values (''check-tower'', %L, ''Top'', 10, ''N'', 1000, 2)', host_a), '1 rows'),
        (2,  'A unit above the top floor is refused', host_a,
             format('insert into public.units (tower_id, host_id, title, floor_number, view_orientation, nightly_rate_php, max_guests) values (''check-tower'', %L, ''Sky'', 11, ''N'', 1000, 2)', host_a), 'refused: floor_number%'),
        (3,  'A unit can''t be moved above the top floor later', host_a,
             format('update public.units set floor_number = 11 where id = %L', unit_a), 'refused: floor_number%'),
        -- hosts and units
        (4,  'A host can edit their own unit', host_a,
             format('update public.units set title = ''Mine'' where id = %L', unit_a), '1 rows'),
        (5,  'Another host can''t edit it', host_b,
             format('update public.units set title = ''Stolen'' where id = %L', unit_a), '0 rows'),
        (6,  'Another host can''t delete it', host_b, format('delete from public.units where id = %L', unit_a), '0 rows'),
        (7,  'Nobody can list a unit in another host''s name', host_b,
             format('insert into public.units (tower_id, host_id, title, floor_number, view_orientation, nightly_rate_php, max_guests) values (''check-tower'', %L, ''Fake'', 2, ''N'', 1000, 2)', host_a), 'refused: %row-level security%'),
        (8,  'A host can''t hand a unit to someone else', host_a,
             format('update public.units set host_id = %L where id = %L', host_b, unit_a), 'refused: %row-level security%'),
        (9,  'A visitor can''t edit units', null,
             format('update public.units set title = ''Stolen'' where id = %L', unit_a), '%0 rows|refused: permission denied%'),
        (10, 'Another host can''t block its dates', host_b,
             format('insert into public.blocked_dates (unit_id, external_uid, start_date, end_date, source) values (%L, ''x'', %L, %L, ''manual'')', unit_a, day, day + 1), 'refused: %row-level security%'),
        (11, 'Visitors can see the unit', null, format('select id, title, photos from public.units where id = %L', unit_a), '1 rows'),
        (12, 'Visitors can''t read the private Airbnb address', null, 'select airbnb_ical_url from public.units', 'refused: permission denied%'),
        (13, 'Other hosts can''t read it either', host_b, 'select airbnb_ical_url from public.units', 'refused: permission denied%'),
        (14, 'The host can read their own', host_a, 'select 1 from public.my_units() where airbnb_ical_url is not null', '1 rows'),
        -- bookings
        (20, 'A guest can book free dates', guest_a, format(book, day, day + 3), '1 rows'),
        (21, 'The same dates can''t be booked twice', guest_b, format(book, day, day + 3), 'refused: dates_unavailable'),
        (22, 'Overlapping dates can''t be booked', guest_b, format(book, day + 2, day + 5), 'refused: dates_unavailable'),
        (23, 'The next guest can arrive on checkout day', guest_b, format(book, day + 3, day + 4), '1 rows'),
        (24, 'A host can''t block dates that are booked', host_a,
             format('insert into public.blocked_dates (unit_id, external_uid, start_date, end_date, source) values (%L, ''y'', %L, %L, ''manual'')', unit_a, day, day + 1), 'refused: %blocked_dates_no_overlap%'),
        (25, 'Past dates can''t be booked', guest_a, format(book, day - 70, day - 69), 'refused: invalid_dates'),
        (26, 'More than 30 nights can''t be booked', guest_a, format(book, day + 100, day + 131), 'refused: invalid_dates'),
        (27, 'Nobody can write a booking with their own price or status', guest_a,
             format('insert into public.bookings (unit_id, guest_id, guest_name, guest_email, guest_phone, guests, check_in, check_out, nightly_rate_php, cleaning_fee_php, total_php, payment_status) values (%L, %L, ''x'', ''x'', ''x'', 1, %L, %L, 1, 0, 1, ''checked_in'')', unit_a, guest_a, day + 50, day + 51), 'refused: permission denied%'),
        (28, 'A guest can''t change a booking directly', guest_a, 'update public.bookings set total_php = 1', 'refused: permission denied%'),
        (29, 'A guest sees only their own booking', guest_a, 'select id from public.bookings', '1 rows'),
        (30, 'It is really theirs', guest_a, format('select id from public.bookings where guest_id <> %L', guest_a), '0 rows'),
        (31, 'Their trips list holds only that one', guest_a, 'select * from public.my_bookings()', '1 rows'),
        (32, 'A visitor sees no bookings', null, 'select id from public.bookings', 'refused: permission denied%'),
        (33, 'The host sees the bookings of their unit', host_a, 'select id from public.bookings', '2 rows'),
        (34, 'Another host sees none', host_b, 'select id from public.bookings', '0 rows'),
        (35, 'The host can''t take a guest''s access token', host_a, 'select access_token from public.bookings', 'refused: permission denied%')
      ) as t (nr, what, who, stmt, want) order by nr
    loop
      got := pg_temp.attempt(c.who::uuid, c.stmt);
      log := log || jsonb_build_object('nr', c.nr, 'what', c.what, 'got', got,
        'ok', exists (select 1 from unnest(string_to_array(c.want, '|')) w where got like w));
    end loop;
    raise exception 'undo';
  exception when raise_exception then
    if sqlerrm <> 'undo' then raise; end if;
  end;
  insert into check_results
    select (e ->> 'nr')::integer, case when (e ->> 'ok')::boolean then 'PASS' else 'FAIL' end, e ->> 'what', e ->> 'got'
    from jsonb_array_elements(log) e;
end $check$;

select result, nr, what, got from check_results order by result, nr;
