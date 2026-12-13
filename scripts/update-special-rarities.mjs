// Builds data/special-rarities.json: every card of the special rarities
// (Gold Star, Prism Star, Shining, Amazing Rare, Radiant, Crystal, LV.X,
// Prime, LEGEND, ACE SPEC) in each language, for the "Special rarities"
// collections in + New.
//
//   node scripts/update-special-rarities.mjs            (reads TCGdex, ~5 min)
//   node scripts/update-special-rarities.mjs --cache D  (D/<lang>.json from an earlier run)
//
// Found in TCGdex by name (☆, ◇, "Shining", "Radiant", "LV.X", "LEGEND"...),
// by rarity ("Amazing Rare", "Rare PRIME", "ACE SPEC Rare"...), and by the
// tables below for what neither shows. German cards share their ids with the
// English ones, so they take the English card's kind. Japanese / Chinese
// cards are matched by their English name from data/ja-names.json (run
// update-ja-images.mjs first). Japanese cards TCGdex doesn't have at all
// (Legendary Heartbeat, Pokémon GO, gift box Gold Stars) are added as extra
// cards with their TCGplayer picture, like the extra promos of ja-names.json.
//
// Checked by hand (December 2026) against pokemontcg.io and TCGplayer's
// English and Japanese catalogues: when a new set has one of these, run this
// again and compare the counts.

