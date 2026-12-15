-- =============================================================================
-- Manila3D Stays: optional demo listings for a real Supabase project.
-- Loads the same 24 sample units the app shows in demo mode (16 staycations,
-- 4 monthly rentals, 4 units for sale; see data/mock-stays.ts) so the map is not empty.
--
-- How to use:
--   1. Run supabase/schema.sql first.
--   2. Sign in once on the site (/login) so your account exists.
--   3. Optionally put your sign-in email below; if left empty, the earliest account is used.
--   4. Paste this whole file into Supabase SQL Editor and click Run.
-- Safe to run twice: units that already exist (same host, tower, title, floor) are skipped.
-- To remove them later:  delete from public.units where photos[1] like '/stays/%';
-- =============================================================================
do $$
declare
  v_email text := '';            -- e.g. 'you@example.com'
  v_host  uuid;
  v_added integer;
begin
  if v_email <> '' then
    select id into v_host from auth.users where lower(email) = lower(v_email);
  else
    select id into v_host from auth.users order by created_at limit 1;
  end if;
  if v_host is null then
    raise exception 'No account found. Sign in once on the site (/login), then run this again.';
  end if;

  insert into public.profiles (id) values (v_host) on conflict (id) do nothing;
  update public.profiles set role = 'host' where id = v_host and role = 'guest';

  insert into public.units (
    host_id, tower_id, title, listing_type, floor_number, view_orientation, bedrooms,
    floor_area_sqm, nightly_rate_php, cleaning_fee_php, monthly_rent_php, sale_price_php,
    max_guests, amenities, photos
  )
  select v_host, s.tower_id, s.title, s.listing_type, s.floor_number, s.view_orientation, s.bedrooms,
         s.floor_area_sqm, s.nightly_rate_php, s.cleaning_fee_php, s.monthly_rent_php, s.sale_price_php,
         s.max_guests, s.amenities, s.photos
  from (values
    ('shore-residences', 'Bayfront studio steps from MOA', 'stay'::listing_type, 12, 'W · Manila Bay sunset', 0, 26, 2400, 500, null, null, 2, array['Fast Wi-Fi', 'Air conditioning', 'Smart TV', 'Hot shower', 'Kitchenette', 'Pool access', 'Balcony']::text[], array['/stays/view-bay.svg', '/stays/living.svg', '/stays/bedroom.svg']::text[]),
    ('shore-residences', '1BR with sunset balcony', 'stay'::listing_type, 18, 'W · Manila Bay sunset', 1, 41, 3200, 600, null, null, 3, array['Fast Wi-Fi', 'Air conditioning', 'Smart TV', 'Hot shower', 'Kitchenette', 'Pool access', 'Balcony', 'Washer']::text[], array['/stays/view-bay.svg', '/stays/bedroom.svg', '/stays/kitchen.svg']::text[]),
    ('shore-residences', 'Furnished 2BR for long-term lease', 'rent'::listing_type, 9, 'N · MOA Arena & city', 2, 70, null, 0, 50000, null, 5, array['Fast Wi-Fi', 'Air conditioning', 'Smart TV', 'Hot shower', 'Kitchenette', 'Pool access', 'Washer', 'Parking']::text[], array['/stays/living.svg', '/stays/bedroom.svg', '/stays/pool.svg']::text[]),
    ('sea-residences', 'Cozy studio by the bay walk', 'stay'::listing_type, 7, 'SW · Bay & palm courtyard', 0, 29, 1900, 400, null, null, 2, array['Fast Wi-Fi', 'Air conditioning', 'Smart TV', 'Hot shower', 'Kitchenette', 'Pool access']::text[], array['/stays/living.svg', '/stays/pool.svg', '/stays/bedroom.svg']::text[]),
    ('sea-residences', 'Netflix 1BR with bay glimpses', 'stay'::listing_type, 14, 'W · Manila Bay sunset', 1, 40, 2600, 500, null, null, 3, array['Fast Wi-Fi', 'Air conditioning', 'Smart TV', 'Hot shower', 'Kitchenette', 'Pool access', 'Balcony', 'Netflix']::text[], array['/stays/view-bay.svg', '/stays/living.svg', '/stays/kitchen.svg']::text[]),
    ('shell-residences', 'Concert-ready studio near MOA Arena', 'stay'::listing_type, 11, 'S · MOA Arena', 0, 27, 2100, 450, null, null, 2, array['Fast Wi-Fi', 'Air conditioning', 'Smart TV', 'Hot shower', 'Kitchenette', 'Pool access', 'Netflix']::text[], array['/stays/living.svg', '/stays/bedroom.svg', '/stays/view-city.svg']::text[]),
    ('shell-residences', '1BR with balcony and city lights', 'stay'::listing_type, 16, 'E · Pasay city lights', 1, 42, 2900, 550, null, null, 3, array['Fast Wi-Fi', 'Air conditioning', 'Smart TV', 'Hot shower', 'Kitchenette', 'Balcony', 'Pool access', 'Washer']::text[], array['/stays/view-city.svg', '/stays/living.svg', '/stays/bedroom.svg']::text[]),
    ('air-residences', 'Skyline studio with gym access', 'stay'::listing_type, 38, 'E · Makati CBD skyline', 0, 29, 2800, 500, null, null, 2, array['Fast Wi-Fi', 'Air conditioning', 'Smart TV', 'Hot shower', 'Kitchenette', 'Gym', 'Pool access', 'Work desk']::text[], array['/stays/view-city.svg', '/stays/living.svg', '/stays/bedroom.svg']::text[]),
    ('air-residences', 'High-floor 1BR with Makati skyline · for sale', 'sale'::listing_type, 47, 'NE · Makati CBD skyline', 1, 40, null, 0, null, 8600000, 3, array['Fast Wi-Fi', 'Air conditioning', 'Smart TV', 'Hot shower', 'Kitchenette', 'Gym', 'Pool access', 'Work desk', 'Balcony']::text[], array['/stays/view-city.svg', '/stays/bedroom.svg', '/stays/kitchen.svg']::text[]),
    ('air-residences', 'Budget studio near Ayala Ave', 'stay'::listing_type, 22, 'W · Manila Bay sunset', 0, 27, 2200, 450, null, null, 2, array['Fast Wi-Fi', 'Air conditioning', 'Smart TV', 'Hot shower', 'Kitchenette', 'Pool access']::text[], array['/stays/living.svg', '/stays/view-bay.svg', '/stays/bedroom.svg']::text[]),
    ('gramercy-residences', 'Sky-high 1BR above Century City', 'stay'::listing_type, 62, 'N · Rockwell & Pasig River', 1, 42, 4800, 800, null, null, 3, array['Fast Wi-Fi', 'Air conditioning', 'Smart TV', 'Hot shower', 'Kitchenette', 'Infinity pool (rooftop)', 'Gym', 'Balcony']::text[], array['/stays/view-city.svg', '/stays/living.svg', '/stays/pool.svg']::text[]),
    ('gramercy-residences', 'Poblacion night-out studio', 'stay'::listing_type, 40, 'W · Manila Bay sunset', 0, 29, 3000, 550, null, null, 2, array['Fast Wi-Fi', 'Air conditioning', 'Smart TV', 'Hot shower', 'Kitchenette', 'Pool access', 'Gym', 'Netflix']::text[], array['/stays/view-bay.svg', '/stays/living.svg', '/stays/bedroom.svg']::text[]),
    ('gramercy-residences', 'Penthouse-level loft · for sale', 'sale'::listing_type, 71, 'SE · BGC skyline', 1, 40, null, 0, null, 8600000, 4, array['Fast Wi-Fi', 'Air conditioning', 'Smart TV', 'Hot shower', 'Kitchenette', 'Infinity pool (rooftop)', 'Gym', 'Bathtub', 'Balcony']::text[], array['/stays/view-city.svg', '/stays/bedroom.svg', '/stays/pool.svg']::text[]),
    ('jazz-residences', 'Garden-view studio in Bel-Air', 'stay'::listing_type, 15, 'S · Amenity deck & gardens', 0, 27, 2300, 450, null, null, 2, array['Fast Wi-Fi', 'Air conditioning', 'Smart TV', 'Hot shower', 'Kitchenette', 'Pool access', 'Gym']::text[], array['/stays/pool.svg', '/stays/living.svg', '/stays/bedroom.svg']::text[]),
    ('jazz-residences', 'Work-friendly 1BR with fiber', 'stay'::listing_type, 28, 'E · Makati CBD skyline', 1, 42, 3100, 550, null, null, 3, array['Fast Wi-Fi', 'Air conditioning', 'Smart TV', 'Hot shower', 'Kitchenette', 'Work desk', 'Gym', 'Pool access']::text[], array['/stays/living.svg', '/stays/view-city.svg', '/stays/kitchen.svg']::text[]),
    ('jazz-residences', '2BR near Century City · 1-year lease', 'rent'::listing_type, 33, 'N · Rockwell & Pasig River', 2, 71, null, 0, 57000, null, 6, array['Fast Wi-Fi', 'Air conditioning', 'Smart TV', 'Hot shower', 'Kitchenette', 'Washer', 'Gym', 'Pool access', 'Parking']::text[], array['/stays/living.svg', '/stays/bedroom.svg', '/stays/kitchen.svg']::text[]),
    ('one-uptown-residence', 'Luxe 1BR over Uptown Mall', 'stay'::listing_type, 36, 'W · Makati skyline sunset', 1, 40, 5500, 900, null, null, 3, array['Fast Wi-Fi', 'Air conditioning', 'Smart TV', 'Hot shower', 'Kitchenette', 'Pool access', 'Gym', 'Bathtub', 'Balcony']::text[], array['/stays/view-city.svg', '/stays/living.svg', '/stays/bedroom.svg']::text[]),
    ('one-uptown-residence', 'Designer studio · monthly lease', 'rent'::listing_type, 24, 'S · BGC Central skyline', 0, 27, null, 0, 43000, null, 2, array['Fast Wi-Fi', 'Air conditioning', 'Smart TV', 'Hot shower', 'Kitchenette', 'Pool access', 'Gym', 'Netflix']::text[], array['/stays/view-city.svg', '/stays/bedroom.svg', '/stays/pool.svg']::text[]),
    ('one-uptown-residence', '2BR sky suite with balcony · for sale', 'sale'::listing_type, 45, 'NE · Laguna de Bay sunrise', 2, 70, null, 0, null, 18900000, 5, array['Fast Wi-Fi', 'Air conditioning', 'Smart TV', 'Hot shower', 'Kitchenette', 'Pool access', 'Gym', 'Balcony', 'Washer', 'Parking']::text[], array['/stays/view-city.svg', '/stays/living.svg', '/stays/kitchen.svg']::text[]),
    ('uptown-parksuites', 'Parkside studio near Uptown Parade', 'stay'::listing_type, 19, 'E · Uptown park', 0, 29, 3300, 600, null, null, 2, array['Fast Wi-Fi', 'Air conditioning', 'Smart TV', 'Hot shower', 'Kitchenette', 'Pool access', 'Gym']::text[], array['/stays/living.svg', '/stays/pool.svg', '/stays/bedroom.svg']::text[]),
    ('uptown-parksuites', '1BR with BGC skyline · monthly lease', 'rent'::listing_type, 31, 'SW · BGC Central skyline', 1, 40, null, 0, 48000, null, 3, array['Fast Wi-Fi', 'Air conditioning', 'Smart TV', 'Hot shower', 'Kitchenette', 'Pool access', 'Gym', 'Balcony', 'Washer']::text[], array['/stays/view-city.svg', '/stays/bedroom.svg', '/stays/kitchen.svg']::text[]),
    ('forbeswood-heights', 'Leafy 1BR by Burgos Circle', 'stay'::listing_type, 8, 'E · Manila Golf greens', 1, 41, 3500, 650, null, null, 3, array['Fast Wi-Fi', 'Air conditioning', 'Smart TV', 'Hot shower', 'Kitchenette', 'Pool access', 'Gym', 'Pet-friendly']::text[], array['/stays/pool.svg', '/stays/living.svg', '/stays/bedroom.svg']::text[]),
    ('forbeswood-heights', '2BR family home in Forbestown · for sale', 'sale'::listing_type, 14, 'S · Forbes Town Center', 2, 70, null, 0, null, 18900000, 5, array['Fast Wi-Fi', 'Air conditioning', 'Smart TV', 'Hot shower', 'Kitchenette', 'Pool access', 'Washer', 'Parking', 'Crib']::text[], array['/stays/living.svg', '/stays/bedroom.svg', '/stays/kitchen.svg']::text[]),
    ('forbeswood-heights', 'Studio for BGC weekenders', 'stay'::listing_type, 17, 'W · Makati skyline sunset', 0, 29, 2700, 500, null, null, 2, array['Fast Wi-Fi', 'Air conditioning', 'Smart TV', 'Hot shower', 'Kitchenette', 'Pool access', 'Netflix']::text[], array['/stays/view-city.svg', '/stays/living.svg', '/stays/bedroom.svg']::text[])
  ) as s (tower_id, title, listing_type, floor_number, view_orientation, bedrooms, floor_area_sqm,
          nightly_rate_php, cleaning_fee_php, monthly_rent_php, sale_price_php, max_guests, amenities, photos)
  where not exists (
    select 1 from public.units u
    where u.host_id = v_host and u.tower_id = s.tower_id and u.title = s.title and u.floor_number = s.floor_number
  );
  get diagnostics v_added = row_count;
  raise notice 'Added % demo units for host %', v_added, v_host;
end $$;
