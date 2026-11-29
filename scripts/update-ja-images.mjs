// Builds data/ja-images.json: pictures for Japanese cards that TCGdex has no
// picture for, taken from TCGplayer's catalogue (through tcgcsv.com, a free
// daily copy of it). The app shows these when TCGdex has no picture.
// It also saves the English name of every Japanese set ("アビスアイ" ->
// "Abyss Eye"), shown next to the Japanese name and searchable.
//
// And data/ja-names.json: the English names of Japanese cards (so "altaria
// ex" finds チルタリスex), plus Japanese promo cards TCGdex doesn't have at
// all (e.g. Kanazawa's Pikachu from the Sword & Shield promos), with their
// TCGplayer picture.
//
//   node scripts/update-ja-images.mjs
//
// How cards are matched:
//  - TCGdex set -> TCGplayer set: by the code in front of TCGplayer's set name
//    ("SV2a: Pokemon Card 151"), or by the table GROUP_OVERRIDES below for
//    sets where the codes differ (promos, very old sets).
//  - card -> card: by card number. The oldest sets have no numbers, so there
//    a card is matched by its Pokémon (Pokédex number), only when that's
//    unambiguous. Unmatched cards keep showing their name.
//
// Unofficial source: if TCGplayer changes things, run this again (or those
// cards go back to showing their name).

import { writeFile, mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const TCGDEX = "https://api.tcgdex.net/v2";
const TCGCSV = "https://tcgcsv.com/tcgplayer/85"; // 85 = Pokémon Japan
const root = join(dirname(fileURLToPath(import.meta.url)), "..");

// TCGdex set id -> TCGplayer group ids, where the codes don't match
const GROUP_OVERRIDES = {
  "SV-P": [23779],
  "M-P": [24423],
  "S-P": [23876],
  "SM-P": [23881],
  "XY-P": [23908],
  "BW-P": [24342],
  VS1: [24180],
  web1: [24141],
  E1: [23730],
  E2: [23731],
  E3: [23732],
  E4: [23733],
  E5: [23734],
  SM1p: [23880, 23692],
  SM2p: [23693],
  SM3p: [23694],
  SM4p: [23707],
  SM5p: [23695],
  BW8a: [23904],
  neo1: [23727],
  neo2: [23728],
  neo3: [23720],
  neo4: [23729],
  PCG1: [24117],
  PCG2: [24114],
  PCG3: [24135],
  PCG4: [24103],
  PCG5: [24101],
  PCG6: [24085],
  PCG7: [24084],
  PCG8: [24099],
  PCG9: [24090],
  PMCG1: [23721], // (23740 "No Rarity" would make every Pokémon appear twice)
  PMCG2: [23722],
  PMCG3: [23723],
  PMCG4: [23724],
  PMCG5: [23725],
  PMCG6: [23726],
};

async function getJson(url, options) {
  for (let attempt = 1; ; attempt++) {
    try {
      const response = await fetch(url, { headers: { "User-Agent": "traq-image-script" }, ...options });
      if (!response.ok) throw new Error(`${response.status} ${url}`);
      return await response.json();
    } catch (error) {
      if (attempt >= 3) throw error;
      await new Promise((resolve) => setTimeout(resolve, 1000 * attempt));
    }
  }
}

async function forEachLimited(items, limit, task) {
  const queue = [...items];
  await Promise.all(
    Array.from({ length: limit }, async () => {
      while (queue.length) await task(queue.shift());
    }),
  );
}

// "006" / "6" / "006/165" -> "6"; "SWSH075" stays as it is (lower case)
function normalizeNumber(text) {
  const value = String(text || "").split("/")[0].trim().toLowerCase();
  return /^\d+$/.test(value) ? String(Number(value)) : value;
}

const setIdOf = (card) =>
  card.localId && card.id.endsWith(`-${card.localId}`)
    ? card.id.slice(0, -(card.localId.length + 1))
    : card.id.slice(0, card.id.lastIndexOf("-"));

// ---------- What's missing ----------

const jaCards = await getJson(`${TCGDEX}/ja/cards`);
const missingBySet = new Map();
jaCards
  .filter((card) => !card.image)
  .forEach((card) => {
    const set = setIdOf(card);
    if (!missingBySet.has(set)) missingBySet.set(set, []);
    missingBySet.get(set).push(card);
  });

console.log(
  `TCGdex: ${jaCards.length} Japanese cards, ${[...missingBySet.values()].flat().length} without a picture in ${missingBySet.size} sets`,
);

// ---------- TCGplayer sets ----------

const groups = (await getJson(`${TCGCSV}/groups`)).results;
const groupsByCode = new Map();
groups.forEach((group) => {
  const code = /^([^:]+):/.exec(group.name)?.[1]?.trim().toLowerCase();
  if (!code) return;
  if (!groupsByCode.has(code)) groupsByCode.set(code, []);
  groupsByCode.get(code).push(group.groupId);
});

// ---------- English names of the Japanese sets ----------

const jaSets = await getJson(`${TCGDEX}/ja/sets`);
const groupName = new Map(groups.map((group) => [group.groupId, group.name.replace(/^[^:]+:\s*/, "").trim()]));
const setNames = {};
jaSets.forEach((set) => {
  const groupIds = GROUP_OVERRIDES[set.id] || groupsByCode.get(set.id.toLowerCase());
  if (!groupIds) return;
  // Two TCGplayer sets for one (e.g. two halves): "Spiral Force / Thunder Knuckle"
  const names = [...new Set(groupIds.map((id) => groupName.get(id)).filter(Boolean))];
  if (names.length) setNames[set.id] = names.join(" / ");
});
console.log(`English names for ${Object.keys(setNames).length} of ${jaSets.length} Japanese sets`);

// ---------- Pokédex numbers (only for sets without card numbers) ----------

let englishDex = null; // English card name -> Pokédex number

async function loadEnglishDex() {
  if (englishDex) return englishDex;
  const data = await getJson(`${TCGDEX}/graphql`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "User-Agent": "traq-image-script" },
    body: JSON.stringify({ query: "{ cards { name dexId } }" }),
  });
  englishDex = new Map();
  data.data.cards.forEach((card) => {
    if (card.dexId?.length === 1) englishDex.set(card.name.toLowerCase(), card.dexId[0]);
  });
  return englishDex;
}

