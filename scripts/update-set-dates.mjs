// Builds data/set-dates.json: the release date of every set, per language,
// and the official abbreviation of English sets ("MEW" = 151), so a card can
// be found as "MEW 006". The app shows the dates in the set filter and sorts
// sets by them. Both need one request per set, so phones get them from here.
//
//   node scripts/update-set-dates.mjs
//
// Run it now and then to add new sets (the app also looks up a missing set
// by itself, so this is not urgent).

import { writeFile, mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const API = "https://api.tcgdex.net/v2";
const LANGUAGES = ["en", "ja", "de", "zh-tw", "zh-cn", "id"];
const root = join(dirname(fileURLToPath(import.meta.url)), "..");

async function getJson(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${response.status} ${url}`);
  return response.json();
}

async function forEachLimited(items, limit, task) {
  const queue = [...items];
  await Promise.all(
    Array.from({ length: limit }, async () => {
      while (queue.length) await task(queue.shift());
    }),
  );
}

const result = { updated: new Date().toISOString().slice(0, 10), abbr: {} };

for (const language of LANGUAGES) {
  const sets = await getJson(`${API}/${language}/sets`);
  const dates = {};
  const abbreviations = {};
  let done = 0;

  await forEachLimited(sets, 8, async (set) => {
    try {
      const full = await getJson(`${API}/${language}/sets/${encodeURIComponent(set.id)}`);
      if (full.releaseDate) dates[set.id] = full.releaseDate;
      if (full.abbreviation?.official) abbreviations[set.id] = full.abbreviation.official;
    } catch (error) {
      console.warn(`Skipped ${language}/${set.id}: ${error.message}`);
    }
    done += 1;
    if (done % 50 === 0) console.log(`${language}: ${done} / ${sets.length}`);
  });

  // Same order every time, so git only shows real changes
  const sorted = (object) =>
    Object.fromEntries(Object.entries(object).sort(([a], [b]) => a.localeCompare(b)));
  result[language] = sorted(dates);
  result.abbr[language] = sorted(abbreviations);
  console.log(`${language}: ${Object.keys(dates).length} of ${sets.length} sets have a date`);
}

const file = join(root, "data", "set-dates.json");
await mkdir(dirname(file), { recursive: true });
await writeFile(file, JSON.stringify(result, null, 1) + "\n");
console.log(`Saved ${file}`);
