/**
 * Mock catalogue used automatically when Supabase env keys are not configured.
 * Tower coordinates are approximate building locations (verify before launch).
 * Mirrors the seed rows in supabase/schema.sql.
 */
import type { BlockedDate, ListingType, Tower, Unit } from "@/lib/types";
import { addDays, manilaToday } from "@/lib/dates";

export const DEMO_HOST_ID = "00000000-0000-4000-8000-000000000001";
const OTHER_HOST_ID = "00000000-0000-4000-8000-000000000002";

export const MOCK_TOWERS: Tower[] = [
  {
    id: "shore-residences", name: "Shore Residences", area: "Pasay MOA", district: "Mall of Asia Complex", city: "Pasay",
    lat: 14.5372, lng: 120.9847, total_floors: 20,
    nearby_pois: [
      { name: "SM Mall of Asia", kind: "mall", minutes: 5, mode: "walk" },
      { name: "SM by the Bay", kind: "landmark", minutes: 4, mode: "walk" },
      { name: "MOA EDSA Carousel terminal", kind: "transit", minutes: 9, mode: "walk" },
    ],
  },
  {
    id: "sea-residences", name: "Sea Residences", area: "Pasay MOA", district: "Mall of Asia Complex", city: "Pasay",
    lat: 14.5339, lng: 120.9849, total_floors: 15,
    nearby_pois: [
      { name: "SM Mall of Asia", kind: "mall", minutes: 6, mode: "walk" },
      { name: "MOA Arena", kind: "landmark", minutes: 8, mode: "walk" },
      { name: "MOA EDSA Carousel terminal", kind: "transit", minutes: 10, mode: "walk" },
    ],
  },
  {
    id: "shell-residences", name: "Shell Residences", area: "Pasay MOA", district: "Mall of Asia Complex", city: "Pasay",
    lat: 14.5384, lng: 120.9893, total_floors: 17,
    nearby_pois: [
      { name: "SM Mall of Asia", kind: "mall", minutes: 8, mode: "walk" },
      { name: "MOA EDSA Carousel terminal", kind: "transit", minutes: 6, mode: "walk" },
      { name: "MRT-3 Taft Ave", kind: "transit", minutes: 12, mode: "ride" },
    ],
  },
  {
    id: "air-residences", name: "Air Residences", area: "Makati", district: "Ayala Ave Extension", city: "Makati",
    lat: 14.5583, lng: 121.0122, total_floors: 52,
    nearby_pois: [
      { name: "Cash & Carry Mall", kind: "mall", minutes: 9, mode: "walk" },
      { name: "Ayala Triangle Gardens", kind: "park", minutes: 10, mode: "ride" },
      { name: "MRT-3 Ayala", kind: "transit", minutes: 12, mode: "ride" },
    ],
  },
  {
    id: "gramercy-residences", name: "The Gramercy Residences", area: "Makati", district: "Century City, Poblacion", city: "Makati",
    lat: 14.5655, lng: 121.0279, total_floors: 73,
    nearby_pois: [
      { name: "Century City Mall", kind: "mall", minutes: 2, mode: "walk" },
      { name: "Poblacion bars", kind: "landmark", minutes: 8, mode: "walk" },
      { name: "MRT-3 Buendia", kind: "transit", minutes: 10, mode: "ride" },
    ],
  },
  {
    id: "jazz-residences", name: "Jazz Residences", area: "Makati", district: "Bel-Air", city: "Makati",
    lat: 14.5624, lng: 121.0254, total_floors: 41,
    nearby_pois: [
      { name: "Century City Mall", kind: "mall", minutes: 6, mode: "walk" },
      { name: "Rockwell Power Plant Mall", kind: "mall", minutes: 12, mode: "ride" },
      { name: "MRT-3 Buendia", kind: "transit", minutes: 12, mode: "ride" },
    ],
  },
  {
    id: "one-uptown-residence", name: "One Uptown Residence", area: "BGC", district: "Uptown Bonifacio", city: "Taguig",
    lat: 14.5569, lng: 121.0539, total_floors: 49,
    nearby_pois: [
      { name: "Uptown Mall", kind: "mall", minutes: 2, mode: "walk" },
      { name: "Mitsukoshi BGC", kind: "mall", minutes: 7, mode: "walk" },
      { name: "BGC Bus Uptown stop", kind: "transit", minutes: 4, mode: "walk" },
    ],
  },
  {
    id: "uptown-parksuites", name: "Uptown Parksuites", area: "BGC", district: "Uptown Bonifacio", city: "Taguig",
    lat: 14.5582, lng: 121.055, total_floors: 47,
    nearby_pois: [
      { name: "Uptown Mall", kind: "mall", minutes: 3, mode: "walk" },
      { name: "Uptown Parade", kind: "landmark", minutes: 3, mode: "walk" },
      { name: "BGC Bus Uptown stop", kind: "transit", minutes: 5, mode: "walk" },
    ],
  },
  {
    id: "forbeswood-heights", name: "Forbeswood Heights", area: "BGC", district: "Forbes Town Center", city: "Taguig",
    lat: 14.5531, lng: 121.0451, total_floors: 20,
    nearby_pois: [
      { name: "Burgos Circle", kind: "park", minutes: 3, mode: "walk" },
      { name: "BGC High Street", kind: "mall", minutes: 12, mode: "walk" },
      { name: "Market! Market!", kind: "mall", minutes: 8, mode: "ride" },
    ],
  },
];

