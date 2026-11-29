// Makes data/pokemon.json: every Pokémon's National Pokédex number with its
// English, Japanese and German name, for choosing a Pokémon as a cover icon.
// From PokéAPI's public data (https://github.com/PokeAPI/pokeapi).
//
//   node scripts/update-pokemon-names.mjs
//
// Output: { "names": [[25, "Pikachu", "ピカチュウ", "Pikachu"], ...] }

import { writeFileSync } from "node:fs";

const CSV = "https://raw.githubusercontent.com/PokeAPI/pokeapi/master/data/v2/csv/pokemon_species_names.csv";
const LANGUAGES = { en: 9, ja: 1, de: 6 }; // PokéAPI language ids (1 = Japanese in kana)

const response = await fetch(CSV);
if (!response.ok) throw new Error(`HTTP ${response.status} for ${CSV}`);
const text = await response.text();

// pokemon_species_id,local_language_id,name,genus (names don't contain commas)
const byId = new Map();
for (const line of text.split(/\r?\n/).slice(1)) {
  const [id, language, name] = line.split(",");
  if (!id || !name) continue;
  const entry = byId.get(Number(id)) || {};
  for (const [code, languageId] of Object.entries(LANGUAGES)) {
    if (Number(language) === languageId) entry[code] = name;
  }
  byId.set(Number(id), entry);
}

const names = [...byId.entries()]
  .filter(([, entry]) => entry.en)
  .sort(([a], [b]) => a - b)
  .map(([id, entry]) => [id, entry.en, entry.ja || "", entry.de || ""]);

writeFileSync(new URL("../data/pokemon.json", import.meta.url), JSON.stringify({ names }) + "\n");
console.log(`${names.length} Pokémon written to data/pokemon.json`);
