/**
 * Mock catalogue used automatically when Supabase env keys are not configured.
 * Tower coordinates are approximate building locations (verify before launch).
 * Mirrors the seed rows in supabase/schema.sql.
 */
import type { Area, BlockedDate, ListingType, Tower, Unit } from "@/lib/types";
import { addDays, manilaToday } from "@/lib/dates";

export const DEMO_HOST_ID = "00000000-0000-4000-8000-000000000001";
const OTHER_HOST_ID = "00000000-0000-4000-8000-000000000002";

export const MOCK_TOWERS: Tower[] = [
  {
    id: "shore-residences", name: "Shore Residences", area: "Pasay MOA", district: "Mall of Asia Complex", city: "Pasay",
    lat: 14.5416, lng: 120.98498, total_floors: 20,
    nearby_pois: [
      { name: "SM Mall of Asia", kind: "mall", minutes: 11, mode: "walk" },
      { name: "SM by the Bay", kind: "landmark", minutes: 13, mode: "walk" },
      { name: "MOA EDSA Carousel terminal", kind: "transit", minutes: 9, mode: "walk" },
    ],
  },
  {
    id: "sea-residences", name: "Sea Residences", area: "Pasay MOA", district: "Mall of Asia Complex", city: "Pasay",
    lat: 14.53394, lng: 120.98628, total_floors: 15,
    nearby_pois: [
      { name: "SM Mall of Asia", kind: "mall", minutes: 6, mode: "walk" },
      { name: "MOA Arena", kind: "landmark", minutes: 8, mode: "walk" },
      { name: "MOA EDSA Carousel terminal", kind: "transit", minutes: 10, mode: "walk" },
    ],
  },
  {
    id: "shell-residences", name: "Shell Residences", area: "Pasay MOA", district: "Mall of Asia Complex", city: "Pasay",
    lat: 14.53657, lng: 120.98642, total_floors: 17,
    nearby_pois: [
      { name: "SM Mall of Asia", kind: "mall", minutes: 8, mode: "walk" },
      { name: "MOA EDSA Carousel terminal", kind: "transit", minutes: 6, mode: "walk" },
      { name: "MRT-3 Taft Ave", kind: "transit", minutes: 12, mode: "ride" },
    ],
  },
  {
    id: "air-residences", name: "Air Residences", area: "Makati", district: "Ayala Ave Extension", city: "Makati",
    lat: 14.56244, lng: 121.01457, total_floors: 60,
    nearby_pois: [
      { name: "Cash & Carry Mall", kind: "mall", minutes: 13, mode: "walk" },
      { name: "Ayala Triangle Gardens", kind: "park", minutes: 10, mode: "ride" },
      { name: "MRT-3 Ayala", kind: "transit", minutes: 12, mode: "ride" },
    ],
  },
  {
    id: "gramercy-residences", name: "The Gramercy Residences", area: "Makati", district: "Century City, Poblacion", city: "Makati",
    lat: 14.5656, lng: 121.0284, total_floors: 73,
    nearby_pois: [
      { name: "Century City Mall", kind: "mall", minutes: 2, mode: "walk" },
      { name: "Poblacion bars", kind: "landmark", minutes: 8, mode: "walk" },
      { name: "MRT-3 Buendia", kind: "transit", minutes: 10, mode: "ride" },
    ],
  },
  {
    id: "jazz-residences", name: "Jazz Residences", area: "Makati", district: "Bel-Air", city: "Makati",
    lat: 14.56397, lng: 121.0218, total_floors: 41,
    nearby_pois: [
      { name: "Century City Mall", kind: "mall", minutes: 11, mode: "walk" },
      { name: "Rockwell Power Plant Mall", kind: "mall", minutes: 12, mode: "ride" },
      { name: "MRT-3 Buendia", kind: "transit", minutes: 12, mode: "ride" },
    ],
  },
  {
    id: "one-uptown-residence", name: "One Uptown Residence", area: "BGC", district: "Uptown Bonifacio", city: "Taguig",
    lat: 14.55697, lng: 121.05301, total_floors: 45,
    nearby_pois: [
      { name: "Uptown Mall", kind: "mall", minutes: 2, mode: "walk" },
      { name: "Mitsukoshi BGC", kind: "mall", minutes: 7, mode: "walk" },
      { name: "BGC Bus Uptown stop", kind: "transit", minutes: 4, mode: "walk" },
    ],
  },
  {
    id: "uptown-parksuites", name: "Uptown Parksuites", area: "BGC", district: "Uptown Bonifacio", city: "Taguig",
    lat: 14.55857, lng: 121.05362, total_floors: 47,
    nearby_pois: [
      { name: "Uptown Mall", kind: "mall", minutes: 3, mode: "walk" },
      { name: "Uptown Parade", kind: "landmark", minutes: 3, mode: "walk" },
      { name: "BGC Bus Uptown stop", kind: "transit", minutes: 5, mode: "walk" },
    ],
  },
  {
    id: "forbeswood-heights", name: "Forbeswood Heights", area: "BGC", district: "Forbes Town Center", city: "Taguig",
    lat: 14.55206, lng: 121.04443, total_floors: 18,
    nearby_pois: [
      { name: "Burgos Circle", kind: "park", minutes: 3, mode: "walk" },
      { name: "BGC High Street", kind: "mall", minutes: 12, mode: "walk" },
      { name: "Market! Market!", kind: "mall", minutes: 8, mode: "ride" },
    ],
  },
  {
    id: "exchange-regency", name: "The Exchange Regency", area: "Ortigas", district: "Ortigas Center", city: "Pasig",
    lat: 14.5832, lng: 121.0634, total_floors: 42,
    nearby_pois: [
      { name: "SM Megamall", kind: "mall", minutes: 11, mode: "walk" },
      { name: "Robinsons Galleria", kind: "mall", minutes: 12, mode: "walk" },
      { name: "MRT-3 Ortigas", kind: "transit", minutes: 13, mode: "walk" },
    ],
  },
  {
    id: "ga-tower-1", name: "GA Tower 1", area: "Ortigas", district: "EDSA Boni", city: "Mandaluyong",
    lat: 14.5741, lng: 121.0478, total_floors: 40,
    nearby_pois: [
      { name: "MRT-3 Boni", kind: "transit", minutes: 3, mode: "walk" },
      { name: "SM Megamall", kind: "mall", minutes: 10, mode: "ride" },
      { name: "Greenfield District", kind: "landmark", minutes: 9, mode: "walk" },
    ],
  },
  {
    id: "banhao-tower", name: "Banhao Tower", area: "Binondo", district: "San Nicolas", city: "Manila",
    lat: 14.5978, lng: 120.9702, total_floors: 40,
    nearby_pois: [
      { name: "Binondo Church", kind: "landmark", minutes: 8, mode: "walk" },
      { name: "Lucky Chinatown Mall", kind: "mall", minutes: 11, mode: "walk" },
      { name: "Escolta Street", kind: "landmark", minutes: 12, mode: "walk" },
    ],
  },
  {
    id: "chateau-lorraine", name: "Chateau Lorraine", area: "Binondo", district: "Santa Cruz", city: "Manila",
    lat: 14.6051, lng: 120.9806, total_floors: 22,
    nearby_pois: [
      { name: "LRT-1 Doroteo Jose", kind: "transit", minutes: 3, mode: "walk" },
      { name: "LRT-2 Recto", kind: "transit", minutes: 6, mode: "walk" },
      { name: "Quiapo Church", kind: "landmark", minutes: 11, mode: "walk" },
    ],
  },
  {
    id: "aspire-tower", name: "Aspire Tower", area: "Malate", district: "Malate", city: "Manila",
    lat: 14.5665, lng: 120.9853, total_floors: 48,
    nearby_pois: [
      { name: "Manila Baywalk", kind: "landmark", minutes: 5, mode: "walk" },
      { name: "Robinsons Manila", kind: "mall", minutes: 14, mode: "walk" },
      { name: "LRT-1 Vito Cruz", kind: "transit", minutes: 7, mode: "ride" },
    ],
  },
  {
    id: "mahogany-tower", name: "Mahogany Tower", area: "Malate", district: "Paco", city: "Manila",
    lat: 14.5855, lng: 120.9965, total_floors: 19,
    nearby_pois: [
      { name: "Paco Park", kind: "park", minutes: 13, mode: "walk" },
      { name: "SM City Manila", kind: "mall", minutes: 9, mode: "ride" },
      { name: "LRT-1 United Nations", kind: "transit", minutes: 8, mode: "ride" },
    ],
  },
  {
    id: "the-crestmont", name: "The Crestmont", area: "Quezon City", district: "South Triangle", city: "Quezon City",
    lat: 14.643, lng: 121.0373, total_floors: 49,
    nearby_pois: [
      { name: "MRT-3 Quezon Ave", kind: "transit", minutes: 3, mode: "walk" },
      { name: "Eton Centris", kind: "mall", minutes: 4, mode: "walk" },
      { name: "Tomas Morato restaurants", kind: "landmark", minutes: 9, mode: "ride" },
    ],
  },
  {
    id: "high-park-tower-2", name: "High Park Tower 2", area: "Quezon City", district: "Vertis North", city: "Quezon City",
    lat: 14.6477, lng: 121.0384, total_floors: 48,
    nearby_pois: [
      { name: "Ayala Malls Vertis North", kind: "mall", minutes: 3, mode: "walk" },
      { name: "MRT-3 Quezon Ave", kind: "transit", minutes: 9, mode: "walk" },
      { name: "Ninoy Aquino Parks & Wildlife", kind: "park", minutes: 11, mode: "walk" },
    ],
  },
  {
    id: "manhattan-heights-c", name: "Manhattan Heights Tower C", area: "Cubao", district: "Araneta City", city: "Quezon City",
    lat: 14.6206, lng: 121.0572, total_floors: 31,
    nearby_pois: [
      { name: "Smart Araneta Coliseum", kind: "landmark", minutes: 6, mode: "walk" },
      { name: "Gateway Mall", kind: "mall", minutes: 8, mode: "walk" },
      { name: "LRT-2 Araneta Center-Cubao", kind: "transit", minutes: 8, mode: "walk" },
    ],
  },
  {
    id: "one-beverly-place", name: "One Beverly Place", area: "Cubao", district: "Greenhills", city: "San Juan",
    lat: 14.6045, lng: 121.0526, total_floors: 32,
    nearby_pois: [
      { name: "Greenhills Shopping Center", kind: "mall", minutes: 8, mode: "walk" },
      { name: "MRT-3 Santolan-Annapolis", kind: "transit", minutes: 8, mode: "walk" },
      { name: "Smart Araneta Coliseum", kind: "landmark", minutes: 12, mode: "ride" },
    ],
  },
  {
    id: "studio-city-tower-1", name: "Studio City Tower 1", area: "Alabang", district: "Filinvest City", city: "Muntinlupa",
    lat: 14.4245, lng: 121.0343, total_floors: 18,
    nearby_pois: [
      { name: "Festival Mall", kind: "mall", minutes: 13, mode: "walk" },
      { name: "Alabang Town Center", kind: "mall", minutes: 6, mode: "ride" },
      { name: "South Station bus terminal", kind: "transit", minutes: 9, mode: "ride" },
    ],
  },
  {
    id: "mondrian-residences", name: "Mondrian Residences", area: "Alabang", district: "Filinvest City", city: "Muntinlupa",
    lat: 14.4191, lng: 121.0353, total_floors: 22,
    nearby_pois: [
      { name: "Festival Mall", kind: "mall", minutes: 8, mode: "walk" },
      { name: "Alabang Town Center", kind: "mall", minutes: 7, mode: "ride" },
      { name: "South Station bus terminal", kind: "transit", minutes: 8, mode: "ride" },
    ],
  },
  {
    id: "livingstone-tower", name: "Livingstone Tower", area: "Mandaluyong", district: "Hulo", city: "Mandaluyong",
    lat: 14.56812, lng: 121.03661, total_floors: 53,
    nearby_pois: [
      { name: "Power Plant Mall", kind: "mall", minutes: 6, mode: "walk" },
      { name: "Hulo Ferry Station", kind: "transit", minutes: 5, mode: "walk" },
      { name: "Makati Poblacion Park", kind: "park", minutes: 5, mode: "walk" },
    ],
  },
  {
    id: "paloverde-tower", name: "Paloverde Tower", area: "Mandaluyong", district: "Malamig", city: "Mandaluyong",
    lat: 14.57549, lng: 121.04335, total_floors: 31,
    nearby_pois: [
      { name: "San Roque Parish Church", kind: "landmark", minutes: 5, mode: "walk" },
      { name: "Mandaluyong City Hall", kind: "landmark", minutes: 8, mode: "ride" },
      { name: "MRT-3 Guadalupe", kind: "transit", minutes: 15, mode: "walk" },
    ],
  },
  {
    id: "little-baguio-terraces-1", name: "Little Baguio Terraces Tower 1", area: "San Juan", district: "N. Domingo Street", city: "San Juan",
    lat: 14.61036, lng: 121.0302, total_floors: 24,
    nearby_pois: [
      { name: "Ermitaño Linear Park", kind: "park", minutes: 4, mode: "walk" },
      { name: "Robinsons Magnolia", kind: "mall", minutes: 14, mode: "walk" },
      { name: "Mount Carmel Shrine", kind: "landmark", minutes: 7, mode: "walk" },
    ],
  },
  {
    id: "west-residences", name: "West Residences", area: "San Juan", district: "Pasadena", city: "San Juan",
    lat: 14.60706, lng: 121.03439, total_floors: 38,
    nearby_pois: [
      { name: "Mary the Queen Parish Church", kind: "landmark", minutes: 14, mode: "walk" },
      { name: "Robinsons Magnolia", kind: "mall", minutes: 14, mode: "walk" },
      { name: "Sunshine Plaza", kind: "mall", minutes: 13, mode: "walk" },
    ],
  },
  {
    id: "the-grove-tower-c", name: "The Grove Tower C", area: "Pasig", district: "Ugong", city: "Pasig",
    lat: 14.58632, lng: 121.08153, total_floors: 36,
    nearby_pois: [
      { name: "The Marketplace", kind: "mall", minutes: 3, mode: "walk" },
      { name: "SM Center Pasig", kind: "mall", minutes: 8, mode: "walk" },
      { name: "Opus Mall", kind: "mall", minutes: 12, mode: "walk" },
    ],
  },
  {
    id: "the-grove-tower-a", name: "The Grove Tower A", area: "Pasig", district: "Ugong", city: "Pasig",
    lat: 14.58609, lng: 121.08238, total_floors: 25,
    nearby_pois: [
      { name: "The Marketplace", kind: "mall", minutes: 4, mode: "walk" },
      { name: "Bridgetowne Obstacle Park", kind: "park", minutes: 15, mode: "walk" },
      { name: "Opus Mall", kind: "mall", minutes: 13, mode: "walk" },
    ],
  },
  {
    id: "valderama-tower", name: "Valderama Tower", area: "Marikina", district: "Santo Niño", city: "Marikina",
    lat: 14.63515, lng: 121.10492, total_floors: 19,
    nearby_pois: [
      { name: "Blue Wave Mall", kind: "mall", minutes: 7, mode: "walk" },
      { name: "Marikina Sports Complex", kind: "landmark", minutes: 10, mode: "walk" },
      { name: "Marikina River Park", kind: "park", minutes: 13, mode: "ride" },
    ],
  },
  {
    id: "cordova-tower", name: "Cordova Tower", area: "Marikina", district: "Santo Niño", city: "Marikina",
    lat: 14.6362, lng: 121.10117, total_floors: 12,
    nearby_pois: [
      { name: "Blue Wave Mall", kind: "mall", minutes: 2, mode: "walk" },
      { name: "Marikina Sports Complex", kind: "landmark", minutes: 5, mode: "walk" },
      { name: "Marikina City Hall", kind: "landmark", minutes: 7, mode: "walk" },
    ],
  },
  {
    id: "torre-de-florencia", name: "Torre de Florencia", area: "Caloocan", district: "Monumento", city: "Caloocan",
    lat: 14.65403, lng: 120.98293, total_floors: 22,
    nearby_pois: [
      { name: "SM City Grand Central", kind: "mall", minutes: 3, mode: "walk" },
      { name: "LRT-1 Monumento", kind: "transit", minutes: 2, mode: "walk" },
      { name: "Araneta Square Mall", kind: "mall", minutes: 5, mode: "walk" },
    ],
  },
  {
    id: "sun-suites-residences", name: "Sun Suites Residences", area: "Valenzuela", district: "MacArthur Highway", city: "Valenzuela",
    lat: 14.67551, lng: 120.9808, total_floors: 4,
    nearby_pois: [
      { name: "National Shrine of Our Lady of Fatima", kind: "landmark", minutes: 12, mode: "walk" },
      { name: "Valenzuela Family Park", kind: "park", minutes: 10, mode: "ride" },
      { name: "Ever Supermarket", kind: "mall", minutes: 5, mode: "walk" },
    ],
  },
  {
    id: "bayview-international-1", name: "Bayview International Tower 1", area: "Parañaque", district: "Roxas Boulevard, Tambo", city: "Parañaque",
    lat: 14.51894, lng: 120.99406, total_floors: 20,
    nearby_pois: [
      { name: "Ayala Malls Manila Bay", kind: "mall", minutes: 14, mode: "walk" },
      { name: "Solaire Resort", kind: "landmark", minutes: 9, mode: "ride" },
      { name: "Palacio de Memoria", kind: "landmark", minutes: 2, mode: "walk" },
    ],
  },
  {
    id: "chateau-de-baie", name: "Chateau de Baie", area: "Parañaque", district: "Roxas Boulevard, Baclaran", city: "Parañaque",
    lat: 14.52758, lng: 120.99404, total_floors: 21,
    nearby_pois: [
      { name: "Ayala Malls Manila Bay", kind: "mall", minutes: 11, mode: "walk" },
      { name: "Solaire Resort", kind: "landmark", minutes: 9, mode: "ride" },
      { name: "NAIA Terminal 4", kind: "transit", minutes: 12, mode: "walk" },
    ],
  },
  {
    id: "south-residences-1", name: "South Residences Tower 1", area: "Las Piñas", district: "Almanza Uno", city: "Las Piñas",
    lat: 14.43065, lng: 121.0101, total_floors: 15,
    nearby_pois: [
      { name: "SM Southmall", kind: "mall", minutes: 7, mode: "walk" },
      { name: "The Village Square", kind: "mall", minutes: 8, mode: "ride" },
      { name: "Las Piñas Doctors Hospital", kind: "landmark", minutes: 13, mode: "walk" },
    ],
  },
  {
    id: "elizabeth-tower-2", name: "Elizabeth Tower 2", area: "Pateros", district: "Ususan", city: "Taguig",
    lat: 14.5361, lng: 121.07196, total_floors: 6,
    nearby_pois: [
      { name: "Garden of Memories", kind: "park", minutes: 5, mode: "walk" },
      { name: "Pateros Coliseum", kind: "landmark", minutes: 10, mode: "walk" },
      { name: "Plaza de Borja, Pateros", kind: "landmark", minutes: 8, mode: "ride" },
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
  ["exchange-regency", "Ortigas skyline 1BR near Megamall", 32, "W · Ortigas Center skyline", 1, 3300, 600, 3, ["Pool access", "Gym", "Balcony"], P("view-city", "living", "bedroom")],
  ["exchange-regency", "Work-week studio on Exchange Road", 18, "N · Meralco & Ortigas Ave", 0, 2300, 450, 2, ["Pool access", "Work desk"], P("living", "view-city", "bedroom")],
  ["ga-tower-1", "MRT-side studio at Boni", 21, "W · Makati skyline sunset", 0, 1900, 400, 2, ["Pool access", "Netflix"], P("view-city", "bedroom", "living")],
  ["ga-tower-1", "2BR family base on EDSA", 27, "E · Ortigas Center skyline", 2, 3900, 750, 5, ["Pool access", "Washer", "Parking"], P("living", "bedroom", "kitchen")],
  ["banhao-tower", "Chinatown food-trip 1BR", 24, "S · Pasig River & Intramuros", 1, 2900, 550, 3, ["Balcony", "Washer"], P("view-city", "living", "kitchen")],
  ["banhao-tower", "High-floor studio over Binondo", 36, "W · Manila Bay sunset", 0, 2400, 450, 2, ["Balcony"], P("view-bay", "living", "bedroom")],
  ["chateau-lorraine", "Budget studio by LRT Doroteo Jose", 9, "E · Santa Cruz rooftops", 0, 1500, 350, 2, ["Netflix"], P("living", "bedroom", "kitchen")],
  ["chateau-lorraine", "Heritage-walk 1BR in Santa Cruz", 16, "S · Quiapo & the Pasig River", 1, 2100, 450, 3, ["Washer"], P("view-city", "bedroom", "living")],
  ["aspire-tower", "Baywalk sunset 1BR", 39, "W · Manila Bay sunset", 1, 3400, 600, 3, ["Pool access", "Gym", "Balcony"], P("view-bay", "living", "pool")],
  ["aspire-tower", "Malate weekender studio", 20, "N · Malate & Ermita rooftops", 0, 2300, 450, 2, ["Pool access", "Gym"], P("view-city", "bedroom", "living")],
  ["mahogany-tower", "Quiet garden 2BR in Paco", 11, "S · Courtyard & gardens", 2, 3000, 650, 5, ["Pool access", "Washer", "Parking"], P("pool", "living", "bedroom")],
  ["mahogany-tower", "Old Manila studio", 15, "W · Rizal Park & the bay", 0, 1700, 400, 2, ["Pool access"], P("living", "view-city", "bedroom")],
  ["the-crestmont", "Studio steps from MRT Quezon Ave", 26, "S · Tomas Morato lights", 0, 2200, 450, 2, ["Pool access", "Gym", "Work desk"], P("view-city", "living", "bedroom")],
  ["the-crestmont", "Skyline 1BR in the Triangle", 43, "SE · Cubao & Ortigas skyline", 1, 3300, 600, 3, ["Pool access", "Gym", "Balcony"], P("view-city", "bedroom", "pool")],
  ["high-park-tower-2", "1BR above Vertis North", 37, "W · SM North & sunset", 1, 3500, 650, 3, ["Pool access", "Gym", "Balcony", "Washer"], P("view-city", "living", "kitchen")],
  ["high-park-tower-2", "Family 2BR by Ayala Malls", 22, "E · Quezon Memorial Circle", 2, 5200, 900, 5, ["Pool access", "Washer", "Parking", "Crib"], P("living", "bedroom", "pool")],
  ["manhattan-heights-c", "Concert-night studio in Araneta City", 19, "W · Araneta City lights", 0, 1900, 400, 2, ["Pool access", "Netflix"], P("view-city", "living", "bedroom")],
  ["manhattan-heights-c", "1BR by Gateway Mall", 28, "S · Ortigas Center skyline", 1, 2700, 500, 3, ["Pool access", "Balcony"], P("view-city", "bedroom", "kitchen")],
  ["one-beverly-place", "Greenhills shopping 1BR", 17, "S · Greenhills & Ortigas", 1, 2900, 550, 3, ["Pool access", "Gym"], P("living", "bedroom", "view-city")],
  ["one-beverly-place", "2BR home in Greenhills", 25, "E · Camp Crame & EDSA", 2, 4400, 800, 5, ["Pool access", "Washer", "Parking"], P("living", "kitchen", "bedroom")],
  ["studio-city-tower-1", "Filinvest City studio", 9, "E · Filinvest City towers", 0, 1800, 400, 2, ["Pool access", "Work desk"], P("living", "pool", "bedroom")],
  ["studio-city-tower-1", "South-side 1BR near the offices", 15, "S · Civic Drive gardens", 1, 2500, 500, 3, ["Pool access", "Balcony"], P("view-city", "living", "bedroom")],
  ["mondrian-residences", "Festival Mall 1BR", 14, "E · Laguna de Bay sunrise", 1, 2700, 500, 3, ["Pool access", "Gym"], P("pool", "living", "bedroom")],
  ["mondrian-residences", "Alabang family 2BR", 19, "W · Alabang village greens", 2, 4100, 750, 5, ["Pool access", "Washer", "Parking"], P("living", "bedroom", "kitchen")],
  ["livingstone-tower", "Pasig River 1BR across from Rockwell", 34, "S · Rockwell & Pasig River", 1, 3600, 650, 3, ["Pool access", "Gym", "Balcony"], P("view-city", "living", "bedroom")],
  ["livingstone-tower", "Sky-high studio over the river", 47, "W · Makati skyline sunset", 0, 2900, 550, 2, ["Pool access", "Gym", "Netflix"], P("view-city", "bedroom", "pool")],
  ["paloverde-tower", "2BR family base in Malamig", 18, "E · EDSA & BGC skyline", 2, 3700, 750, 5, ["Pool access", "Washer", "Parking"], P("living", "bedroom", "kitchen")],
  ["paloverde-tower", "Weekend studio near Boni", 25, "S · Makati & Rockwell skyline", 0, 1900, 400, 2, ["Pool access"], P("living", "view-city", "bedroom")],
  ["little-baguio-terraces-1", "N. Domingo studio with city view", 16, "E · Greenhills & Ortigas", 0, 1800, 400, 2, ["Pool access", "Netflix"], P("view-city", "living", "bedroom")],
  ["little-baguio-terraces-1", "Little Baguio 1BR for two", 21, "W · Santa Mesa & Manila sunset", 1, 2500, 500, 3, ["Pool access", "Washer"], P("living", "bedroom", "kitchen")],
  ["west-residences", "High-floor 1BR in San Juan", 33, "E · Ortigas Center skyline", 1, 3400, 600, 3, ["Pool access", "Gym", "Balcony"], P("view-city", "living", "bedroom")],
  ["west-residences", "Quiet studio near Greenhills", 14, "S · San Juan rooftops", 0, 2200, 450, 2, ["Pool access", "Work desk"], P("living", "bedroom", "kitchen")],
  ["the-grove-tower-c", "1BR over the Marikina River", 29, "E · Marikina River & Sierra Madre", 1, 3300, 600, 3, ["Pool access", "Gym", "Balcony"], P("view-city", "living", "pool")],
  ["the-grove-tower-c", "2BR garden home on C-5", 12, "W · Ortigas Center skyline", 2, 4900, 850, 5, ["Pool access", "Washer", "Parking", "Crib"], P("pool", "living", "bedroom")],
  ["the-grove-tower-a", "Studio near Opus Mall", 19, "N · Bridgetowne & Eastwood", 0, 2100, 450, 2, ["Pool access", "Gym"], P("living", "pool", "bedroom")],
  ["the-grove-tower-a", "Work-week 1BR by C-5", 23, "W · Ortigas Center skyline", 1, 2900, 550, 3, ["Pool access", "Work desk"], P("view-city", "bedroom", "kitchen")],
  ["valderama-tower", "Marikina 1BR with mountain view", 16, "E · Sierra Madre sunrise", 1, 2200, 450, 3, ["Pool access", "Balcony"], P("view-city", "living", "bedroom")],
  ["valderama-tower", "Family 2BR in Santo Niño", 9, "S · Marikina Valley", 2, 3100, 650, 5, ["Pool access", "Washer", "Parking"], P("living", "bedroom", "kitchen")],
  ["cordova-tower", "Shoe Capital studio", 8, "W · Marikina River & Loyola", 0, 1500, 350, 2, ["Pool access"], P("living", "bedroom", "pool")],
  ["cordova-tower", "1BR near Blue Wave", 11, "N · Marikina rooftops", 1, 1900, 400, 3, ["Pool access", "Netflix"], P("bedroom", "living", "kitchen")],
  ["torre-de-florencia", "Monumento studio by the LRT", 18, "N · Bonifacio Monument & EDSA", 0, 1600, 350, 2, ["Netflix", "Work desk"], P("view-city", "living", "bedroom")],
  ["torre-de-florencia", "High-floor 1BR in Grace Park", 21, "W · Manila Bay sunset", 1, 2100, 450, 3, ["Balcony", "Washer"], P("view-bay", "bedroom", "kitchen")],
  ["sun-suites-residences", "MacArthur Highway studio", 3, "E · Marulas rooftops", 0, 1300, 300, 2, ["Netflix"], P("living", "bedroom", "kitchen")],
  ["sun-suites-residences", "2BR for families near Fatima", 4, "N · Valenzuela rooftops", 2, 2300, 500, 5, ["Washer", "Parking"], P("living", "kitchen", "bedroom")],
  ["bayview-international-1", "Layover studio near NAIA", 12, "W · Entertainment City & the bay", 0, 2100, 450, 2, ["Pool access", "Netflix"], P("view-bay", "living", "bedroom")],
  ["bayview-international-1", "Bayside 1BR on Roxas Boulevard", 18, "W · Manila Bay sunset", 1, 2900, 550, 3, ["Pool access", "Balcony"], P("view-bay", "bedroom", "pool")],
  ["chateau-de-baie", "Sunset 1BR by Ayala Malls", 17, "W · Manila Bay sunset", 1, 3000, 550, 3, ["Pool access", "Gym", "Balcony"], P("view-bay", "living", "bedroom")],
  ["chateau-de-baie", "2BR near Baclaran and the airport", 10, "E · NAIA runway lights", 2, 3900, 750, 5, ["Pool access", "Washer", "Parking"], P("living", "bedroom", "kitchen")],
  ["south-residences-1", "Studio beside SM Southmall", 9, "N · SM Southmall", 0, 1700, 400, 2, ["Pool access"], P("living", "pool", "bedroom")],
  ["south-residences-1", "South-side 1BR with garden view", 13, "S · BF & Almanza greens", 1, 2300, 450, 3, ["Pool access", "Balcony", "Washer"], P("pool", "living", "bedroom")],
  ["elizabeth-tower-2", "Quiet studio near Pateros", 4, "N · Pateros rooftops & BGC skyline", 0, 1500, 350, 2, ["Work desk"], P("view-city", "living", "bedroom")],
  ["elizabeth-tower-2", "2BR ten minutes from BGC", 6, "W · BGC skyline", 2, 2900, 600, 5, ["Washer", "Parking"], P("living", "bedroom", "kitchen")],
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
  25: { type: "rent", title: "Work-week studio · monthly lease" },
  27: { type: "sale", title: "2BR family base on EDSA · for sale" },
  30: { type: "rent", title: "Studio near the University Belt · monthly lease" },
  34: { type: "sale", title: "Quiet garden 2BR in Paco · for sale" },
  37: { type: "rent", title: "Skyline 1BR in the Triangle · 1-year lease" },
  39: { type: "sale", title: "Family 2BR by Ayala Malls · for sale" },
  43: { type: "rent", title: "2BR home in Greenhills · 1-year lease" },
  45: { type: "sale", title: "South-side 1BR near the offices · for sale" },
  50: { type: "rent", title: "2BR family base in Malamig · 1-year lease" },
  53: { type: "sale", title: "Little Baguio 1BR · for sale" },
  57: { type: "sale", title: "2BR garden home on C-5 · for sale" },
  59: { type: "rent", title: "Work-week 1BR by C-5 · monthly lease" },
  63: { type: "rent", title: "1BR near Blue Wave · monthly lease" },
  65: { type: "sale", title: "High-floor 1BR in Grace Park · for sale" },
  67: { type: "rent", title: "2BR near Fatima · 1-year lease" },
  71: { type: "sale", title: "2BR near the airport · for sale" },
};

const AREA_SQM = [26, 40, 68]; // studio, 1BR, 2BR
const PRICE_PER_SQM: Record<Area, number> = {
  "Pasay MOA": 165_000, Makati: 215_000, BGC: 270_000, Ortigas: 190_000, Binondo: 170_000,
  Malate: 160_000, "Quezon City": 185_000, Cubao: 165_000, Alabang: 150_000,
  Mandaluyong: 185_000, "San Juan": 190_000, Pasig: 175_000, Marikina: 120_000, Caloocan: 105_000, Malabon: 90_000,
  Navotas: 85_000, Valenzuela: 90_000, Parañaque: 175_000, "Las Piñas": 120_000, Pateros: 115_000,
};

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
      sale_price_php: type === "sale" ? Math.round((area * PRICE_PER_SQM[tower?.area ?? "Makati"]) / 50_000) * 50_000 : null,
      max_guests: maxGuests,
      amenities: [...BASE_AMENITIES, ...extras],
      photos,
      // A few demo stays point at the local demo feed so iCal sync can be tried offline.
      airbnb_ical_url: type === "stay" && i % 4 === 0 ? `/api/ical/demo-airbnb/${id}` : null,
      unit_number: `${floor}${String((i % 8) + 1).padStart(2, "0")}`,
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
