// Builds data/cardmarket/*.json: the Cardmarket page of every Pokémon card,
// from Cardmarket's public product catalogue (downloaded daily from their
// S3 bucket). traq uses it for the Cardmarket button in card details.
//
//   node scripts/update-cardmarket.mjs
//
// A Cardmarket card page looks like
//   /en/Pokemon/Products/Singles/Abyss-Eye/Mega-Darkrai-ex-V3-m5114
//                                └ set     └ name         └ V └ code + number
//  - set: the set's English name, read from its sealed products
//    ("Abyss Eye Booster Box" -> "Abyss Eye")
//  - name: the card's English name
//  - V2, V3...: which copy of the identical card (same name and attacks) in
//    that set, in Cardmarket's product order; left out if there's only one
//  - code + number: added by the app (Japanese "m5" + "114", English "MEW" + "006")
// This file stores "set/name-V3" per Cardmarket product id. Sets whose name
// can't be told for sure are left out (their copy numbers can be different
// too, e.g. Base Set editions): the app then opens a search instead.
// Files are split by product id, so the app downloads only a small part.

import { writeFile, mkdir, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const BASE = "https://downloads.s3.cardmarket.com/productCatalog/productList";
const GAME = 6; // Pokémon
const SHARD = 2500; // product ids per file
const root = join(dirname(fileURLToPath(import.meta.url)), "..");

async function getJson(url) {
  const response = await fetch(url, { headers: { "User-Agent": "traq-cardmarket-script" } });
  if (!response.ok) throw new Error(`${response.status} ${url}`);
  return response.json();
}

// "Pokémon Card 151" -> "Pokemon-Card-151", "Reshiram & Charizard GX" -> "Reshiram-Charizard-GX"
const slug = (text) =>
  text
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/['’.]/g, "")
    .replace(/[^A-Za-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

// Words where a sealed product's name stops being the set's name
const PRODUCT_WORDS =
  /\s+(Booster|Box|Case|Display|Pack|Bundle|Blister|Tin|Elite|Premium|Gift|Build|Battle|Starter|Theme|Deck|Collection|Sleeved|Coin|Simplified|Traditional|Chinese|Korean|Japanese|Half|Mini|Enhanced|Expansion Pack|Prerelease|Checklane|Figure|Poster|Binder|Portfolio|Promo|Card Showcase|Set\b).*$/i;

const [singles, sealed] = await Promise.all([
  getJson(`${BASE}/products_singles_${GAME}.json`),
  getJson(`${BASE}/products_nonsingles_${GAME}.json`),
]);
console.log(`Cardmarket catalogue: ${singles.products.length} single cards, ${sealed.products.length} sealed products`);

// ---------- Set names ----------

const sealedNames = new Map();
sealed.products.forEach((product) => {
  if (!sealedNames.has(product.idExpansion)) sealedNames.set(product.idExpansion, []);
  sealedNames.get(product.idExpansion).push(product.name);
});

const expansionName = new Map();
sealedNames.forEach((names, idExpansion) => {
  const counts = new Map();
  names
    .map((name) => name.replace(PRODUCT_WORDS, "").trim())
    .filter((name) => name.length >= 3)
    .forEach((name) => counts.set(name, (counts.get(name) || 0) + 1));
  const best = [...counts].sort((a, b) => b[1] - a[1])[0];
  if (best) expansionName.set(idExpansion, best[0]);
});

// The same name for two sets (e.g. an English and a Japanese "30th
// Celebration", which Cardmarket tells apart as "...-JP"): not sure, leave out
const nameUses = new Map();
expansionName.forEach((name) => nameUses.set(name, (nameUses.get(name) || 0) + 1));
const expansionSlug = new Map();
expansionName.forEach((name, idExpansion) => {
  if (nameUses.get(name) === 1) expansionSlug.set(idExpansion, slug(name));
});
console.log(`Set names: ${expansionSlug.size} sure, ${sealedNames.size - expansionSlug.size} left out (unclear)`);

// ---------- Cards ----------

// Copies of the identical card in a set, in product order
const copies = new Map(); // "expansion|metacard" -> [product ids]
singles.products.forEach((product) => {
  const key = `${product.idExpansion}|${product.idMetacard}`;
  if (!copies.has(key)) copies.set(key, []);
  copies.get(key).push(product.idProduct);
});
copies.forEach((ids) => ids.sort((a, b) => a - b));

const shards = new Map();
let written = 0;
singles.products.forEach((product) => {
  const set = expansionSlug.get(product.idExpansion);
  if (!set) return;
  const name = slug(product.name.split(" [")[0]);
  if (!name) return;
  const same = copies.get(`${product.idExpansion}|${product.idMetacard}`);
  const version = same.length > 1 ? `-V${same.indexOf(product.idProduct) + 1}` : "";

  const shard = Math.floor(product.idProduct / SHARD);
  if (!shards.has(shard)) shards.set(shard, {});
  shards.get(shard)[product.idProduct] = `${set}/${name}${version}`;
  written += 1;
});

const folder = join(root, "data", "cardmarket");
await rm(folder, { recursive: true, force: true });
await mkdir(folder, { recursive: true });
for (const [shard, entries] of shards) {
  await writeFile(join(folder, `${shard}.json`), JSON.stringify(entries) + "\n");
}
await writeFile(
  join(folder, "info.json"),
  JSON.stringify({ updated: new Date().toISOString().slice(0, 10), shardSize: SHARD, products: written }) + "\n",
);
console.log(`Saved ${written} card pages in ${shards.size} files in ${folder}`);
