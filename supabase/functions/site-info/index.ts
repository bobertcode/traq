// traq: the name and description of an online shop, for Community → Stores.
// Admins paste a shop's website; this reads the page's own name (og:site_name,
// application-name or its title) and description, like a link preview.
// Browsers don't let a page read other sites, so it's done here.
//
// Setup (once): Supabase → Edge Functions → Deploy a new function → via the
// editor, name it "site-info", paste this file, deploy. No keys needed.
// (Without it, the app takes the name from the web address.)
//
// POST { url } with an admin's login (the app sends it) → { url, name, description }

import { createClient } from "jsr:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

// Public websites only: no local names or private / internal addresses
function isPublic(url: URL) {
  if (url.protocol !== "https:" && url.protocol !== "http:") return false;
  if (url.port && !["80", "443"].includes(url.port)) return false;
  const host = url.hostname.toLowerCase();
  if (!host.includes(".") || host.endsWith(".local") || host.endsWith(".internal") || host === "localhost") return false;
  if (/^\[/.test(host) || /^\d+\.\d+\.\d+\.\d+$/.test(host)) return false; // IP addresses
  return true;
}

// "&amp;" → "&", "&#252;" → "ü" …
function decode(text: string) {
  return text
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number(dec)))
    .replace(/&(amp|lt|gt|quot|apos|nbsp);/g, (_, name) => ({ amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " })[name as "amp"])
    .replace(/\s+/g, " ")
    .trim();
}

// <meta property="og:site_name" content="…"> (attributes in any order)
function meta(html: string, key: string) {
  for (const tag of html.match(/<meta\b[^>]*>/gi) ?? []) {
    const name = tag.match(/\b(?:property|name)\s*=\s*["']([^"']+)["']/i)?.[1]?.toLowerCase();
    if (name !== key) continue;
    const content = tag.match(/\bcontent\s*=\s*"([^"]*)"/i)?.[1] ?? tag.match(/\bcontent\s*=\s*'([^']*)'/i)?.[1];
    if (content && decode(content)) return decode(content);
  }
  return "";
}

// "Kofuku.de | Pokémon Karten kaufen" → "Kofuku.de": the part that names the
// site (holds its domain's main word), else the first part
function nameFromTitle(title: string, host: string) {
  const word = host.replace(/^www\./, "").split(".")[0].toLowerCase();
  const parts = title.split(/\s[|–—·•:]\s|\s-\s|:\s/).map((part) => part.trim()).filter(Boolean);
  return parts.find((part) => part.toLowerCase().replace(/[^a-z0-9]/g, "").includes(word.replace(/[^a-z0-9]/g, ""))) ?? parts[0] ?? "";
}

const shorten = (text: string, max: number) => {
  if (text.length <= max) return text;
  const cut = text.slice(0, max - 1);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), max / 2)).trim()}…`;
};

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
  if (!isPublic(url)) return reply({ error: "Only public websites can be read" }, 400);

  try {
    // Follow redirects by hand, so each address is checked too
    let response: Response | null = null;
    for (let hop = 0; hop < 5; hop++) {
      response = await fetch(url, {
        redirect: "manual",
        signal: AbortSignal.timeout(8000),
        headers: {
          "User-Agent": "Mozilla/5.0 (compatible; traq link preview)",
          Accept: "text/html,application/xhtml+xml",
          "Accept-Language": "de,en;q=0.8",
        },
      });
      const next = response.status >= 300 && response.status < 400 ? response.headers.get("location") : null;
      if (!next) break;
      await response.body?.cancel();
      url = new URL(next, url);
      if (!isPublic(url)) return reply({ error: "The website sent us somewhere else" }, 400);
    }
    if (!response || !response.ok) return reply({ error: `The website answered ${response?.status ?? "nothing"}` }, 502);
    if (!(response.headers.get("content-type") ?? "").includes("html")) return reply({ error: "That isn't a web page" }, 400);

    // The start of the page is enough (the name is in <head>)
    const reader = response.body!.getReader();
    const decoder = new TextDecoder();
    let html = "";
    while (html.length < 400_000) {
      const { done, value } = await reader.read();
      if (done) break;
      html += decoder.decode(value, { stream: true });
      if (/<\/head>/i.test(html)) break;
    }
    await reader.cancel().catch(() => {});

    const title = decode(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? "");
    // Bot checks (Cloudflare, Amazon…) instead of the shop: nothing to read (the app uses the web address)
    if (/just a moment|attention required|access denied|robot check|captcha|are you a robot|verify you are human|^40\d\b/i.test(title)) {
      return reply({ url: url.href, name: null, description: null, blocked: true });
    }
    const name = meta(html, "og:site_name") || meta(html, "application-name") || nameFromTitle(meta(html, "og:title") || title, url.hostname);
    const description = meta(html, "og:description") || meta(html, "description");

    return reply({
      url: url.href,
      name: shorten(name, 80) || null,
      description: description ? shorten(description, 200) : null,
    });
  } catch (error) {
    return reply({ error: error instanceof Error ? error.message : String(error) }, 502);
  }
});