const BASE_AMENITIES = ["Fast Wi-Fi", "Air conditioning", "Smart TV", "Hot shower", "Kitchenette"];

type Seed = [
  towerId: string,
  title: string,
  floor: number,
  view: string,
  bedrooms: number,
  rate: number,
  cleaning: number,
  maxGuests: number,
  extras: string[],
  photos: string[],
];

const P = (...names: string[]) => names.map((n) => `/stays/${n}.svg`);

const SEEDS: Seed[] = [
  ["shore-residences", "Bayfront studio steps from MOA", 12, "W · Manila Bay sunset", 0, 2400, 500, 2, ["Pool access", "Balcony"], P("view-bay", "living", "bedroom")],
  ["shore-residences", "1BR with sunset balcony", 18, "W · Manila Bay sunset", 1, 3200, 600, 3, ["Pool access", "Balcony", "Washer"], P("view-bay", "bedroom", "kitchen")],
  ["shore-residences", "Family 2BR near SM by the Bay", 9, "N · MOA Arena & city", 2, 4500, 800, 5, ["Pool access", "Washer", "Parking"], P("living", "bedroom", "pool")],
  ["sea-residences", "Cozy studio by the bay walk", 7, "SW · Bay & palm courtyard", 0, 1900, 400, 2, ["Pool access"], P("living", "pool", "bedroom")],
  ["sea-residences", "Netflix 1BR with bay glimpses", 14, "W · Manila Bay sunset", 1, 2600, 500, 3, ["Pool access", "Balcony", "Netflix"], P("view-bay", "living", "kitchen")],
  ["shell-residences", "Concert-ready studio near MOA Arena", 11, "S · MOA Arena", 0, 2100, 450, 2, ["Pool access", "Netflix"], P("living", "bedroom", "view-city")],
  ["shell-residences", "1BR with balcony and city lights", 16, "E · Pasay city lights", 1, 2900, 550, 3, ["Balcony", "Pool access", "Washer"], P("view-city", "living", "bedroom")],
  ["air-residences", "Skyline studio with gym access", 38, "E · Makati CBD skyline", 0, 2800, 500, 2, ["Gym", "Pool access", "Work desk"], P("view-city", "living", "bedroom")],
  ["air-residences", "High-floor 1BR · Makati lights", 47, "NE · Makati CBD skyline", 1, 3800, 650, 3, ["Gym", "Pool access", "Work desk", "Balcony"], P("view-city", "bedroom", "kitchen")],
  ["air-residences", "Budget studio near Ayala Ave", 22, "W · Manila Bay sunset", 0, 2200, 450, 2, ["Pool access"], P("living", "view-bay", "bedroom")],
  ["gramercy-residences", "Sky-high 1BR above Century City", 62, "N · Rockwell & Pasig River", 1, 4800, 800, 3, ["Infinity pool (rooftop)", "Gym", "Balcony"], P("view-city", "living", "pool")],
  ["gramercy-residences", "Poblacion night-out studio", 40, "W · Manila Bay sunset", 0, 3000, 550, 2, ["Pool access", "Gym", "Netflix"], P("view-bay", "living", "bedroom")],
  ["gramercy-residences", "Penthouse-level loft", 71, "SE · BGC skyline", 1, 6500, 1000, 4, ["Infinity pool (rooftop)", "Gym", "Bathtub", "Balcony"], P("view-city", "bedroom", "pool")],
  ["jazz-residences", "Garden-view studio in Bel-Air", 15, "S · Amenity deck & gardens", 0, 2300, 450, 2, ["Pool access", "Gym"], P("pool", "living", "bedroom")],
  ["jazz-residences", "Work-friendly 1BR with fiber", 28, "E · Makati CBD skyline", 1, 3100, 550, 3, ["Work desk", "Gym", "Pool access"], P("living", "view-city", "kitchen")],
  ["jazz-residences", "2BR group stay near Century City", 33, "N · Rockwell & Pasig River", 2, 5200, 900, 6, ["Washer", "Gym", "Pool access", "Parking"], P("living", "bedroom", "kitchen")],
  ["one-uptown-residence", "Luxe 1BR over Uptown Mall", 36, "W · Makati skyline sunset", 1, 5500, 900, 3, ["Pool access", "Gym", "Bathtub", "Balcony"], P("view-city", "living", "bedroom")],
  ["one-uptown-residence", "Designer studio · BGC lights", 24, "S · BGC Central skyline", 0, 3900, 700, 2, ["Pool access", "Gym", "Netflix"], P("view-city", "bedroom", "pool")],
  ["one-uptown-residence", "2BR sky suite with balcony", 45, "NE · Laguna de Bay sunrise", 2, 8200, 1200, 5, ["Pool access", "Gym", "Balcony", "Washer", "Parking"], P("view-city", "living", "kitchen")],
  ["uptown-parksuites", "Parkside studio near Uptown Parade", 19, "E · Uptown park", 0, 3300, 600, 2, ["Pool access", "Gym"], P("living", "pool", "bedroom")],
  ["uptown-parksuites", "1BR with BGC skyline balcony", 31, "SW · BGC Central skyline", 1, 4400, 750, 3, ["Pool access", "Gym", "Balcony", "Washer"], P("view-city", "bedroom", "kitchen")],
  ["forbeswood-heights", "Leafy 1BR by Burgos Circle", 8, "E · Manila Golf greens", 1, 3500, 650, 3, ["Pool access", "Gym", "Pet-friendly"], P("pool", "living", "bedroom")],
  ["forbeswood-heights", "2BR family home in Forbestown", 14, "S · Forbes Town Center", 2, 5800, 950, 5, ["Pool access", "Washer", "Parking", "Crib"], P("living", "bedroom", "kitchen")],
  ["forbeswood-heights", "Studio for BGC weekenders", 17, "W · Makati skyline sunset", 0, 2700, 500, 2, ["Pool access", "Netflix"], P("view-city", "living", "bedroom")],
];

