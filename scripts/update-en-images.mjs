// Builds data/en-images.json: pictures for English cards that TCGdex has no
// picture for (e.g. the Trainer Gallery and Galarian Gallery sets), taken
// from TCGplayer's catalogue through tcgcsv.com, like update-ja-images.mjs.
//
//   node scripts/update-en-images.mjs
//
// Sets are matched by name ("Lost Origin Trainer Gallery" =
// "SWSH11: Lost Origin Trainer Gallery"), by abbreviation, or by the table
// below; cards by their number ("TG01", "GG23", "025"), or by their name
// where the numbers differ (Celebrations Classic Collection) and the name is
// unique in the set.
// TCG Pocket sets (digital only) aren't on TCGplayer and stay without one.

import { readFile, writeFile, mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const TCGDEX = "https://api.tcgdex.net/v2";
const TCGCSV = "https://tcgcsv.com/tcgplayer/3"; // 3 = Pokémon (English)
const root = join(dirname(fileURLToPath(import.meta.url)), "..");

// TCGdex set id -> TCGplayer group ids, where names don't match
const GROUP_OVERRIDES = {
  smp: [1861],
  swshp: [2545],
  svp: [22872],
  mep: [24451],
  mee: [24461],
  sve: [24382],
  xyp: [1451],
  bwp: [1407],
  hgssp: [1453],
  dpp: [1421],
  basep: [1418],
  "30th-c": [24837],
  "2011bw": [1401],
  "2012bw": [1427],
  "2014xy": [1692],
  "2015xy": [1694],
  "2016xy": [3087],
  "2017sm": [2148],
  "2018sm": [2364],
  "2019sm": [2555],
  "2021swsh": [2782],
  "2022swsh": [3150],
  "2023sv": [23306],
  "2024sv": [24163],
};

async function getJson(url) {
  for (let attempt = 1; ; attempt++) {
    try {
      const response = await fetch(url, { headers: { "User-Agent": "traq-image-script" } });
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

// "006" / "6" / "TG01/TG30" -> "6" / "tg1"
function normalizeNumber(text) {
  const value = String(text || "").split("/")[0].trim().toLowerCase();
  const match = /^([a-z]*)0*(\d+)([a-z]*)$/.exec(value);
  return match ? `${match[1]}${match[2]}${match[3]}` : value;
}

const plain = (text) => String(text || "").toLowerCase().replace(/&/g, "and").replace(/[^a-z0-9]/g, "");

const setIdOf = (card) =>
  card.localId && card.id.endsWith(`-${card.localId}`)
    ? card.id.slice(0, -(card.localId.length + 1))
    : card.id.slice(0, card.id.lastIndexOf("-"));

// ---------- What's missing ----------

const enCards = await getJson(`${TCGDEX}/en/cards`);
const missingBySet = new Map();
enCards
  .filter((card) => !card.image)
  .forEach((card) => {
    const set = setIdOf(card);
    if (!missingBySet.has(set)) missingBySet.set(set, []);
    missingBySet.get(set).push(card);
  });
const missingCount = [...missingBySet.values()].flat().length;
console.log(`TCGdex: ${enCards.length} English cards, ${missingCount} without a picture in ${missingBySet.size} sets`);

// ---------- Set matching ----------

const enSets = await getJson(`${TCGDEX}/en/sets`);
const setName = new Map(enSets.map((set) => [set.id, set.name]));
let abbreviations = {};
try {
  abbreviations = JSON.parse(await readFile(join(root, "data", "set-dates.json"), "utf8")).abbr?.en || {};
} catch {
  // no abbreviations then
}

const groups = (await getJson(`${TCGCSV}/groups`)).results;
const byName = new Map();
const byAbbreviation = new Map();
groups.forEach((group) => {
  const add = (map, key) => {
    if (!key) return;
    if (!map.has(key)) map.set(key, []);
    if (!map.get(key).includes(group.groupId)) map.get(key).push(group.groupId);
  };
  add(byName, plain(group.name));
  add(byName, plain(group.name.replace(/^[A-Za-z0-9]+:\s*/, ""))); // "SWSH11: Lost Origin" -> "Lost Origin"
  add(byAbbreviation, plain(group.abbreviation));
});

function groupsFor(set) {
  if (GROUP_OVERRIDES[set]) return GROUP_OVERRIDES[set];
  return byName.get(plain(setName.get(set))) || byAbbreviation.get(plain(abbreviations[set])) || null;
}

// ---------- Match by number ----------

const result = { updated: new Date().toISOString().slice(0, 10), source: "tcgplayer", cards: {} };
const report = [];
let found = 0;

await forEachLimited([...missingBySet.entries()], 4, async ([set, missing]) => {
  const groupIds = groupsFor(set);
  if (!groupIds) {
    report.push([set, 0, missing.length, "no TCGplayer set"]);
    return;
  }

  const byNumber = new Map();
  const byCardName = new Map(); // plain name -> product ids (plain versions only)
  for (const groupId of groupIds) {
    let products = [];
    try {
      products = (await getJson(`${TCGCSV}/${groupId}/products`)).results;
    } catch (error) {
      console.warn(`Skipped group ${groupId}: ${error.message}`);
    }
    // Plain versions before special ones ("(Cosmos Holo)" etc.)
    const cards = products
      .map((product) => ({
        id: product.productId,
        name: product.name,
        special: /\(|\[/.test(product.name),
        number: (product.extendedData || []).find((item) => item.name === "Number")?.value,
        isCard: (product.extendedData || []).some((item) => item.name === "Rarity" || item.name === "Number"),
      }))
      .filter((product) => product.isCard)
      .sort((a, b) => Number(a.special) - Number(b.special) || a.id - b.id);

    cards.forEach((product) => {
      if (product.number) {
        const number = normalizeNumber(product.number);
        if (!byNumber.has(number)) byNumber.set(number, product.id);
      }
      if (!product.special) {
        const name = plain(product.name.replace(/\s+-\s+\S*\d\S*$/, ""));
        if (!byCardName.has(name)) byCardName.set(name, []);
        byCardName.get(name).push(product.id);
      }
    });
  }

  // Names that appear once in the TCGdex set (so a name match is certain)
  const nameCount = new Map();
  missing.forEach((card) => nameCount.set(plain(card.name), (nameCount.get(plain(card.name)) || 0) + 1));

  const images = {};
  missing.forEach((card) => {
    let id = byNumber.get(normalizeNumber(card.localId));
    if (!id && nameCount.get(plain(card.name)) === 1) {
      const ids = byCardName.get(plain(card.name)) || [];
      if (ids.length === 1) id = ids[0];
    }
    if (id) images[normalizeNumber(card.localId)] = id;
  });

  const count = Object.keys(images).length;
  if (count) result.cards[set] = images;
  found += count;
  report.push([set, count, missing.length, groupIds.join(",")]);
});

report.sort(([a], [b]) => a.localeCompare(b));
report.forEach(([set, count, total, note]) => console.log(`${set.padEnd(12)} ${String(count).padStart(4)} / ${String(total).padEnd(4)} ${note}`));
console.log(`Found pictures for ${found} of ${missingCount} English cards without one`);

result.cards = Object.fromEntries(Object.entries(result.cards).sort(([a], [b]) => a.localeCompare(b)));
const file = join(root, "data", "en-images.json");
await mkdir(dirname(file), { recursive: true });
await writeFile(file, JSON.stringify(result) + "\n");
console.log(`Saved ${file}`);
