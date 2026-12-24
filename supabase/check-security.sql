-- =============================================================================
-- Manila3D Stays: checks the rules of schema.sql on your own database.
-- Paste this whole file into the Supabase SQL Editor and click Run, after schema.sql.
-- It makes a few pretend hosts and guests, tries things they must not be able to do,
-- and undoes everything again: nothing it creates is kept.
-- Good result: every row says PASS.
-- =============================================================================
drop table if exists pg_temp.check_results;
create temp table check_results (nr integer, result text, what text, got text);

-- Runs one statement as a visitor (null), a signed-in user, or the site's own server (the all-zero id).
create or replace function pg_temp.attempt(p_user uuid, p_sql text) returns text language plpgsql as $$
declare n bigint; r text;
begin
  begin
    perform set_config('request.jwt.claims', coalesce(json_build_object('sub', p_user, 'role', 'authenticated')::text, '{}'), true);
    perform set_config('request.jwt.claim.sub', coalesce(p_user::text, ''), true);
    perform set_config('role', case when p_user is null then 'anon' when p_user = '00000000-0000-0000-0000-000000000000' then 'service_role' else 'authenticated' end, true);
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
  boss    uuid := gen_random_uuid();
  server  uuid := '00000000-0000-0000-0000-000000000000';
  unit_r  uuid := gen_random_uuid();
  unit_a  uuid := gen_random_uuid();
  day     date := (now() at time zone 'Asia/Manila')::date + 60;
  book    text;
  direct  text;
  id_doc  text;
  c       record;
  got     text;
  log     jsonb := '[]';
