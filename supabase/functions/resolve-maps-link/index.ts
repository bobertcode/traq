// traq: where a short Google Maps link leads, for Community → Stores.
// The share button in Google Maps gives links like maps.app.goo.gl/AbC123,
// which only redirect to the full Maps address (with the shop's name and
// address in it). Browsers don't let a page see where a redirect goes, so
// this function follows it and returns the full address. No Google key or
// API is used: it only reads the redirect.
//
// Setup (once): Supabase → Edge Functions → Deploy a new function → via the
// editor, name it "resolve-maps-link", paste this file, deploy.
//
// POST { url } with an admin's login (the app sends it) → { url: "<full address>" }

import { createClient } from "jsr:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

// Only Google's short links are followed (so this can't be used to fetch anything else)
const isShortLink = (url: URL) =>
  url.protocol === "https:" &&
  (url.hostname === "maps.app.goo.gl" ||
    (url.hostname === "goo.gl" && url.pathname.startsWith("/maps")) ||
    url.hostname === "g.co");

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return reply("ok");
  if (request.method !== "POST") return reply({ error: "Use POST" }, 405);

  // Admins only (they're the ones adding shops)
  const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: request.headers.get("Authorization") ?? "" } },
  });
  const { data: admin, error: adminError } = await supabase.rpc("is_admin");
  if (adminError || admin !== true) return reply({ error: "Only admins can look up shops" }, 403);

  let url: URL;
  try {
    url = new URL((await request.json()).url);
  } catch {
    return reply({ error: "That isn't a link" }, 400);
  }
  if (!isShortLink(url)) return reply({ error: "Only short Google Maps links (maps.app.goo.gl/…) are followed" }, 400);

  try {
    // Usually one redirect; stop at the first address that isn't a short link
    for (let hop = 0; hop < 5 && isShortLink(url); hop++) {
      const response = await fetch(url, { redirect: "manual" });
      await response.body?.cancel();
      const next = response.headers.get("location");
      if (!next) return reply({ error: "That short link doesn't lead anywhere (maybe it expired)" }, 404);
      url = new URL(next, url);
    }
    return reply({ url: url.href });
  } catch (error) {
    return reply({ error: error instanceof Error ? error.message : String(error) }, 502);
  }
});
