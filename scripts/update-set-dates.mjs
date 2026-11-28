// Builds data/set-dates.json: the release date of every set, per language.
// The app shows these in the set filter and sorts sets by them. Japanese
// sets need one request each, so phones get them from this file instead.
//
//   node scripts/update-set-dates.mjs
//
// Run it now and then to add new sets (the app also looks up a missing set
// by itself, so this is not urgent).

import { writeFile, mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const API = "https://api.tcgdex.net/v2";
const LANGUAGES = ["en", "ja"];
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

const result = { updated: new Date().toISOString().slice(0, 10) };

for (const language of LANGUAGES) {
  const sets = await getJson(`${API}/${language}/sets`);
  const dates = {};
  let done = 0;

  await forEachLimited(sets, 8, async (set) => {
    try {
      const full = await getJson(`${API}/${language}/sets/${encodeURIComponent(set.id)}`);
      if (full.releaseDate) dates[set.id] = full.releaseDate;
    } catch (error) {
      console.warn(`Skipped ${language}/${set.id}: ${error.message}`);
    }
    done += 1;
    if (done % 50 === 0) console.log(`${language}: ${done} / ${sets.length}`);
  });

  // Same order every time, so git only shows real changes
  result[language] = Object.fromEntries(
    Object.entries(dates).sort(([a], [b]) => a.localeCompare(b)),
  );
  console.log(`${language}: ${Object.keys(dates).length} of ${sets.length} sets have a date`);
}

const file = join(root, "data", "set-dates.json");
await mkdir(dirname(file), { recursive: true });
await writeFile(file, JSON.stringify(result, null, 1) + "\n");
console.log(`Saved ${file}`);