// "Dark Charmeleon (Holo)" / "Pikachu - 025" -> "dark charmeleon"
const cleanName = (name) =>
  name.replace(/\s*\(.*?\)\s*/g, " ").replace(/\s+-\s+.*$/, "").trim().toLowerCase();

// "Kanazawa's Pikachu - 144/S-P" -> "Kanazawa's Pikachu" (keeps "(...)" parts)
const englishName = (name) => name.replace(/\s+-\s+\S*\d\S*$/, "").trim();

// Products of a TCGplayer set: cards only, plain versions before special ones
async function productCards(groupIds) {
  const products = [];
  for (const groupId of groupIds) {
    try {
      products.push(...(await getJson(`${TCGCSV}/${groupId}/products`)).results);
    } catch (error) {
      console.warn(`Skipped group ${groupId}: ${error.message}`);
    }
  }
  return products
    .map((product) => {
      const extra = Object.fromEntries((product.extendedData || []).map((item) => [item.name, item.value]));
      return {
        id: product.productId,
        name: product.name,
        rawNumber: extra.Number || "",
        number: extra.Number ? normalizeNumber(extra.Number) : "",
        isCard: Boolean(extra.Number || extra.Rarity),
        special: /\(/.test(product.name),
      };
    })
    .filter((card) => card.isCard && card.id)
    .sort((a, b) => Number(a.special) - Number(b.special) || a.id - b.id);
}

// ---------- Match ----------

const result = { updated: new Date().toISOString().slice(0, 10), source: "tcgplayer", cards: {} };
const names = { updated: result.updated, names: {}, extra: { sets: {}, cards: [] } };
const debug = []; // with TRAQ_DEBUG=<file>: every match with both names, for checking
const report = [];
const usedGroups = new Set();
let found = 0;

// Every TCGdex set (pictures only for cards without one, names for all)
const cardsBySet = new Map();
jaCards.forEach((card) => {
  const set = setIdOf(card);
  if (!cardsBySet.has(set)) cardsBySet.set(set, []);
  cardsBySet.get(set).push(card);
});

await forEachLimited([...cardsBySet.entries()], 4, async ([set, allCards]) => {
  const missing = missingBySet.get(set) || [];
  const groupIds = GROUP_OVERRIDES[set] || groupsByCode.get(set.toLowerCase());
  if (!groupIds) {
    if (missing.length) report.push([set, 0, missing.length, "no TCGplayer set"]);
    return;
  }
  groupIds.forEach((id) => usedGroups.add(id));

  const cards = await productCards(groupIds);

  const byNumber = new Map();
  const nameOf = new Map(cards.map((card) => [card.id, card.name]));
  cards.forEach((card) => {
    if (card.number && !byNumber.has(card.number)) byNumber.set(card.number, card.id);
  });

  const images = {};
  const setNamesEn = {}; // localId -> English card name
  const unmatched = [];

  allCards.forEach((card) => {
    const id = byNumber.get(normalizeNumber(card.localId));
    if (id) setNamesEn[card.localId] = englishName(nameOf.get(id));
  });

  missing.forEach((card) => {
    const id = byNumber.get(normalizeNumber(card.localId));
    if (id) images[normalizeNumber(card.localId)] = id;
    else unmatched.push(card);
  });

  // No numbers on TCGplayer (oldest sets): match by Pokémon, when unambiguous
  const unnumbered = cards.filter((card) => !card.number);
  if (unmatched.length && unnumbered.length) {
    const dex = await loadEnglishDex();
    const productsByDex = new Map();
    unnumbered.forEach((card) => {
      const number = dex.get(cleanName(card.name));
      if (number === undefined) return;
      if (!productsByDex.has(number)) productsByDex.set(number, []);
      productsByDex.get(number).push(card.id);
    });

    const cardsByDex = new Map();
    await forEachLimited(unmatched, 6, async (card) => {
      try {
        const full = await getJson(`${TCGDEX}/ja/cards/${encodeURIComponent(card.id)}`);
        if (full.dexId?.length !== 1) return;
        if (!cardsByDex.has(full.dexId[0])) cardsByDex.set(full.dexId[0], []);
        cardsByDex.get(full.dexId[0]).push(card);
      } catch {
        // leave it unmatched
      }
    });

    cardsByDex.forEach((tcgdexCards, number) => {
      const productIds = productsByDex.get(number) || [];
      if (tcgdexCards.length === 1 && productIds.length === 1) {
        images[normalizeNumber(tcgdexCards[0].localId)] = productIds[0];
        setNamesEn[tcgdexCards[0].localId] = englishName(nameOf.get(productIds[0]));
      }
    });
  }

  missing.forEach((card) => {
    const id = images[normalizeNumber(card.localId)];
    if (id) debug.push({ set, id: card.id, name: card.name, product: nameOf.get(id) });
  });

  const byNumberOrder = ([a], [b]) => a.localeCompare(b, "en", { numeric: true });
  const count = Object.keys(images).length;
  if (count) result.cards[set] = Object.fromEntries(Object.entries(images).sort(byNumberOrder));
  if (Object.keys(setNamesEn).length) names.names[set] = Object.fromEntries(Object.entries(setNamesEn).sort(byNumberOrder));
  found += count;
  if (missing.length) report.push([set, count, missing.length, groupIds.join(",")]);
});

// ---------- Japanese promos TCGdex doesn't have ----------
// TCGplayer promo sets that no TCGdex set uses: their cards become extra
// cards in traq (English name, set, number, TCGplayer picture).

const promoGroups = groups.filter((group) => /promo/i.test(group.name) && !usedGroups.has(group.groupId));
await forEachLimited(promoGroups, 4, async (group) => {
  // "S-P: Sword & Shield Promos" -> "S-P"; "DPt-P Promotional cards" -> "DPt-P"
  const code =
    /^([^:]+):/.exec(group.name)?.[1]?.trim() ||
    /^(\S+)\s+Promo/i.exec(group.name)?.[1] ||
    group.abbreviation ||
    `TP${group.groupId}`;
  const cards = (await productCards([group.groupId])).filter((card) => card.rawNumber);
  if (!cards.length) return;

  names.extra.sets[code] = {
    name: group.name.replace(/^[^:]+:\s*/, "").trim(),
    date: (group.publishedOn || "").slice(0, 10),
  };

  const seen = new Set();
  cards.forEach((card) => {
    const localId = card.rawNumber.split("/")[0].trim();
    if (!localId || seen.has(localId)) return; // plain version only
    seen.add(localId);
    names.extra.cards.push([code, localId, englishName(card.name), card.id]);
  });
});
names.extra.cards.sort((a, b) => a[0].localeCompare(b[0]) || a[1].localeCompare(b[1], "en", { numeric: true }));
console.log(
  `English names for ${Object.values(names.names).reduce((sum, set) => sum + Object.keys(set).length, 0)} Japanese cards; ` +
    `${names.extra.cards.length} extra promo cards in ${Object.keys(names.extra.sets).length} promo sets`,
);

report.sort(([a], [b]) => a.localeCompare(b));
report.forEach(([set, count, total, note]) => console.log(`${set.padEnd(8)} ${String(count).padStart(4)} / ${String(total).padEnd(4)} ${note}`));
console.log(`Found pictures for ${found} of ${[...missingBySet.values()].flat().length} cards without one`);

result.cards = Object.fromEntries(Object.entries(result.cards).sort(([a], [b]) => a.localeCompare(b)));
result.setNames = Object.fromEntries(Object.entries(setNames).sort(([a], [b]) => a.localeCompare(b)));
const file = join(root, "data", "ja-images.json");
await mkdir(dirname(file), { recursive: true });
await writeFile(file, JSON.stringify(result) + "\n");
console.log(`Saved ${file}`);

names.names = Object.fromEntries(Object.entries(names.names).sort(([a], [b]) => a.localeCompare(b)));
const namesFile = join(root, "data", "ja-names.json");
await writeFile(namesFile, JSON.stringify(names) + "\n");
console.log(`Saved ${namesFile}`);
if (process.env.TRAQ_DEBUG) await writeFile(process.env.TRAQ_DEBUG, JSON.stringify(debug, null, 1));
