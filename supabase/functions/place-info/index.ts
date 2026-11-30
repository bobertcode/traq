// traq: details of a shop from Google Maps, for Community → Stores.
// Admins paste a Google Maps link (or just a name + city); this finds the place
// with the Google Places API and returns its address, city, rating and a photo.
//
// Setup (once):
//   1. Google Cloud console: a project with billing, enable "Places API (New)",
//      create an API key (APIs & Services → Credentials), ideally restricted to
//      the Places API (New). Google gives a free monthly amount of requests.
//   2. Supabase → Edge Functions → Deploy a new function → name it "place-info",
//      paste this file, deploy. (Or: supabase functions deploy place-info)
//   3. Supabase → Edge Functions → Secrets: add GOOGLE_MAPS_API_KEY = your key.
//
// POST { url?, name?, address?, city? } with the admin's login (the app sends it)
// → { place_id, name, address, city, rating, rating_count, photo_url, maps_url }

import { createClient } from "jsr:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

const KEY = Deno.env.get("GOOGLE_MAPS_API_KEY") ?? "";
const FIELDS = [
  "id",
  "displayName",
  "shortFormattedAddress",
  "formattedAddress",
  "addressComponents",
  "rating",
  "userRatingCount",
  "photos",
  "googleMapsUri",
];

// Short links (maps.app.goo.gl/…) and Google's cookie page lead to the full
// Maps address, which holds the place's name and position
async function fullMapsUrl(link: string): Promise<URL> {
  let url = new URL(link);
  for (let hop = 0; hop < 6; hop++) {
    if (url.hostname === "consent.google.com" && url.searchParams.get("continue")) {
      url = new URL(url.searchParams.get("continue")!);
      continue;
    }
    if (/(^|\.)google\.[a-z.]+$/.test(url.hostname) && url.pathname.startsWith("/maps")) return url;
    const response = await fetch(url, { redirect: "manual" });
    await response.body?.cancel();
    const next = response.headers.get("location");
    if (!next) return url;
    url = new URL(next, url);
  }
  return url;
}

// What the link says: a place id, a name, a position
function readMapsUrl(url: URL) {
  const placeId = url.searchParams.get("query_place_id") ?? undefined;
  const nameMatch = url.pathname.match(/\/maps\/place\/([^/@]+)/);
  const name = nameMatch
    ? decodeURIComponent(nameMatch[1].replace(/\+/g, " "))
    : url.searchParams.get("query") ?? url.searchParams.get("q") ?? undefined;
  // "!3d52.5!4d13.4" is the place itself, "@52.5,13.4" the middle of the map
  const pin = url.href.match(/!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/) ?? url.href.match(/@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/);
  const position = pin ? { latitude: Number(pin[1]), longitude: Number(pin[2]) } : undefined;
  return { placeId, name, position };
}

async function google(path: string, init: RequestInit, fields: string) {
  const response = await fetch(`https://places.googleapis.com/v1/${path}`, {
    ...init,
    headers: { "X-Goog-Api-Key": KEY, "X-Goog-FieldMask": fields, "Content-Type": "application/json" },
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data?.error?.message ?? `Google answered ${response.status}`);
  return data;
}

// deno-lint-ignore no-explicit-any
type Place = Record<string, any>;

async function findPlace(query: { placeId?: string; text?: string; position?: { latitude: number; longitude: number } }) {
  if (query.placeId) return (await google(`places/${encodeURIComponent(query.placeId)}`, { method: "GET" }, FIELDS.join(","))) as Place;
  if (!query.text) return null;
  const body: Record<string, unknown> = { textQuery: query.text, pageSize: 1 };
  if (query.position) body.locationBias = { circle: { center: query.position, radius: 300 } };
  const data = await google("places:searchText", { method: "POST", body: JSON.stringify(body) }, FIELDS.map((field) => `places.${field}`).join(","));
  return (data.places?.[0] as Place) ?? null;
}

// A small square photo for the card (the address Google gives works without the key)
async function photoOf(place: Place): Promise<string | null> {
  const photo = place.photos?.[0]?.name;
  if (!photo) return null;
  try {
    const response = await fetch(
      `https://places.googleapis.com/v1/${photo}/media?maxWidthPx=240&maxHeightPx=240&skipHttpRedirect=true&key=${KEY}`,
    );
    const data = await response.json();
    return typeof data.photoUri === "string" && data.photoUri.startsWith("https://") ? data.photoUri : null;
  } catch {
    return null;
  }
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return reply("ok");
  if (request.method !== "POST") return reply({ error: "Use POST" }, 405);
  if (!KEY) return reply({ error: "GOOGLE_MAPS_API_KEY isn't set in the Edge Function secrets" }, 500);

  // Admins only (each lookup costs Google requests)
  const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: request.headers.get("Authorization") ?? "" } },
  });
  const { data: admin, error: adminError } = await supabase.rpc("is_admin");
  if (adminError || admin !== true) return reply({ error: "Only admins can look up shops" }, 403);

  try {
    const input = await request.json();
    const typed = [input.name, input.address, input.city].filter((part) => typeof part === "string" && part.trim()).join(", ");

    let fromLink: ReturnType<typeof readMapsUrl> = { placeId: undefined, name: undefined, position: undefined };
    if (typeof input.url === "string" && /^https?:\/\//i.test(input.url)) {
      fromLink = readMapsUrl(await fullMapsUrl(input.url));
    }

    const place = await findPlace({
      placeId: fromLink.placeId,
      text: fromLink.name ?? (typed || undefined),
      position: fromLink.position,
    });
    if (!place) return reply({ error: "Google Maps didn't find that shop" }, 404);

    const components: Place[] = place.addressComponents ?? [];
    const part = (type: string) => components.find((item) => item.types?.includes(type))?.longText;
    const city = part("locality") ?? part("postal_town") ?? part("administrative_area_level_3") ?? null;

    // "Hauptstraße 12, Berlin" → "Hauptstraße 12" (the city is shown on its own)
    let address: string | null = place.shortFormattedAddress ?? place.formattedAddress ?? null;
    if (address && city) address = address.replace(new RegExp(`,\\s*${city.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`), "");

    return reply({
      place_id: place.id ?? null,
      name: place.displayName?.text ?? null,
      address,
      city,
      rating: typeof place.rating === "number" ? Math.round(place.rating * 10) / 10 : null,
      rating_count: typeof place.userRatingCount === "number" ? place.userRatingCount : null,
      photo_url: await photoOf(place),
      maps_url: place.googleMapsUri ?? null,
    });
  } catch (error) {
    return reply({ error: error instanceof Error ? error.message : String(error) }, 502);
  }
});