/** A few units are long-term rentals or for sale (index in SEEDS -> type + title). */
const NON_STAY: Record<number, { type: Exclude<ListingType, "stay">; title: string }> = {
  2: { type: "rent", title: "Furnished 2BR for long-term lease" },
  8: { type: "sale", title: "High-floor 1BR with Makati skyline · for sale" },
  12: { type: "sale", title: "Penthouse-level loft · for sale" },
  15: { type: "rent", title: "2BR near Century City · 1-year lease" },
  17: { type: "rent", title: "Designer studio · monthly lease" },
  18: { type: "sale", title: "2BR sky suite with balcony · for sale" },
  20: { type: "rent", title: "1BR with BGC skyline · monthly lease" },
  22: { type: "sale", title: "2BR family home in Forbestown · for sale" },
};

const AREA_SQM = [26, 40, 68]; // studio, 1BR, 2BR
const PRICE_PER_SQM: Record<string, number> = { "Pasay MOA": 165_000, Makati: 215_000, BGC: 270_000 };

export const MOCK_UNITS: Unit[] = SEEDS.map(
  ([towerId, title, floor, view, bedrooms, rate, cleaning, maxGuests, extras, photos], i) => {
    const id = `${towerId}-u${String(i + 1).padStart(2, "0")}`;
    const area = AREA_SQM[Math.min(bedrooms, 2)] + (i % 4);
    const tower = MOCK_TOWERS.find((t) => t.id === towerId);
    const other = i in NON_STAY ? NON_STAY[i] : undefined;
    const type: ListingType = other?.type ?? "stay";
    return {
      id,
      tower_id: towerId,
      host_id: i % 3 === 2 ? OTHER_HOST_ID : DEMO_HOST_ID,
      title: other?.title ?? title,
      listing_type: type,
      floor_number: floor,
      view_orientation: view,
      bedrooms,
      floor_area_sqm: area,
      nightly_rate_php: type === "stay" ? rate : null,
      cleaning_fee_php: type === "stay" ? cleaning : 0,
      monthly_rent_php: type === "rent" ? Math.round((rate * 11) / 1000) * 1000 : null,
      sale_price_php: type === "sale" ? Math.round((area * (PRICE_PER_SQM[tower?.area ?? "Makati"] ?? 200_000)) / 50_000) * 50_000 : null,
      max_guests: maxGuests,
      amenities: [...BASE_AMENITIES, ...extras],
      photos,
      // A few demo stays point at the local demo feed so iCal sync can be tried offline.
      airbnb_ical_url: type === "stay" && i % 4 === 0 ? `/api/ical/demo-airbnb/${id}` : null,
      last_synced_at: null,
      sync_status: "never",
      sync_error: null,
    };
  },
);

/** Seed some existing blocks relative to today so calendars show real gaps. */
export function mockBlockedDates(today: string = manilaToday()): BlockedDate[] {
  const out: BlockedDate[] = [];
  MOCK_UNITS.filter((u) => u.listing_type === "stay").forEach((u, i) => {
    const a = addDays(today, 2 + (i % 5));
    out.push({
      id: `seed-manual-${u.id}`,
      unit_id: u.id,
      external_uid: `seed-manual-${u.id}`,
      start_date: a,
      end_date: addDays(a, 1 + (i % 3)),
      source: "manual",
      booking_id: null,
      note: "Owner use",
    });
    const b = addDays(today, 10 + (i % 7));
    out.push({
      id: `seed-ical-${u.id}`,
      unit_id: u.id,
      external_uid: `seed-airbnb-${u.id}@airbnb.com`,
      start_date: b,
      end_date: addDays(b, 2 + (i % 4)),
      source: "airbnb_ical",
      booking_id: null,
      note: "Airbnb (Not available)",
    });
  });
  return out;
}