begin
  begin
    insert into auth.users (id, email) values
      (host_a, host_a || '@check.invalid'), (host_b, host_b || '@check.invalid'),
      (guest_a, guest_a || '@check.invalid'), (guest_b, guest_b || '@check.invalid'), (boss, boss || '@check.invalid');
    insert into public.profiles (id) values (host_a), (host_b), (guest_a), (guest_b), (boss) on conflict (id) do nothing;
    update public.profiles set role = 'admin' where id = boss;
    insert into public.towers (id, name, area, district, city, lat, lng, total_floors)
      values ('check-tower', 'Check Tower', 'Makati', 'Makati', 'Makati', 14.55, 121.02, 10);
    insert into public.units (id, tower_id, host_id, title, floor_number, view_orientation, nightly_rate_php, max_guests, airbnb_ical_url)
      values (unit_a, 'check-tower', host_a, 'Check unit', 5, 'N', 1000, 2, 'https://calendar.invalid/private.ics');
    insert into public.units (id, tower_id, host_id, title, listing_type, floor_number, view_orientation, monthly_rent_php, max_guests)
      values (unit_r, 'check-tower', host_a, 'Check rental', 'rent', 6, 'N', 20000, 2);
    insert into storage.objects (bucket_id, name) values ('guest-ids', 'check/' || unit_a);
    -- every pretend guest has an email address and phone number of their own
    book := format('select public.create_booking(%L, ''Check Guest'', coalesce(auth.uid()::text, ''visitor'') || ''@check.invalid'', ''09'' || translate(left(md5(coalesce(auth.uid()::text, '''')), 9), ''abcdef'', ''012345''), 1, ', unit_a)
      || '%L, %L, ' || quote_literal('storage://guest-ids/check/' || unit_a) || ')';
    direct := 'select public.create_booking(' || quote_literal(unit_a) || ', %L, %L, %L, 1, %L, %L, %L)';
    id_doc := 'storage://guest-ids/check/' || unit_a;
    update public.units set unit_number = '512' where id = unit_a;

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
        (35, 'The host can''t take a guest''s access token', host_a, 'select access_token from public.bookings', 'refused: permission denied%'),
        -- paying, cancelling, running out
        (40, 'A guest can''t mark their booking as paid', guest_a,
             'select public.update_booking_status(id, access_token, ''paid_held_in_escrow'') from public.my_bookings()', 'refused: status paid_held_in_escrow cannot be set%'),
        (41, 'Nor confirm a payment', guest_a, 'select public.confirm_payment(id, ''x'', ''x'', total_php) from public.my_bookings()', 'refused: permission denied%'),
        (42, 'A payment of the wrong amount is refused', server, format('select public.confirm_payment(id, ''check'', ''r0'', 1) from public.bookings where guest_id = %L', guest_a), 'refused: wrong_amount'),
        (43, 'The server can confirm the right amount', server, format('select public.confirm_payment(id, ''check'', ''r1'', total_php) from public.bookings where guest_id = %L', guest_a), '1 rows'),
        (44, 'A guest can cancel an unpaid booking', guest_b, 'select public.update_booking_status(id, access_token, ''cancelled'') from public.my_bookings()', '1 rows'),
        (45, 'Its dates are free again', guest_b, format(book, day + 3, day + 4), '1 rows'),
        (46, 'An unpaid booking runs out', server, format('update public.bookings set expires_at = now() - interval ''1 minute'' where guest_id = %L and payment_status = ''pending_payment''', guest_b), '1 rows'),
        (47, 'and someone else can take its dates', guest_a, format(book, day + 3, day + 4), '1 rows'),
        (48, 'The paid booking still holds its dates', guest_b, format(book, day, day + 1), 'refused: dates_unavailable'),
        (49, 'A paid guest can cancel in time for a refund', guest_a, format('select public.update_booking_status(id, access_token, ''refund_pending'') from public.my_bookings() where check_in = %L', day), '1 rows'),
        (50, 'and those dates are free again', guest_b, format(book, day, day + 1), '1 rows'),
        -- too late to cancel, no-shows, disputes (moved to the past by the server)
        (51, '(set up: a paid stay that began two days ago)', server, format('update public.bookings set check_in = %L, check_out = %L, payment_status = ''paid_held_in_escrow'' where guest_id = %L and payment_status = ''pending_payment''', day - 62, day - 59, guest_b), '1 rows'),
        (52, 'A paid booking can''t be cancelled too late', guest_b, format('select public.update_booking_status(id, access_token, ''refund_pending'') from public.my_bookings() where check_in = %L', day - 62), 'refused: free cancellation ends%'),
        (53, 'Another host can''t report a no-show', host_b, 'select public.report_no_show(id) from (select null::uuid as id) x', 'refused: booking_not_found'),
        (54, 'The host can report a no-show', host_a, format('select public.report_no_show(id) from public.bookings where check_in = %L', day - 62), '1 rows'),
        (55, 'It is not paid out before 24 hours', server, format('update public.bookings set payment_status = ''payout_released'' where check_in = %L and guest_id = %L', day - 62, guest_b), 'refused: payout can only be released 24 hours%'),
        (56, 'The guest can object', guest_b, format('select public.update_booking_status(id, access_token, ''disputed'', ''I was there'') from public.my_bookings() where check_in = %L', day - 62), '1 rows'),
        (57, 'A host can''t decide a dispute', host_a, format('select public.admin_settle(id, ''payout_released'') from public.bookings where check_in = %L', day - 62), 'refused: admins only'),
        (58, 'Hosts can''t see the admin list', host_a, 'select * from public.admin_cases()', 'refused: admins only'),
        (59, 'An admin can decide on a refund', boss, format('select public.admin_settle(id, ''refund_pending'', ''ok'') from public.admin_cases() where check_in = %L', day - 62), '1 rows'),
        (60, 'and note that it was sent', boss, format('select public.admin_settle(id, ''refunded'') from public.admin_cases() where check_in = %L', day - 62), '1 rows'),
        (61, 'A finished booking can''t change any more', server, format('update public.bookings set payment_status = ''payout_released'' where check_in = %L and guest_id = %L', day - 62, guest_b), 'refused: invalid payment_status%'),
        (62, 'Nobody can make themselves admin', guest_a, format('update public.profiles set role = ''admin'' where id = %L', guest_a), 'refused: permission denied%'),
        -- names, IDs, limits, late payments
        (80, 'A blank name is refused', null, format(direct, '  ', 'n@check.invalid', '09170000001', day + 10, day + 11, id_doc), 'refused: invalid_guest'),
        (81, 'A missing name is refused', null, format(direct, null, 'n@check.invalid', '09170000001', day + 10, day + 11, id_doc), 'refused: invalid_guest'),
        (82, 'No ID is refused', null, format(direct, 'Ana', 'n@check.invalid', '09170000001', day + 10, day + 11, null), 'refused: id_required'),
        (83, 'An ID that was never uploaded is refused', null, format(direct, 'Ana', 'n@check.invalid', '09170000001', day + 10, day + 11, 'storage://guest-ids/nothing.png'), 'refused: id_required'),
        (84, 'A visitor can hold one stay', null, format(direct, 'Ana', 'n@check.invalid', '09170000001', day + 10, day + 11, id_doc), '1 rows'),
        (85, 'and a second', null, format(direct, 'Ana', 'n+2@Check.invalid', '09170000002', day + 11, day + 12, id_doc), '1 rows'),
        (86, 'A third with the same email is refused', null, format(direct, 'Ana', 'N+3@check.invalid', '09170000003', day + 12, day + 13, id_doc), 'refused: too_many_holds'),
        (87, 'Other visitors can''t hold more than 3 stays of one unit unpaid', null, format('select public.create_booking(%L, ''Eve'', n || ''e@check.invalid'', ''0918000000'' || n, 1, %L::date + n, %L::date + n + 1, %L) from generate_series(1, 9) n', unit_a, day + 20, day + 20, id_doc), 'refused: too_many_holds'),
        (88, 'Late money is put down for a refund', server, format('select 1 where public.record_payment((select id from public.bookings where guest_id = %L and payment_status = ''expired'' limit 1), ''check'', ''late1'', 100000) = ''refund''', guest_b), '1 rows'),
        (89, 'Told twice, it is still one refund', server, format('select 1 from (select public.record_payment((select id from public.bookings where guest_id = %L and payment_status = ''expired'' limit 1), ''check'', ''late1'', 100000)) x, public.refunds where payment_reference = ''late1''', guest_b), '1 rows'),
        (90, 'The admin sees it', boss, 'select 1 from public.admin_refunds() where payment_reference = ''late1''', '1 rows'),
        (91, 'Others don''t', guest_a, 'select * from public.admin_refunds()', 'refused: admins only'),
        (92, 'Nobody reads the refunds table', guest_a, 'select * from public.refunds', 'refused: permission denied%'),
        (93, 'Nobody records a payment', guest_a, 'select public.record_payment(id, ''x'', ''x'', 1) from public.my_bookings()', 'refused: permission denied%'),
        (94, 'One refund call gets the money to send back', server, 'select * from public.claim_refund(''check'', ''late1'')', '1 rows'),
        (941, 'A second call at the same time gets nothing', server, 'select * from public.claim_refund(''check'', ''late1'')', '0 rows'),
        -- door numbers
        (95, 'Visitors can''t read the door number', null, 'select unit_number from public.units', 'refused: permission denied%'),
        (96, 'Nor can other hosts', host_b, 'select unit_number from public.units', 'refused: permission denied%'),
        (97, 'The host can', host_a, 'select 1 from public.my_units() where unit_number = ''512''', '1 rows'),
        (98, 'A guest who has not paid can''t', guest_a, 'select * from public.guest_unit_numbers(array(select access_token from public.my_bookings()))', '0 rows'),
        (99, '(set up: guest_a pays for a stay)', server, format('select public.confirm_payment(id, ''check'', ''r2'', total_php) from public.bookings where guest_id = %L and payment_status = ''pending_payment''', guest_a), '1 rows'),
        (100, 'A guest who paid can', guest_a, 'select * from public.guest_unit_numbers(array(select access_token from public.my_bookings()))', '1 rows'),
        -- buildings and inquiries
        (70, 'A user can''t add an invented building', host_a, format('select public.add_tower(%L, ''osm-way-1'', ''Fake'', ''Makati'', ''Makati'', 14.55, 121.02, 10)', host_a), 'refused: permission denied%'),
        (71, 'Five inquiries from one address are fine', null, format('insert into public.inquiries (unit_id, name, email, phone) select %L, ''x'', ''a@check.invalid'', ''0917000000'' from generate_series(1, 5)', unit_r), '5 rows'),
        (72, 'The sixth is refused', null, format('insert into public.inquiries (unit_id, name, email, phone) values (%L, ''x'', ''A@check.invalid'', ''0917000000'')', unit_r), 'refused: too_many_inquiries'),
        (73, 'So are 60 from different addresses', null, format('insert into public.inquiries (unit_id, name, email, phone) select %L, ''x'', n || ''@check.invalid'', ''0917000000'' from generate_series(1, 60) n', unit_r), 'refused: too_many_inquiries'),
        (74, 'A staycation can be asked about with dates', null, format('insert into public.inquiries (unit_id, name, email, phone, check_in, check_out, guests) values (%L, ''x'', ''s@check.invalid'', ''0917000000'', %L, %L, 2)', unit_a, day, day + 2), '1 rows'),
        (75, 'Not without dates', null, format('insert into public.inquiries (unit_id, name, email, phone) values (%L, ''x'', ''s@check.invalid'', ''0917000000'')', unit_a), 'refused: new row violates row-level security%'),
        (76, 'Nor with dates the wrong way round', null, format('insert into public.inquiries (unit_id, name, email, phone, check_in, check_out, guests) values (%L, ''x'', ''s@check.invalid'', ''0917000000'', %L, %L, 2)', unit_a, day + 2, day), 'refused: %inquiries_stay_check%'),
        (77, 'Other hosts can''t read it', host_b, 'select * from public.inquiries', '0 rows'),
        (78, 'Its host can', host_a, 'select * from public.inquiries where check_in is not null', '1 rows')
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