import { readFile, writeFile, mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const TCGDEX = "https://api.tcgdex.net/v2";
const LANGUAGES = ["en", "ja", "de", "zh-tw", "zh-cn", "id"];
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const cacheAt = process.argv.includes("--cache") ? process.argv[process.argv.indexOf("--cache") + 1] : null;

// ---------- The kinds ----------
// icon: one of the Material Symbols in index.html's font link.
// test(card) with card = { lang, id, set, localId, name, en (English name),
// rarity }. langs: the languages it's offered in (where the database has all
// of them; Japanese DP / HeartGold SoulSilver sets are missing in TCGdex, so
// no Japanese LV.X, Prime, LEGEND).

const STAR_NAME = /[☆★]|^[A-Z][A-Za-z'.\- ]* Star( δ| \(Delta Species\))?$/;
const NOT_STAR = /Prism Star|Team Star|Star Piece|Shooting Star|Star Alliance/;

const KINDS = [
  {
    id: "gold-star",
    name: "Gold Star",
    icon: "star",
    note: "Pokémon ☆, 2004–2007, and their reprints",
    langs: ["en", "ja", "de"],
    test: (c) => [c.name, c.en].some((name) => STAR_NAME.test(name || "") && !NOT_STAR.test(name || "")),
  },
  {
    id: "prism-star",
    name: "Prism Star",
    icon: "diamond_shine",
    note: "Cards with ◇, Sun & Moon",
    langs: ["en", "ja", "de"],
    test: (c) => /◇/.test(c.name) || /Prism Star$/.test(c.en || "") || inTable(PRISM_TRAINERS, c),
  },
  {
    id: "shining",
    name: "Shining Pokémon",
    icon: "auto_awesome",
    note: "Neo Revelation, Neo Destiny, Shining Legends and their promos",
    langs: ["en", "ja", "de"],
    test: (c) => /^Shining /.test(c.en || c.name) || /^(ひかる|輝く|Schimmernde)/.test(c.name),
  },
  {
    id: "amazing",
    name: "Amazing Rare",
    icon: "wand_stars",
    note: "Rainbow-cost attacks, Sword & Shield",
    langs: ["en", "ja", "de", "zh-tw"],
    test: (c) => /^(Amazing Rare|Atemberaubend)$/.test(c.rarity || "") || inTable(AMAZING, c),
  },
  {
    id: "radiant",
    name: "Radiant",
    icon: "sunny",
    note: "Radiant Pokémon, Sword & Shield",
    langs: ["en", "ja", "de", "zh-tw"],
    test: (c) => /^Radiant /.test(c.en || c.name) || /^(かがやく|光輝)/.test(c.name),
  },
  {
    id: "crystal",
    name: "Crystal Pokémon",
    icon: "diamond",
    note: "Aquapolis and Skyridge",
    langs: ["en", "ja", "de"],
    test: (c) => inTable(CRYSTAL, c),
  },
  {
    id: "lv-x",
    name: "LV.X",
    icon: "military_tech",
    note: "Diamond & Pearl and Platinum",
    langs: ["en", "de"],
    // (TCGdex also marks Stormfront's shiny SH1–SH3 "Rare Holo LV.X")
    test: (c) => (/LV\.? ?X/.test(c.en || c.name) || c.rarity === "Rare Holo LV.X" || inTable(LV_X, c)) && !/^SH\d/.test(c.localId),
  },
  {
    id: "prime",
    name: "Pokémon Prime",
    icon: "workspace_premium",
    note: "HeartGold & SoulSilver",
    langs: ["en", "de"],
    test: (c) => /^(Rare PRIME|selten, Primus)$/.test(c.rarity || "") || inTable(PRIME, c),
  },
  {
    id: "legend",
    name: "LEGEND",
    icon: "extension",
    note: "Two-card Pokémon, HeartGold & SoulSilver",
    langs: ["en", "de"],
    test: (c) => /LEGEND$/.test(c.en || c.name),
  },
  {
    id: "ace-spec",
    name: "ACE SPEC",
    icon: "token",
    note: "One per deck, Black & White and Scarlet & Violet",
    langs: ["en", "ja", "de", "zh-tw", "zh-cn", "id"],
    test: (c) => /^(ACE SPEC Rare|ASS-KLASSE)$/.test(c.rarity || "") || inTable(ACE_SPEC, c),
  },
];

// ---------- What names and rarities don't show ----------
// "<lang>:<set id>": [card numbers]

const CRYSTAL = {
  "en:ecard2": ["148", "149", "150"],
  "en:ecard3": ["145", "146", "147", "148", "149", "150"],
  "ja:E3": ["088", "089", "090"],
  "ja:E4": ["089", "090", "091"],
  "ja:E5": ["089", "090", "091"],
};

// Japanese Prism Star Trainers / Energy (TCGplayer: "Prism Rare"); the
// English ones have ◇ in their name
const PRISM_TRAINERS = {
  "ja:SM5S": ["059"],
  "ja:SM5M": ["065"],
  "ja:SM5p": ["048"],
  "ja:SM6": ["089"],
  "ja:SM6a": ["050"],
  "ja:SM7a": ["058"],
  "ja:SM7b": ["050"],
  "ja:SM8": ["092", "093"],
  "ja:SM8a": ["052"],
  "ja:SM8b": ["145", "147"],
  "ja:SM12a": ["144", "163", "166", "167", "168", "169", "170", "172"],
};

// Traditional Chinese has no rarities: Legendary Heartbeat is in 無極力量
// SET A / B, Shiny Star V in 閃色明星V (same attacks as the English ones)
const AMAZING = {
  "zh-tw:SC2a": ["016", "090", "126"],
  "zh-tw:SC2b": ["030", "076", "088"],
  "zh-tw:S4a": ["021", "036", "117"],
};

// Promos whose name and rarity don't say LV.X / Prime (TCGdex: "Torterra")
const LV_X = {
  "en:dpp": ["DP09", "DP10", "DP11", "DP12", "DP17", "DP18", "DP19", "DP28", "DP29", "DP30", "DP31", "DP37", "DP38", "DP39", "DP45", "DP46", "DP47", "DP53", "DP56"],
  "en:swshp": ["SWSH135"], // Zacian LV.X
};
const PRIME = {
  "en:hgssp": ["HGSS07", "HGSS08", "HGSS09"],
  "en:swshp": ["SWSH132"], // Dragapult Prime
};

// ACE SPECs TCGdex doesn't mark: Black & White (just "Rare"), and most
// Japanese / Chinese ones (TCGplayer: "ACE Rare"; Chinese sets have the
// Japanese codes and numbers). Indonesian sets are put together differently.
const ACE_ASIA = {
  SV5K: ["062", "066", "071"],
  SV5M: ["062", "063", "064"],
  SV5a: ["053", "055", "059"],
  SV6: ["092", "093", "101"],
  SV6a: ["054", "055", "063"],
  SV7: ["094", "096", "101"],
  SV7a: ["052", "056", "064"],
  SV8: ["095", "097", "098"],
  SV8a: ["142", "146", "148", "149", "152", "159", "184", "187"],
};
const ACE_SPEC = {
  "en:bw7": ["137", "138", "139", "140"],
  "en:bw8": ["128", "129", "130"],
  "en:bw9": ["107", "108"],
  "en:bw10": ["92", "93", "94", "95"],
  ...Object.fromEntries(["ja", "zh-tw", "zh-cn"].flatMap((lang) => Object.entries(ACE_ASIA).map(([set, numbers]) => [`${lang}:${set}`, numbers]))),
  "id:SV5s": ["122", "125", "126", "128", "132", "141"],
  "id:SV6s": ["142", "146", "147", "149", "153", "167"],
  "id:SV7s": ["143", "146", "150", "154", "163", "165"],
  "id:SV8s": ["157", "160", "164", "165", "169", "182"],
  "id:SV8a": ACE_ASIA.SV8a,
};

// Reprints in a later set (30th Celebration Classic Collection, Celebrations)
const REPRINTS = {
  amazing: { "en:30th-c": ["012"], "ja:M6a": ["162"] },
  prime: { "en:30th-c": ["018"] },
  legend: { "en:30th-c": ["019", "020"] },
  "lv-x": { "en:30th-c": ["022"] },
  shining: { "en:30th-c": ["024"] },
};

// Japanese cards TCGdex doesn't have: [set id, number, name, TCGplayer
// product id, set name]
const JA_EXTRA = {
  // Black & White ACE SPECs (Japanese BW sets aren't in TCGdex); the dates
  // only put them in order
  "ace-spec": [
    ["BW6c", "058", "Computer Search", 601641, "BW6: Cold Flare", "2012-07-14"],
    ["BW6c", "059", "Crystal Edge", 601643, "BW6: Cold Flare", "2012-07-14"],
    ["BW6f", "058", "Gold Potion", 601580, "BW6: Freeze Bolt", "2012-07-14"],
    ["BW6f", "059", "Crystal Wall", 601577, "BW6: Freeze Bolt", "2012-07-14"],
    ["BW7", "068", "Scramble Switch", 601873, "BW7: Plasma Gale", "2012-11-16"],
    ["BW7", "069", "Dowsing Machine", 601865, "BW7: Plasma Gale", "2012-11-16"],
    ["BW7", "070", "Victory Piece", 601876, "BW7: Plasma Gale", "2012-11-16"],
    ["BW8s", "050", "Rock Guard", 602235, "BW8: Spiral Force", "2013-01-25"],
    ["BW8t", "050", "Life Dew", 602290, "BW8: Thunder Knuckle", "2013-01-25"],
    ["BW9", "073", "Scoop Up Cyclone", 602768, "BW9: Megalo Cannon", "2013-03-15"],
    ["BW9", "074", "G Scope", 602728, "BW9: Megalo Cannon", "2013-03-15"],
    ["BW9", "075", "G Booster", 602727, "BW9: Megalo Cannon", "2013-03-15"],
    ["BKC", "017", "Master Ball", 604721, "Blastoise + Kyurem-EX Combo Deck", "2013-05-01"],
    ["SVN", "045", "Legacy Energy", 658456, "Battle Partners Deck Build Box", "2025-01-17"],
  ],
  amazing: [
    ["S3a", "009", "Celebi", 571920],
    ["S3a", "015", "Raikou", 571964],
    ["S3a", "033", "Zacian", 571990],
    ["S3a", "044", "Zamazenta", 571991],
    ["S3a", "050", "Jirachi", 571943],
    ["S3a", "056", "Rayquaza", 571965],
    ["S4a", "021", "Reshiram", 570936],
    ["S4a", "036", "Kyogre", 570951],
    ["S4a", "117", "Yveltal", 571032],
  ],
  radiant: [
    ["S10b", "004", "Radiant Venusaur", 576727],
    ["S10b", "011", "Radiant Charizard", 576725],
    ["S10b", "018", "Radiant Blastoise", 576724],
    ["S10b", "055", "Radiant Eevee", 576726],
  ],
  "gold-star": [
    ["WCP", "011", "Flareon Star", 609250, "World Champions Pack", "2006-08-01"],
    ["WCP", "015", "Vaporeon Star", 609254, "World Champions Pack", "2006-08-01"],
    ["WCP", "027", "Jolteon Star", 609266, "World Champions Pack", "2006-08-01"],
    ["GBML", "001", "Pikachu Star", 611716, "Gift Box Mew – Lucario", "2006-07-01"],
    ["GBML", "002", "Mewtwo Star", 611717, "Gift Box Mew – Lucario", "2006-07-01"],
  ],
};

// Shown with the language: cards that exist but aren't in the card database
// (so can't be added), and languages that can't be offered
const GAPS = {
  "gold-star": { de: "Missing in the card database: Umbreon ☆ (Celebrations Classic Collection)" },
  shining: { de: "Missing in the card database: Shining Magikarp (Celebrations Classic Collection)" },
  "lv-x": {
    de: "Missing in the card database: Luxray GL LV.X, Garchomp C LV.X (Celebrations Classic Collection)",
    missing: "No Japanese: the card database has no Japanese Diamond & Pearl or Platinum sets.",
  },
  prime: {
    de: "Missing in the card database: Feraligatr, Meganium, Typhlosion (HGSS promos)",
    missing: "No Japanese: the card database has no Japanese HeartGold & SoulSilver sets.",
  },
  legend: { missing: "No Japanese: the card database has no Japanese HeartGold & SoulSilver sets." },
  "ace-spec": {
    "zh-tw": "Missing in the card database: the 3 of Wild Force (SV5K)",
    "zh-cn": "Only the sets the card database has (Stellar Miracle and later)",
  },
};

const inTable = (table, card) => Boolean(table[`${card.lang}:${card.set}`]?.includes(card.localId));

// ---------- TCGdex ----------

async function getJson(url) {
  for (let attempt = 1; ; attempt++) {
    try {
      const response = await fetch(url);
      if (response.status === 404) return null;
      if (!response.ok) throw new Error(`${response.status} ${url}`);
      return await response.json();
    } catch (error) {
      if (attempt >= 5) throw error;
      await new Promise((resolve) => setTimeout(resolve, 800 * attempt));
    }
  }
}

async function inParallel(items, count, work) {
  let next = 0;
  await Promise.all(
    Array.from({ length: count }, async () => {
      while (next < items.length) await work(items[next++]);
    }),
  );
}

// Every card of a language: { id, localId, name, image, set, setName, date, rarity }
async function loadLanguage(lang) {
  if (cacheAt) return JSON.parse(await readFile(join(cacheAt, `${lang}.json`), "utf8"));
  const sets = (await getJson(`${TCGDEX}/${lang}/sets`)) || [];
  const cards = new Map();
  await inParallel(sets, 10, async (brief) => {
    const set = await getJson(`${TCGDEX}/${lang}/sets/${encodeURIComponent(brief.id)}`);
    (set?.cards || []).forEach((card) =>
      cards.set(card.id, { id: card.id, localId: card.localId, name: card.name, image: card.image || null, set: set.id, setName: set.name, date: set.releaseDate }),
    );
  });
  const rarities = (await getJson(`${TCGDEX}/${lang}/rarities`)) || [];
  await inParallel(rarities, 4, async (rarity) => {
    const list = (await getJson(`${TCGDEX}/${lang}/cards?rarity=eq:${encodeURIComponent(rarity)}`)) || [];
    list.forEach((card) => cards.get(card.id) && (cards.get(card.id).rarity = rarity));
  });
  return [...cards.values()];
}

// ---------- Build ----------

const jaNames = JSON.parse(await readFile(join(root, "data", "ja-names.json"), "utf8"));
const ASIAN = new Set(["ja", "zh-tw", "zh-cn", "id"]);
const numeric = (a, b) => String(a).localeCompare(String(b), "en", { numeric: true });

const all = {};
for (const lang of LANGUAGES) {
  all[lang] = await loadLanguage(lang);
  console.log(`${lang}: ${all[lang].length} cards`);
}
const english = new Map(all.en.map((card) => [card.id, card]));
const kindOfEnglish = new Map(); // English card id -> kind ids (German cards follow)

const result = { updated: new Date().toISOString().slice(0, 10), kinds: [] };
const kindsById = {};

for (const kind of KINDS) {
  const { missing, ...gaps } = GAPS[kind.id] || {};
  const out = { id: kind.id, name: kind.name, icon: kind.icon, note: kind.note, ...(missing ? { missing } : {}), ...(Object.keys(gaps).length ? { gaps } : {}), cards: {} };
  for (const lang of kind.langs) {
    const found = [];
    const reprints = REPRINTS[kind.id] || {};
    for (const card of all[lang]) {
      const probe = {
        ...card,
        lang,
        en: lang === "en" ? card.name : lang === "de" ? english.get(card.id)?.name : ASIAN.has(lang) ? jaNames.names?.[card.set]?.[card.localId] : "",
        rarity: lang === "de" && english.has(card.id) ? english.get(card.id).rarity : card.rarity,
      };
      const isIt =
        lang === "de"
          ? kindOfEnglish.get(card.id)?.has(kind.id) // the English card's kind
          : kind.test(probe) || inTable(reprints, probe);
      if (!isIt) continue;
      if (lang === "en") {
        if (!kindOfEnglish.has(card.id)) kindOfEnglish.set(card.id, new Set());
        kindOfEnglish.get(card.id).add(kind.id);
      }
      found.push({ ...card, date: card.date || "" });
    }

    // Japanese: also the extra promo cards of ja-names.json, and the cards
    // TCGdex doesn't have
    if (lang === "ja") {
      const extraSets = jaNames.extra?.sets || {};
      (jaNames.extra?.cards || []).forEach(([code, localId, name, productId]) => {
        const probe = { lang, id: `${code}-${localId}`, set: code, localId, name, en: name, rarity: "" };
        if (kind.test(probe) && !/^(Legend Box|Prism Energy)$/.test(name))
          found.push({ id: probe.id, localId, name, image: null, setName: extraSets[code]?.name || code, date: extraSets[code]?.date || "", tp: productId });
      });
      const jaSets = new Map(all.ja.map((card) => [card.set, card]));
      (JA_EXTRA[kind.id] || []).forEach(([set, localId, name, productId, setName, date]) => {
        const known = jaSets.get(set);
        found.push({ id: `${set}-${localId}`, localId, name, image: null, setName: setName || known?.setName || set, date: date || known?.date || "", tp: productId });
      });
    }

    // Each card once, oldest set first, in card number order
    const unique = [...new Map(found.map((card) => [card.id, card])).values()];
    unique.sort((a, b) => (a.date || "9").localeCompare(b.date || "9") || numeric(a.id.slice(0, a.id.lastIndexOf("-")), b.id.slice(0, b.id.lastIndexOf("-"))) || numeric(a.localId, b.localId));
    if (unique.length) {
      // [id, number, name, picture (TCGdex), set name, TCGplayer product id (cards TCGdex doesn't have)]
      out.cards[lang] = unique.map((card) => {
        const row = [card.id, card.localId, card.name, card.image || "", card.setName || ""];
        if (card.tp) row.push(card.tp);
        return row;
      });
    }
  }
  kindsById[kind.id] = out;
  result.kinds.push(out);
  console.log(kind.name.padEnd(16), Object.entries(out.cards).map(([lang, list]) => `${lang} ${list.length}`).join(" · "));
}

await mkdir(join(root, "data"), { recursive: true });
await writeFile(join(root, "data", "special-rarities.json"), JSON.stringify(result));
console.log("Saved data/special-rarities.json");
