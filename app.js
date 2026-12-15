// traq: Pokémon card tracker, powered by the free TCGdex API (https://tcgdex.dev).
// Home = search (Japanese and English cards together), Collection = your binders,
// Profile = account (Supabase), avatar, username and settings.

const CONFIG = {
  apiBase: "https://api.tcgdex.net/v2",
  // Searched together (the language filter can narrow it down). TCGdex
  // codes: Japanese, English, German, Chinese (traditional / simplified),
  // Indonesian.
  languages: ["ja", "en", "de", "zh-tw", "zh-cn", "id"],

  // Supabase project: Project Settings → API. The anon / publishable key is
  // meant to be public; row level security (supabase/schema.sql) protects the data.
  // Leave empty to run in guest mode only (everything saved on this device).
  supabaseUrl: "https://kkosnacbejakusymsddf.supabase.co", // just the project address, nothing after .co
  supabaseKey: "sb_publishable_F5wIGrXsXhHEfx3zjO41xw_mfX1HTMr",

  // Extra login buttons for providers turned on in Supabase → Authentication →
  // Providers, e.g. ["google", "github", "discord"]. Email + password always works.
  oauthProviders: [],

  avatarBucket: "avatars",

  // The version shown on the Profile page = the name of the latest commit here
  githubRepo: "bobertcode/traq",
  githubBranch: "main",
};

const BINDERS_KEY = "bindersV1"; // guest binders on this device
const OLD_OWNED_KEY = "ownedCardsV2"; // the single collection from before binders

// Each row: one colour from pastel to dark (the editor shows them in rows)
const COLOR_FAMILIES = [
  ["#fecaca", "#fca5a5", "#f87171", "#ef4444", "#b91c1c", "#7f1d1d"], // red
  ["#fecdd3", "#fda4af", "#fb7185", "#f43f5e", "#be123c", "#881337"], // rose
  ["#fbcfe8", "#f9a8d4", "#f472b6", "#ec4899", "#be185d", "#831843"], // pink
  ["#f5d0fe", "#f0abfc", "#e879f9", "#d946ef", "#a21caf", "#701a75"], // fuchsia
  ["#e9d5ff", "#d8b4fe", "#c084fc", "#a855f7", "#7e22ce", "#581c87"], // purple
  ["#ddd6fe", "#c4b5fd", "#a78bfa", "#8b5cf6", "#6d28d9", "#4c1d95"], // violet
  ["#c7d2fe", "#a5b4fc", "#818cf8", "#6366f1", "#4338ca", "#312e81"], // indigo
  ["#bfdbfe", "#93c5fd", "#60a5fa", "#3b82f6", "#1d4ed8", "#1e3a8a"], // blue
  ["#bae6fd", "#7dd3fc", "#38bdf8", "#0ea5e9", "#0369a1", "#0c4a6e"], // sky
  ["#a5f3fc", "#67e8f9", "#22d3ee", "#06b6d4", "#0e7490", "#164e63"], // cyan
  ["#99f6e4", "#5eead4", "#2dd4bf", "#14b8a6", "#0f766e", "#134e4a"], // teal
  ["#a7f3d0", "#6ee7b7", "#34d399", "#10b981", "#047857", "#064e3b"], // emerald
  ["#bbf7d0", "#86efac", "#4ade80", "#22c55e", "#15803d", "#14532d"], // green
  ["#d9f99d", "#bef264", "#a3e635", "#84cc16", "#4d7c0f", "#365314"], // lime
  ["#fef08a", "#fde047", "#facc15", "#eab308", "#a16207", "#713f12"], // yellow
  ["#fde68a", "#fcd34d", "#fbbf24", "#f59e0b", "#b45309", "#78350f"], // amber
  ["#fed7aa", "#fdba74", "#fb923c", "#f97316", "#c2410c", "#7c2d12"], // orange
  ["#e7e5e4", "#d6d3d1", "#a8a29e", "#78716c", "#44403c", "#292524"], // stone
  ["#e2e8f0", "#cbd5e1", "#94a3b8", "#64748b", "#334155", "#1e293b"], // slate
];
const BINDER_COLORS = COLOR_FAMILIES.flat();
// New binders take turns through the strong (middle) shades
const DEFAULT_COLORS = COLOR_FAMILIES.map((family) => family[3]);

// Light colours get a dark icon on the cover, dark colours a white one
function inkFor(color) {
  const hex = /^#([0-9a-f]{6})$/i.exec(color || "")?.[1];
  if (!hex) return "white";
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return luminance > 0.62 ? "#1f2937" : "white";
}

// traq's own icons, in the spirit of Pokémon (drawn for traq, 24 × 24, in the
// cover's ink colour). Saved on a binder as "traq:<name>".
const TRAQ_STROKE = 'fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"';
const TRAQ_ICONS = {
  // A ball to catch with: top half tinted, a band and a button
  ball: `<path d="M3.2 11a8.85 8.85 0 0 1 17.6 0h-5.9a3 3 0 0 0-5.8 0z" opacity=".45"/><circle cx="12" cy="12" r="9" ${TRAQ_STROKE}/><path d="M3 12h6M15 12h6" ${TRAQ_STROKE}/><circle cx="12" cy="12" r="3" ${TRAQ_STROKE}/>`,
  // Elements
  fire: `<path fill-rule="evenodd" d="M12.5 2c.8 3.4 6 6 6 11.5a6.5 6.5 0 0 1-13 0c0-3.3 1.8-5.5 3.4-6.7 0 2.3.9 3.6 2.2 4.2-.4-3.8.4-6.6 1.4-9zM12 20a2.8 2.8 0 0 0 2.8-2.8c0-1.9-2-2.6-2.9-4.2-.8 1.3-2.7 2.3-2.7 4.2A2.8 2.8 0 0 0 12 20z"/>`,
  water: `<path fill-rule="evenodd" d="M12 2.5c-3.3 4.6-6.5 7.9-6.5 11.8a6.5 6.5 0 0 0 13 0c0-3.9-3.2-7.2-6.5-11.8zM8.7 14.2a3.6 3.6 0 0 0 3.1 3.8l-.2 1.3a4.9 4.9 0 0 1-4.2-5.1z"/>`,
  grass: `<path d="M20.5 3.5C11 3.5 4.5 7.6 4.5 14.8c0 1.8.5 3.3 1.2 4.4 1.3-4.6 4.6-8 9.8-10.3-4.6 3.2-7.3 6.7-8.4 11 9.4-.6 13.4-7.9 13.4-16.4z"/>`,
  lightning: `<path d="M13.8 2 4.6 13.6h6.3L9.6 22l9.8-12.4h-6.5z"/>`,
  psychic: `<path d="M2.5 12S6 5.8 12 5.8 21.5 12 21.5 12 18 18.2 12 18.2 2.5 12 2.5 12z" ${TRAQ_STROKE}/><circle cx="12" cy="12" r="3.4"/><path d="M12 2v1.6M12 20.4V22M4.6 4.6l1.1 1.1M18.3 18.3l1.1 1.1M19.4 4.6l-1.1 1.1M5.7 18.3l-1.1 1.1" ${TRAQ_STROKE}/>`,
  fighting: `<path d="M12 2.2l2.3 5.4 5.4-1.5-2.9 4.9 4.9 2.9-5.6.9.5 5.6-4.6-3.3L7.4 20l.5-5.6-5.6-.9 4.9-2.9-2.9-4.9 5.4 1.5z"/>`,
  // Like an energy symbol: a dark disc with a sharp crescent
  dark: `<path fill-rule="evenodd" d="M12 2.2a9.8 9.8 0 1 0 0 19.6 9.8 9.8 0 1 0 0-19.6zM10.59 5.24A7.4 7.4 0 1 0 18.49 14.73A6.2 6.2 0 0 1 10.59 5.24z"/>`,
  steel: `<path fill-rule="evenodd" d="M12 2.4l8.4 4.85v9.7L12 21.6l-8.4-4.85v-9.7zM12 8.6a3.4 3.4 0 1 0 0 6.8 3.4 3.4 0 0 0 0-6.8z"/>`,
  dragon: `<path fill-rule="evenodd" d="M2 12c2.6-5 6.1-7.2 10-7.2s7.4 2.2 10 7.2c-2.6 5-6.1 7.2-10 7.2S4.6 17 2 12zM12 6.9c-1.2 1.5-1.8 3.2-1.8 5.1s.6 3.6 1.8 5.1c1.2-1.5 1.8-3.2 1.8-5.1s-.6-3.6-1.8-5.1z"/><path d="M5 5.5 3 2.5M19 5.5l2-3" ${TRAQ_STROKE}/>`,
  fairy: `<path d="M10.5 2c.8 4.9 3.3 7.4 8.2 8.2-4.9.8-7.4 3.3-8.2 8.2-.8-4.9-3.3-7.4-8.2-8.2 4.9-.8 7.4-3.3 8.2-8.2z"/><path d="M18.6 14.6c.35 1.9 1.25 2.8 3.15 3.15-1.9.35-2.8 1.25-3.15 3.15-.35-1.9-1.25-2.8-3.15-3.15 1.9-.35 2.8-1.25 3.15-3.15z"/>`,
  ice: `<path d="M12 2.5v19M3.8 7.25l16.4 9.5M3.8 16.75l16.4-9.5M9.5 3.8 12 6.3l2.5-2.5M9.5 20.2 12 17.7l2.5 2.5M3.5 10.6l3.4.9-.9 3.4M20.5 13.4l-3.4-.9.9-3.4M6 9.1l.9 3.4-3.4.9M18 14.9l-.9-3.4 3.4-.9" ${TRAQ_STROKE} stroke-width="1.8"/>`,
  ground: `<path d="M2.5 20 8.6 9.2l3.1 4.3 3.4-7.2 6.4 13.7z"/>`,
  flying: `<path d="M21 4.5c-6.6.3-11.8 3.7-14.6 9.4l-2.9 6.1 2.8-1.3c.9-1.9 2.2-3.5 3.8-4.8l.8 2.7c3.6-1.3 6.2-3.6 7.7-6.9l-3.3.4 2.6-1.7c1.4-1 2.4-2.3 3.1-3.9z"/>`,
  bug: `<circle cx="12" cy="5.6" r="2.4"/><path fill-rule="evenodd" d="M12 8.2a5.6 6.5 0 1 0 0 13 5.6 6.5 0 1 0 0-13zM11.35 9.4h1.3v11h-1.3z"/><path d="M6.6 11.5 3.5 10M17.4 11.5l3.1-1.5M6.3 15H3M17.7 15H21M7 18.5l-2.6 2M17 18.5l2.6 2M10.6 3.6 9 1.8M13.4 3.6 15 1.8" ${TRAQ_STROKE} stroke-width="1.6"/>`,
  ghost: `<path fill-rule="evenodd" d="M12 2.8a7.2 7.2 0 0 0-7.2 7.2v11l2.4-1.9 2.4 1.9 2.4-1.9 2.4 1.9 2.4-1.9 2.4 1.9V10A7.2 7.2 0 0 0 12 2.8zM9.4 8.4a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3zm5.2 0a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3z"/>`,
  poison: `<circle cx="9" cy="14.5" r="6"/><circle cx="17.2" cy="8" r="3.6"/><circle cx="19" cy="17" r="2.2"/><circle cx="12.5" cy="4.2" r="1.6"/>`,
  // Collecting
  egg: `<path fill-rule="evenodd" d="M12 2.5c-3.6 0-6.6 6-6.6 11.2a6.6 6.6 0 0 0 13.2 0C18.6 8.5 15.6 2.5 12 2.5zM9.4 8.2a1.7 1.7 0 1 0 0 3.4 1.7 1.7 0 1 0 0-3.4zM14.6 12a2.2 2.2 0 1 0 0 4.4 2.2 2.2 0 1 0 0-4.4zM9.6 16a1.3 1.3 0 1 0 0 2.6 1.3 1.3 0 1 0 0-2.6z"/>`,
  pack: `<path fill-rule="evenodd" d="M5 3.5l1.75 1.2L8.5 3.5l1.75 1.2L12 3.5l1.75 1.2L15.5 3.5l1.75 1.2L19 3.5v17l-1.75-1.2-1.75 1.2-1.75-1.2L12 20.5l-1.75-1.2-1.75 1.2-1.75-1.2L5 20.5zM12 8.3l-1.1 2.5-2.7.3 2 1.8-.6 2.6 2.4-1.4 2.4 1.4-.6-2.6 2-1.8-2.7-.3z"/>`,
  cards: `<rect x="3.2" y="5.4" width="10" height="14" rx="1.6" transform="rotate(-14 8.2 12.4)" opacity=".5"/><rect x="10" y="3.6" width="10.2" height="14.4" rx="1.6" transform="rotate(10 15.1 10.8)"/>`,
  badge: `<path fill-rule="evenodd" d="M12 2l8 4.5v6.2c0 4.3-3.4 7.6-8 9.3-4.6-1.7-8-5-8-9.3V6.5zM12 7.2l-1.3 3-3.2.3 2.4 2.1-.7 3.1 2.8-1.6 2.8 1.6-.7-3.1 2.4-2.1-3.2-.3z"/>`,
  berry: `<path fill-rule="evenodd" d="M12 7.2a7 7 0 1 0 0 14 7 7 0 1 0 0-14zM9.4 10.1a1.6 1.6 0 1 0 0 3.2 1.6 1.6 0 1 0 0-3.2z"/><path d="M12 7.2c0-2.2 1.2-3.8 3.4-4.6M12 7.4c-1.4-1.9-3.6-2.5-5.6-1.6 1.1 1.9 3.3 2.4 5.6 1.6z" ${TRAQ_STROKE}/>`,
  shiny: `<path d="M12 3.5l2.4 5.2 5.7.6-4.2 3.9 1.2 5.6L12 16l-5.1 2.8 1.2-5.6-4.2-3.9 5.7-.6z"/><path d="M20 2.5v3M18.5 4h3M4 17.5v3M2.5 19h3" ${TRAQ_STROKE} stroke-width="1.6"/>`,
  evolve: `<circle cx="4.6" cy="17" r="2.3"/><circle cx="11" cy="16" r="3.3"/><circle cx="18.5" cy="14.4" r="4.3"/><path d="M3.8 10C7.8 5.4 14.6 4.8 19.2 7.6M16.2 5.3l3.1 2.3-2 3" ${TRAQ_STROKE}/>`,
  dex: `<path fill-rule="evenodd" d="M6.5 2.5h11a2 2 0 0 1 2 2v15a2 2 0 0 1-2 2h-11a2 2 0 0 1-2-2v-15a2 2 0 0 1 2-2zM8 9.5h8v6H8zM8.4 4.4a1.5 1.5 0 1 0 0 3 1.5 1.5 0 1 0 0-3zM9.5 17.6h5v1.4h-5z"/>`,
  // Animals
  bird: `<path fill-rule="evenodd" d="M15.2 4.5a3.3 3.3 0 0 1 3.2 2.6l3.1 1-3.1 1.1C18 13.4 14.6 17 10.2 17.5l-1.6 3H6.4l1.3-3.2C4.8 16.5 2.8 14 2.5 11l4 1.6c.8-3.6 3.9-6.1 7.2-6.3.4-1 .9-1.5 1.5-1.8zM15.4 6.6a1 1 0 1 0 0 2 1 1 0 1 0 0-2z"/>`,
  horse: `<path fill-rule="evenodd" d="M8.6 2.6l1.9 2.6c4.4-.4 8.6 2.6 9.3 7.6l.7 6.7c.1.8-.5 1.5-1.3 1.5h-2.4c-.6 0-1-.4-1.2-.9l-1.2-3.6-3.3-1.4-2.6 2.4c-.6.5-1.5.5-2.1 0l-1.9-1.8c-.5-.5-.6-1.3-.2-1.9l4.6-6.1zM12.2 8a1.1 1.1 0 1 0 0 2.2 1.1 1.1 0 1 0 0-2.2z"/><path d="M10.5 5.2c2.4-1.6 5.5-1.5 7.6.4" ${TRAQ_STROKE}/>`,
  fish: `<path fill-rule="evenodd" d="M2.5 12c2.6-3.9 6-5.8 10-5.8 3 0 5.4 1.2 7.2 3.4L22 7v10l-2.3-2.6c-1.8 2.2-4.2 3.4-7.2 3.4-4 0-7.4-1.9-10-5.8zM7.3 10a1.2 1.2 0 1 0 0 2.4 1.2 1.2 0 1 0 0-2.4z"/>`,
  cat: `<path fill-rule="evenodd" d="M3.8 3l4.4 3.7a8.6 8.6 0 0 1 7.6 0L20.2 3l.5 8.7A8.7 8.7 0 0 1 12 21a8.7 8.7 0 0 1-8.7-9.3zM9 11a1.3 1.6 0 1 0 0 3.2A1.3 1.6 0 1 0 9 11zm6 0a1.3 1.6 0 1 0 0 3.2 1.3 1.6 0 1 0 0-3.2zm-3 4.4l-1.3 1.2h2.6z"/>`,
  dog: `<path fill-rule="evenodd" d="M12 4.5c3.7 0 6.6 3.1 6.6 7.4 0 4.8-3 8.6-6.6 8.6s-6.6-3.8-6.6-8.6C5.4 7.6 8.3 4.5 12 4.5zM9.5 10.2a1.2 1.2 0 1 0 0 2.4 1.2 1.2 0 1 0 0-2.4zm5 0a1.2 1.2 0 1 0 0 2.4 1.2 1.2 0 1 0 0-2.4zM12 14.2c-1.1 0-1.9.5-1.9 1.1 0 .7.9 1.4 1.9 1.4s1.9-.7 1.9-1.4c0-.6-.8-1.1-1.9-1.1z"/><path d="M6.3 5.6 2.8 4.4c-.9 2.8-.6 6.2 1 8.6l2.2-1.6zM17.7 5.6l3.5-1.2c.9 2.8.6 6.2-1 8.6L18 11.4z"/>`,
  rabbit: `<path fill-rule="evenodd" d="M8.7 2.3c1.5 0 2.2 2.7 2.1 6.3a7 7 0 0 1 2.4 0c-.1-3.6.6-6.3 2.1-6.3 1.6 0 2.4 3.4 1.6 7.8a6.6 6.6 0 1 1-9.8 0c-.8-4.4 0-7.8 1.6-7.8zM9.8 13.4a1.1 1.1 0 1 0 0 2.2 1.1 1.1 0 1 0 0-2.2zm4.4 0a1.1 1.1 0 1 0 0 2.2 1.1 1.1 0 1 0 0-2.2z"/>`,
  turtle: `<path fill-rule="evenodd" d="M2.5 15.2C2.5 10.6 6 7 10.2 7s7.7 3.6 7.7 8.2zM8 10.3l-1.6 2.6h3l1.4-2.6zM12.4 10.3l-1.4 2.6h3.4l-.6-2.6z"/><path d="M18.3 12.6a2.1 2.1 0 1 1 2.6 2.6l-3 .9zM4.2 15.9h2.9l-.8 2.6H3.7zM12.6 15.9h2.9l-.8 2.6h-2.6z"/>`,
  snake: `<path d="M17.6 5.2c-2.8.2-4.2 1.8-4.1 3.9.1 2.2 2.3 3.1 2.2 5.4-.1 2.4-1.9 3.9-4.9 3.9-2.8 0-4.6-1.5-5.3-3.6" ${TRAQ_STROKE} stroke-width="2.8"/><circle cx="18.3" cy="5.2" r="2.4"/><path d="M20.4 5.4l1.6-.9M20.4 5.4l1.4 1" ${TRAQ_STROKE} stroke-width="1.2"/>`,
  butterfly: `<path d="M11.2 11C9 5.5 5.6 3.5 3.5 4.3c-1.7.7-.9 4.4 1.6 6.1 1.1.8 3.3 1.2 6.1.6zM12.8 11c2.2-5.5 5.6-7.5 7.7-6.7 1.7.7.9 4.4-1.6 6.1-1.1.8-3.3 1.2-6.1.6zM11.2 12.6c-3.2.1-6.1 2-6.1 4.4 0 1.9 2 2.7 3.6 1.5 1.3-1 2.2-3.1 2.5-5.9zM12.8 12.6c3.2.1 6.1 2 6.1 4.4 0 1.9-2 2.7-3.6 1.5-1.3-1-2.2-3.1-2.5-5.9z"/><path d="M12 8.6v10M12 8.6 10.4 5.4M12 8.6l1.6-3.2" ${TRAQ_STROKE} stroke-width="1.6"/>`,
  frog: `<path fill-rule="evenodd" d="M7.4 4.6a3 3 0 0 1 2.9 2.3 13 13 0 0 1 3.4 0 3 3 0 1 1 4.9 2.3c1.6 1.2 2.4 2.9 2.4 4.8 0 3.9-4 6.2-9 6.2s-9-2.3-9-6.2c0-1.9.8-3.6 2.4-4.8a3 3 0 0 1 2-4.6zM7.4 6.6a1 1 0 1 0 0 2 1 1 0 1 0 0-2zm9.2 0a1 1 0 1 0 0 2 1 1 0 1 0 0-2zM8 14.2a.8.8 0 0 0-.6 1.3c1.2 1.3 2.8 2 4.6 2s3.4-.7 4.6-2a.8.8 0 0 0-1.2-1.1c-.9 1-2 1.5-3.4 1.5s-2.5-.5-3.4-1.5a.8.8 0 0 0-.6-.2z"/>`,
  fox: `<path fill-rule="evenodd" d="M3 3.4l5.3 3a8.8 8.8 0 0 1 7.4 0l5.3-3-1 8.3c-.8 2.5-2.6 4.4-5 5.7L12 20.6l-3-3.2c-2.4-1.3-4.2-3.2-5-5.7zM9.2 10.6a1.1 1.1 0 1 0 0 2.2 1.1 1.1 0 1 0 0-2.2zm5.6 0a1.1 1.1 0 1 0 0 2.2 1.1 1.1 0 1 0 0-2.2z"/>`,
  whale: `<path fill-rule="evenodd" d="M2.5 13c0-3.1 3.4-5.6 8.6-5.6 5.4 0 8.4 2.8 9.2 6.1l1.4-3.6c.6 2.7.4 5.5-.9 7.3-.9 1.6-2.7 2.3-4.7 2.3H8.1c-3.4 0-5.6-2.6-5.6-6.5zM7 11.2a1 1 0 1 0 0 2 1 1 0 1 0 0-2z"/><path d="M11 5.6V3M11 3.6 9 2.4M11 3.6l2-1.2" ${TRAQ_STROKE} stroke-width="1.6"/>`,
  bat: `<path transform="translate(-2.6 -2.2) scale(1.22)" d="M12 6.8l1.3 1.7 1.7-1.7.4 3c2.3-1 5-1.1 7.3-.3-1.4 1.3-2 3.1-1.8 4.9-1.7-.6-3.5-.5-5 .4-.4-1.4-1.5-2.4-2.8-2.8-1.3.4-2.4 1.4-2.8 2.8-1.5-.9-3.3-1-5-.4.2-1.8-.4-3.6-1.8-4.9 2.3-.8 5-.7 7.3.3l.4-3 1.7 1.7z"/>`,
  paw: `<ellipse cx="12" cy="16" rx="4.8" ry="4"/><ellipse cx="5.6" cy="10.6" rx="2" ry="2.5"/><ellipse cx="9.4" cy="6.4" rx="2" ry="2.6"/><ellipse cx="14.6" cy="6.4" rx="2" ry="2.6"/><ellipse cx="18.4" cy="10.6" rx="2" ry="2.5"/>`,
};

// traq's own icons first ("traq:fire"), then Google Material Symbols names
// (the font in index.html has exactly these). Binders made before still have
// an emoji, which keeps working.
const BINDER_ICONS = [
  "collections_bookmark",
  ...Object.keys(TRAQ_ICONS).map((name) => `traq:${name}`),
  "menu_book", "bookmark", "inventory_2", "star", "kid_star",
  "favorite", "auto_awesome", "verified", "new_releases", "workspace_premium", "military_tech",
  "trophy", "crown", "diamond", "savings", "sell", "local_fire_department",
  "whatshot", "water_drop", "waves", "tsunami", "bolt", "electric_bolt",
  "eco", "spa", "local_florist", "forest", "psychology", "psychiatry",
  "pets", "cruelty_free", "flutter_dash", "owl", "raven", "egg",
  "bug_report", "pest_control", "skull", "mystery", "dark_mode", "nights_stay",
  "sunny", "cloud", "thunderstorm", "cyclone", "ac_unit", "severe_cold",
  "volcano", "landscape", "mountain_flag", "hiking", "globe_asia", "temple_buddhist",
  "castle", "shield", "swords", "sports_martial_arts", "crisis_alert", "hexagon",
  "chess", "casino", "sports_esports", "smart_toy", "robot_2", "extension",
  "toys", "rocket_launch", "science", "sailing", "anchor", "music_note",
  "palette", "cake", "icecream", "ramen_dining", "cookie", "coffee",
  "lunch_dining", "nature", "wind_power", "air", "scuba_diving", "surfing",
  "snowboarding", "sports_soccer", "sports_basketball", "sports_motorsports", "directions_car", "train",
  "flight", "rocket", "satellite_alt", "planet", "map", "explore",
  "cottage", "fort", "stadium", "festival", "celebration", "redeem",
  "card_giftcard", "confirmation_number", "auto_fix_high", "wand_stars", "heart_plus", "emoji_nature",
  "hive", "agriculture", "sunny_snowing", "foggy", "flood", "bedtime",
  "hotel_class", "stars", "token", "deployed_code", "diamond_shine", "bomb",
  "local_police", "sword_rose", "shield_moon", "ink_pen", "photo_camera", "headphones",
  "piano", "album", "videogame_asset", "joystick", "chess_knight", "chess_queen",
  "face", "pet_supplies",
];

// A Pokémon as the icon: "pkmn:<National Pokédex number>[:<style>][:shiny]",
// e.g. "pkmn:25", "pkmn:94:home", "pkmn:6:pixel:shiny". Pictures from PokéAPI
// (fan-hosted copies of the official pictures, loaded when shown like the
// card pictures). While choosing, the small game sprite (~2 KB) is shown.
const POKEMON_SPRITES = "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon";
const POKEMON_STYLES = {
  official: { label: "Official", path: (id, shiny) => `other/official-artwork/${shiny ? "shiny/" : ""}${id}.png` }, // ~130 KB
  home: { label: "3D", path: (id, shiny) => `other/home/${shiny ? "shiny/" : ""}${id}.png` }, // ~90 KB, Pokémon HOME
  pixel: { label: "Pixel", path: (id, shiny) => `${shiny ? "shiny/" : ""}${id}.png`, pixelated: true }, // ~2 KB, the games' sprites
  animated: { label: "Animated", path: (id, shiny) => `other/showdown/${shiny ? "shiny/" : ""}${id}.gif`, pixelated: true }, // ~50 KB, up to ~#1000
  flat: { label: "Flat", path: (id) => `other/dream-world/${id}.svg`, noShiny: true }, // ~20 KB, older Pokémon only
};
const pokemonSprite = (id) => `${POKEMON_SPRITES}/${id}.png`;

// { id, style, shiny } of a Pokémon icon, or null
function pokemonIconInfo(icon) {
  const match = /^pkmn:(\d{1,4})((?::[a-z]+)*)$/.exec(icon || "");
  if (!match) return null;
  const parts = match[2].split(":").filter(Boolean);
  const style = parts.find((part) => POKEMON_STYLES[part]) || "official";
  return { id: match[1], style, shiny: parts.includes("shiny") };
}
const pokemonIconValue = ({ id, style = "official", shiny = false }) =>
  `pkmn:${id}${style !== "official" ? `:${style}` : ""}${shiny ? ":shiny" : ""}`;

// The pictures to try, best first (a style without this Pokémon: the next one)
function pokemonIconUrls({ id, style, shiny }) {
  const order = [style, style === "animated" ? "pixel" : "official", "official", "pixel"];
  const urls = [];
  [...new Set(order)].forEach((name) => {
    const { path, noShiny, pixelated } = POKEMON_STYLES[name];
    const useShiny = shiny && !noShiny;
    urls.push({ url: `${POKEMON_SPRITES}/${path(id, useShiny)}`, pixelated: Boolean(pixelated), style: name });
    if (shiny && !noShiny) urls.push({ url: `${POKEMON_SPRITES}/${path(id, false)}`, pixelated: Boolean(pixelated), style: name });
  });
  return urls;
}

// A Material Symbols name ("star"), or an emoji from older binders
const isSymbolName = (icon) => /^[a-z0-9_]+$/.test(icon || "");

// Fills an element with a binder icon
function setIcon(element, icon) {
  const value = icon || BINDER_ICONS[0];
  element.replaceChildren();
  const own = value.startsWith("traq:") && TRAQ_ICONS[value.slice(5)];
  const pokemon = pokemonIconInfo(value);
  if (pokemon) {
    const urls = pokemonIconUrls(pokemon);
    const image = Object.assign(document.createElement("img"), {
      className: "pokemon-icon",
      alt: "",
      draggable: false,
      decoding: "async",
    });
    // Not there in this style: the next picture
    let next = 0;
    const load = () => {
      const { url, pixelated, style } = urls[next++];
      // Sized for the picture actually shown
      image.className = `pokemon-icon style-${style}`;
      image.classList.toggle("sprite", pixelated);
      image.src = url;
    };
    image.onerror = () => {
      if (next < urls.length) load();
      else image.onerror = null;
    };
    load();
    element.appendChild(image);
  } else if (own) {
    element.insertAdjacentHTML(
      "beforeend",
      `<svg class="traq-icon" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">${own}</svg>`,
    );
  } else if (isSymbolName(value)) {
    const symbol = document.createElement("span");
    symbol.className = "material-symbols-rounded";
    symbol.textContent = value;
    element.appendChild(symbol);
  } else {
    element.textContent = value;
  }
}

// ---------- Languages ----------

const LANGUAGE_NAMES = {
  ja: "Japanese",
  en: "English",
  de: "German",
  "zh-tw": "Chinese (traditional)",
  "zh-cn": "Chinese (simplified)",
  id: "Indonesian",
};

// Sets numbered like the Japanese ones (SV2a...): they share the English set
// and card names from data/ja-images.json / ja-names.json
const ASIAN_LANGUAGES = new Set(["ja", "zh-tw", "zh-cn", "id"]);

// Languages whose card names aren't the English ones: an English name is
// searched there by Pokédex number ("charizard" -> 6 -> Glurak, 噴火龍)
const DEX_LANGUAGES = new Set(["ja", "de", "zh-tw", "zh-cn"]);

// ---------- Helpers ----------

function storageGet(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function storageSet(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch (error) {
    console.error("Could not save to localStorage:", error);
  }
  if (SYNCED_SETTINGS.includes(key)) scheduleSettingsSave();
}

function storageRemove(key) {
  try {
    localStorage.removeItem(key);
  } catch {
    // nothing saved, nothing to remove
  }
  if (SYNCED_SETTINGS.includes(key)) scheduleSettingsSave();
}

// ---------- Settings in the account ----------
// Sort & filter of every list, views, Settings choices and so on are saved
// on this device and in the account (supabase/schema.sql, user_settings), so
// they come back after clearing the browser or on another device. Logging in
// loads them (the account's win); every change is saved a moment later.

const SYNCED_SETTINGS = [
  "filtersV1", // Sort & filter: Home, the pocket search, every binder
  "collectionSortV1",
  "collectionGroupV1",
  "peopleSortV1",
  "binderModesV1", // Binder view / Collection view per binder
  "archivedBindersV1", // collections hidden from the list (Archive)
  "layoutV2", // cards per row, card only
  "handV1",
  "linkBrowserV1",
  "mapsAppV1",
  "pxPerMmV1", // real card size
  "scanSortV1",
  "scanMagnifierV1",
  "storeNearV1",
  "storeCitiesV2",
  "storeShowV1",
  "storeSortV1",
  "storeMapRadiusV1", // Settings → Map distance (km)
];

let settingsSynced = false; // loaded from the account: changes are saved there from now on
let settingsTimer = null;

// { key: saved text, or null when not set }
function localSettings() {
  return Object.fromEntries(SYNCED_SETTINGS.map((key) => [key, storageGet(key)]));
}

function scheduleSettingsSave() {
  if (!settingsSynced || !sb || !user) return;
  clearTimeout(settingsTimer);
  settingsTimer = setTimeout(saveSettings, 1500);
}

async function saveSettings() {
  if (!sb || !user) return;
  const { error } = await sb.from("user_settings").upsert({
    user_id: user.id,
    settings: localSettings(),
    updated_at: new Date().toISOString(),
  });
  if (error && !notSetUp(error)) console.error("Could not save the settings:", error);
}

// After logging in. Returns true when the page starts again with the
// account's settings (the lists and pages read them when traq starts).
async function loadSettings() {
  settingsSynced = false;
  clearTimeout(settingsTimer);
  const { data, error } = await sb.from("user_settings").select("settings").eq("user_id", user.id).maybeSingle();
  if (error) {
    // Not set up yet (or offline): settings stay on this device only
    if (!notSetUp(error)) console.error("Could not load the settings:", error);
    return false;
  }

  const saved = data?.settings || {};
  const changed = Object.entries(saved).filter(
    ([key, value]) => SYNCED_SETTINGS.includes(key) && (value === null || typeof value === "string") && storageGet(key) !== value,
  );
  changed.forEach(([key, value]) => (value === null ? storageRemove(key) : storageSet(key, value)));
  settingsSynced = true;

  // Settings the account doesn't have yet (first login, or new ones): save them
  if (SYNCED_SETTINGS.some((key) => !(key in saved))) scheduleSettingsSave();

  // Start again with them, once: only when they really were written here
  if (changed.length && changed.every(([key, value]) => storageGet(key) === value)) {
    location.reload();
    return true;
  }
  return false;
}

function uuid() {
  if (crypto.randomUUID) return crypto.randomUUID();

  return "10000000-1000-4000-8000-100000000000".replace(/[018]/g, (c) =>
    (
      c ^
      (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (c / 4)))
    ).toString(16),
  );
}

let toastTimer;

function showToast(message) {
  const toast = document.getElementById("toast");
  toast.textContent = message;
  toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (toast.hidden = true), 3500);
}

// Runs a save/load; on failure logs it, shows a message and returns false
async function attempt(action, failMessage) {
  try {
    await action();
    return true;
  } catch (error) {
    console.error(error);
    showToast(withReason(failMessage, error));
    return false;
  }
}

// Adds the error's own text, so a problem can be reported from a phone
function withReason(message, error) {
  return error?.message ? `${message} (${error.message})` : message;
}

// Supabase calls resolve to { data, error }: turn the error into a throw
async function run(query) {
  const { data, error } = await query;
  if (error) throw error;
  return data;
}

// ---------- Supabase ----------

const sb =
  CONFIG.supabaseUrl && CONFIG.supabaseKey && window.supabase
    ? window.supabase.createClient(CONFIG.supabaseUrl, CONFIG.supabaseKey)
    : null;

let user = null; // logged-in Supabase user, or null for guest
let profile = null; // { username, avatar_url, showcase }

// Every sign-up waits for approval (supabase/schema.sql, Members): until then
// the account works like a guest (everything saved on this device).
// "approved" | "pending" | "rejected" | null (logged out)
let memberStatus = null;
let isAdmin = false;

const cloud = () => Boolean(sb && user && memberStatus === "approved");

// With accounts set up, traq is only for logged-in people: until then only the
// log in / sign up screen shows (also when the login can't load, e.g. offline)
const accountsRequired = Boolean(CONFIG.supabaseUrl && CONFIG.supabaseKey);
let authChecked = false; // the saved session (if any) has been looked at
let authMode = "login"; // the gate shows "login" or "reset" (forgot password)

// Missing table / column / function: that part of supabase/schema.sql hasn't been run yet
const notSetUp = (error) => ["42P01", "42703", "42883", "PGRST202", "PGRST204", "PGRST205"].includes(error?.code);

// The account's sign-up status. Without the Members part of the database (not
// set up yet) every account counts as approved, like before.
async function loadMemberStatus() {
  const { data, error } = await sb.from("members").select("status").eq("user_id", user.id).maybeSingle();
  if (error) {
    if (notSetUp(error)) return "approved";
    throw error;
  }
  return data?.status || "pending";
}

async function loadIsAdmin() {
  const { data, error } = await sb.from("admins").select("user_id").eq("user_id", user.id).maybeSingle();
  return !error && Boolean(data);
}

// ---------- Binders ----------
// In memory: [{ id, name, color, icon, createdAt, cards: { "<lang>/<id>": card } }]
// Guest: saved to localStorage. Logged in: saved to the Supabase database.

let binders = [];

const cardKey = (card) => `${card.lang}/${card.id}`;

// The small record kept for each card, so binders work without any API call.
// Binders hold the cards you want; owned = you have collected it.
// types: filled in from the full card details if not known yet (see enrichBinder)
function cardRecord(card, owned = false) {
  const types = card.types ?? searchData.types.get(cardKey(card));
  const variants = card.variants ?? searchData.variants.get(cardKey(card));

  return {
    id: card.id,
    localId: card.localId,
    name: card.name,
    image: card.image,
    lang: card.lang,
    setName: card.setName,
    ...(Array.isArray(types) ? { types } : {}),
    ...(Array.isArray(variants) ? { variants } : {}),
    ...(card.rarity ? { rarity: card.rarity } : {}),
    ...(card.tp ? { tp: card.tp, extra: true } : {}),
    owned,
  };
}

// Is this card in that collection / binder? (binder cards are keyed by
// pocket entry, so a card can sit in a binder more than once)
const hasCard = (binder, card) => {
  const key = cardKey(card);
  return isSlotBinder(binder)
    ? Object.values(binder.cards).some((record) => cardKey(record) === key)
    : Boolean(binder.cards[key]);
};

const inAnyBinder = (card) => binders.some((binder) => hasCard(binder, card));

// Kinds: "collection" (a list you can filter and sort), "binder" (pages with
// numbered pockets; every card stays where you put it) and "tomodachi" (a
// Tomobako, 友箱 "friend box": a group of people). Each person in a Tomobako
// is a "person": a collection of the cards meant for them, with group = the
// Tomobako's id and photo = a small square picture (data URL) or "".
// (The kind keeps its first name "tomodachi", so saved data stays valid.)
const isSlotBinder = (binder) => binder?.kind === "binder";
const isTomodachi = (binder) => binder?.kind === "tomodachi";
const isPerson = (binder) => binder?.kind === "person";

// The people of a Tomodachi collection, in the order they were added
const peopleOf = (group) =>
  binders.filter((binder) => isPerson(binder) && binder.group === group.id);

// What the Collection page shows (people are inside their Tomodachi collection)
const topLevelBinders = () => binders.filter((binder) => !isPerson(binder));

// All card records of a binder; a Tomodachi collection: those of all its people
const cardList = (binder) =>
  isTomodachi(binder)
    ? peopleOf(binder).flatMap((person) => Object.values(person.cards))
    : Object.values(binder.cards);

const LAYOUTS = [["2x2", "2 × 2"], ["3x3", "3 × 3"], ["3x4", "3 × 4"]];
const pocketsPerPage = (binder) => {
  const [columns, rows] = (binder.layout || "3x3").split("x").map(Number);
  return columns * rows;
};

const newPage = (size) => ({ id: uuid(), slots: Array(size).fill(null) });

// Every page has exactly one entry per pocket (fixes old / odd data)
function normalizePages(binder) {
  if (!isSlotBinder(binder)) return;
  const size = pocketsPerPage(binder);
  if (!Array.isArray(binder.pages) || !binder.pages.length) binder.pages = [newPage(size)];
  binder.pages.forEach((page) => {
    page.id ||= uuid();
    page.slots = Array.from({ length: size }, (_, index) => {
      const entry = page.slots?.[index] ?? null;
      return entry && binder.cards[entry] ? entry : null;
    });
    // Pokédex binders: the Pokémon each pocket is for (see Ready-made binders)
    if (Array.isArray(page.wants)) page.wants = Array.from({ length: size }, (_, index) => page.wants[index] ?? null);
  });
}

const ownedCount = (binder) => tally(binder).owned;

// Progress: { owned, total }. Usually the cards in it; a Pokédex binder counts
// its pockets instead (every Pokémon it is for, e.g. 0 / 151), and a pocket
// only counts as done once the card in it is collected.
const isDexBinder = (binder) => isSlotBinder(binder) && binder.pages?.some((page) => page.wants?.some(Boolean));
function tally(binder) {
  if (!isDexBinder(binder)) {
    const cards = cardList(binder);
    return { owned: cards.filter((card) => card.owned).length, total: cards.length };
  }
  let owned = 0;
  let total = 0;
  binder.pages.forEach((page) =>
    page.slots.forEach((entry, index) => {
      if (!page.wants?.[index] && !entry) return; // a free pocket with nothing in it
      total += 1;
      if (entry && binder.cards[entry]?.owned) owned += 1;
    }),
  );
  return { owned, total };
}

function loadLocalBinders() {
  try {
    const data = JSON.parse(storageGet(BINDERS_KEY) || "null");
    if (Array.isArray(data)) {
      data.forEach((binder) => {
        binder.kind ||= "collection";
        normalizePages(binder);
      });
      return data;
    }
  } catch {
    // fall through
  }

  // First start after the binders update: the old collection becomes a binder
  let old = {};
  try {
    old = JSON.parse(storageGet(OLD_OWNED_KEY) || "{}") || {};
  } catch {
    old = {};
  }

  const migrated = Object.keys(old).length
    ? [
        {
          id: uuid(),
          kind: "collection",
          name: "My cards",
          color: DEFAULT_COLORS[7],
          icon: BINDER_ICONS[0],
          createdAt: new Date().toISOString(),
          // These were cards you owned, so they start as collected
          cards: Object.fromEntries(
            Object.entries(old).map(([key, card]) => [key, cardRecord(card, true)]),
          ),
        },
      ]
    : [];

  storageSet(BINDERS_KEY, JSON.stringify(migrated));
  return migrated;
}

function saveLocal() {
  if (!cloud()) storageSet(BINDERS_KEY, JSON.stringify(binders));
}

// false when the database is missing the binder columns (kind, layout,
// pages: see supabase/schema.sql). Collections still work then.
let cloudHasBinderColumns = true;

// false when the database is missing the "shared" column (Social part of
// supabase/schema.sql): sharing with friends is off then
let cloudHasSharing = true;

// userId: whose binders (your own, or a friend's: then only what they share)
async function loadCloudBinders(userId = user.id) {
  const own = userId === user.id;
  const select = (columns) =>
    sb
      .from("binders")
      .select(`${columns}, binder_cards(card_key, card, added_at)`)
      .eq("user_id", userId)
      .order("created_at");

  // Newest columns first; 42703 = unknown column: that part of the SQL hasn't been run yet
  let { data: rows, error } = await select("id, name, color, icon, created_at, kind, layout, pages, shared");
  if (error?.code === "42703") {
    if (own) cloudHasSharing = false;
    ({ data: rows, error } = await select("id, name, color, icon, created_at, kind, layout, pages"));
  } else if (!error && own) {
    cloudHasSharing = true;
  }
  if (error?.code === "42703") {
    if (own) cloudHasBinderColumns = false;
    ({ data: rows, error } = await select("id, name, color, icon, created_at"));
  } else if (!error && own) {
    cloudHasBinderColumns = true;
  }
  if (error) throw error;

  return rows.map(binderFromRow);
}

function binderFromRow(row) {
  const binder = {
    id: row.id,
    kind: row.kind || "collection",
    layout: row.layout || "3x3",
    pages: row.pages || [],
    name: row.name,
    color: row.color,
    icon: row.icon,
    createdAt: row.created_at,
    shared: Boolean(row.shared),
    cards: Object.fromEntries(
      (row.binder_cards || [])
        .sort((a, b) => a.added_at.localeCompare(b.added_at))
        .map((item) => [item.card_key, item.card]),
    ),
  };
  // A person: the layout column holds the group, the icon column the photo
  if (isPerson(binder)) {
    binder.group = row.layout;
    binder.photo = row.icon || "";
    binder.icon = "";
    delete binder.layout;
  }
  normalizePages(binder);
  return binder;
}

const binderColumnsMissing = () =>
  new Error(
    "Binders need a small database update first: run the binder part of supabase/schema.sql in Supabase.",
  );

// Everything but a plain collection needs the binder columns (kind, layout, pages)
const needsBinderColumns = (binder) => (binder.kind || "collection") !== "collection";

// The row for the binders table (binder columns only where needed, so
// collections keep working on a database without them). People reuse the
// columns: layout = their Tomodachi collection, icon = their photo.
function binderRow(binder) {
  const row = {
    id: binder.id,
    user_id: user.id,
    name: binder.name,
    color: binder.color,
    icon: binder.icon,
    created_at: binder.createdAt,
  };
  if (isSlotBinder(binder)) Object.assign(row, { kind: "binder", layout: binder.layout, pages: binder.pages });
  if (isTomodachi(binder)) Object.assign(row, { kind: "tomodachi" });
  if (isPerson(binder)) Object.assign(row, { kind: "person", layout: binder.group, icon: binder.photo || "" });
  return row;
}

// Moves guest binders into the account (upsert, so a retry can't duplicate)
async function uploadBinders(list) {
  const collections = list.filter((binder) => !needsBinderColumns(binder));
  const others = list.filter(needsBinderColumns);

  if (collections.length) await run(sb.from("binders").upsert(collections.map(binderRow)));
  if (others.length) await run(sb.from("binders").upsert(others.map(binderRow)));

  const cards = list.flatMap((binder) =>
    Object.entries(binder.cards).map(([key, card]) => ({
      binder_id: binder.id,
      user_id: user.id,
      card_key: key,
      card,
    })),
  );

  if (cards.length) await run(sb.from("binder_cards").upsert(cards));
}

// fields: { name, color, icon, kind, layout }; a person: { name, color, group, photo }
async function createBinder({ name, color, icon = "", kind = "collection", layout = "3x3", group, photo }) {
  const binder = {
    id: uuid(),
    kind,
    name,
    color,
    icon,
    createdAt: new Date().toISOString(),
    cards: {},
  };

  if (kind === "binder") {
    binder.layout = layout;
    binder.pages = [];
    normalizePages(binder); // starts with one empty page
  }

  if (kind === "person") {
    binder.group = group;
    binder.photo = photo || "";
  }

  if (cloud()) {
    if (needsBinderColumns(binder) && !cloudHasBinderColumns) throw binderColumnsMissing();
    await run(sb.from("binders").insert(binderRow(binder)));
  }

  binders.push(binder);
  saveLocal();
  return binder;
}

// All pockets in page order, cut into pages of the new size
function relayoutPages(binder, layout) {
  const entries = binder.pages.flatMap((page) => page.slots);
  // Pokédex targets go with their pockets
  const wants = binder.pages.flatMap((page) => page.wants || Array(page.slots.length).fill(null));
  const hasWants = wants.some((want) => want != null);
  const names = binder.pages.map((page) => page.name); // kept in page order
  binder.layout = layout;
  const size = pocketsPerPage(binder);

  // Drop empty pockets at the very end, keep everything before
  while (entries.length && entries[entries.length - 1] === null && wants[entries.length - 1] == null) entries.pop();

  binder.pages = [];
  for (let start = 0; start < Math.max(entries.length, 1); start += size) {
    const page = newPage(size);
    entries.slice(start, start + size).forEach((entry, index) => (page.slots[index] = entry));
    if (hasWants) page.wants = Array.from({ length: size }, (_, index) => wants[start + index] ?? null);
    const name = names[binder.pages.length];
    if (name) page.name = name;
    binder.pages.push(page);
  }
}

async function updateBinder(binder, { name, color, icon, layout }) {
  const changes = { name, color, icon };
  const relayout = isSlotBinder(binder) && layout && layout !== binder.layout;

  // Work on a copy, so nothing changes if saving fails
  const next = { ...binder, pages: binder.pages?.map((page) => ({ ...page, slots: [...page.slots] })) };
  if (relayout) relayoutPages(next, layout);

  if (cloud()) {
    await run(
      sb
        .from("binders")
        .update(relayout ? { ...changes, layout: next.layout, pages: next.pages } : changes)
        .eq("id", binder.id),
    );
  }

  Object.assign(binder, changes);
  if (relayout) {
    binder.layout = next.layout;
    binder.pages = next.pages;
  }
  saveLocal();
}

// Name and photo of a person (a new photo is "" = back to the first letter)
async function updatePerson(person, { name, photo }) {
  if (cloud()) await run(sb.from("binders").update({ name, icon: photo }).eq("id", person.id));
  Object.assign(person, { name, photo });
  saveLocal();
}

async function deleteBinder(binder) {
  await deleteBinders([binder]);
}

// Several at once (one database request)
async function deleteBinders(list) {
  // A Tomodachi collection goes with its people
  const gone = list.flatMap((binder) => [binder, ...(isTomodachi(binder) ? peopleOf(binder) : [])]);

  // binder_cards rows go with it (on delete cascade)
  if (cloud()) {
    await run(sb.from("binders").delete().in("id", gone.map((item) => item.id)));
  }

  binders = binders.filter((item) => !gone.includes(item));
  saveLocal();
  // Gone for good: not archived any more either
  if (gone.some((item) => archivedIds.has(item.id))) {
    gone.forEach((item) => archivedIds.delete(item.id));
    saveArchived();
  }
}

// ---------- Archive ----------
// Archived collections, binders and Tomobako are hidden from Collection (and
// from "Add to"), not deleted: Collection → Archived shows them again. The
// list is saved with the other settings (also in the account).
const ARCHIVED_KEY = "archivedBindersV1";
const archivedIds = (() => {
  try {
    return new Set(JSON.parse(storageGet(ARCHIVED_KEY) || "[]"));
  } catch {
    return new Set();
  }
})();
const saveArchived = () => storageSet(ARCHIVED_KEY, JSON.stringify([...archivedIds]));
const isArchived = (binder) => archivedIds.has(binder.id);

// ---------- Binder pockets ----------
// binder.pages = [{ id, slots: [entry id or null, ...] }] in page order.
// The number of a pocket comes from its position: page 2, pocket 3 of a
// 3×3 binder is number 12. Moving a page renumbers everything after it.

// Saves the page layout (one small update)
async function saveBinderPages(binder, pages) {
  if (cloud()) {
    if (!cloudHasBinderColumns) throw binderColumnsMissing();
    await run(sb.from("binders").update({ pages }).eq("id", binder.id));
  }
  binder.pages = pages;
  saveLocal();
}

const copyPages = (binder) => binder.pages.map((page) => ({ ...page, slots: [...page.slots] }));

// Puts a card into a pocket (replacing what was there)
async function placeCard(binder, pageIndex, slotIndex, card) {
  const pages = copyPages(binder);
  const old = pages[pageIndex].slots[slotIndex];
  const entry = uuid();
  const record = cardRecord(card);

  pages[pageIndex].slots[slotIndex] = entry;

  if (cloud()) {
    if (!cloudHasBinderColumns) throw binderColumnsMissing();
    await run(
      sb.from("binder_cards").insert({
        binder_id: binder.id,
        user_id: user.id,
        card_key: entry,
        card: record,
      }),
    );
    if (old) await run(sb.from("binder_cards").delete().eq("binder_id", binder.id).eq("card_key", old));
  }

  binder.cards[entry] = record;
  if (old) delete binder.cards[old];
  await saveBinderPages(binder, pages);
  return entry;
}

// Empties a pocket
async function clearSlot(binder, pageIndex, slotIndex) {
  const pages = copyPages(binder);
  const entry = pages[pageIndex].slots[slotIndex];
  if (!entry) return;
  pages[pageIndex].slots[slotIndex] = null;

  if (cloud()) {
    await run(sb.from("binder_cards").delete().eq("binder_id", binder.id).eq("card_key", entry));
  }
  delete binder.cards[entry];
  await saveBinderPages(binder, pages);
}

// Drag and drop: the two pockets swap (moving onto an empty pocket = move)
async function swapSlots(binder, from, to) {
  const pages = copyPages(binder);
  const a = pages[from.page].slots[from.slot];
  pages[from.page].slots[from.slot] = pages[to.page].slots[to.slot];
  pages[to.page].slots[to.slot] = a;
  await saveBinderPages(binder, pages);
}

async function addPage(binder, atIndex = binder.pages.length) {
  const pages = copyPages(binder);
  pages.splice(atIndex, 0, newPage(pocketsPerPage(binder)));
  await saveBinderPages(binder, pages);
}

async function movePage(binder, fromIndex, toIndex) {
  if (fromIndex === toIndex) return;
  const pages = copyPages(binder);
  const [page] = pages.splice(fromIndex, 1);
  pages.splice(toIndex, 0, page);
  await saveBinderPages(binder, pages);
}

// Deletes a page and the cards in it
async function deletePage(binder, pageIndex) {
  const pages = copyPages(binder);
  const [page] = pages.splice(pageIndex, 1);
  if (!pages.length) pages.push(newPage(pocketsPerPage(binder)));

  const entries = page.slots.filter(Boolean);
  if (cloud() && entries.length) {
    await run(sb.from("binder_cards").delete().eq("binder_id", binder.id).in("card_key", entries));
  }
  entries.forEach((entry) => delete binder.cards[entry]);
  await saveBinderPages(binder, pages);
}

// Into the next empty pockets, adding pages if needed
async function placeInEmptyPockets(binder, cards) {
  const pages = copyPages(binder);
  const size = pocketsPerPage(binder);
  const rows = [];

  cards.forEach((card) => {
    let spot = null;
    pages.some((page, pageIndex) => {
      const slot = page.slots.indexOf(null);
      if (slot >= 0) spot = { pageIndex, slot };
      return slot >= 0;
    });
    if (!spot) {
      pages.push(newPage(size));
      spot = { pageIndex: pages.length - 1, slot: 0 };
    }
    const entry = uuid();
    pages[spot.pageIndex].slots[spot.slot] = entry;
    rows.push([entry, cardRecord(card)]);
  });

  if (cloud() && rows.length) {
    if (!cloudHasBinderColumns) throw binderColumnsMissing();
    await run(
      sb.from("binder_cards").insert(
        rows.map(([entry, card]) => ({ binder_id: binder.id, user_id: user.id, card_key: entry, card })),
      ),
    );
  }

  rows.forEach(([entry, card]) => (binder.cards[entry] = card));
  await saveBinderPages(binder, pages);
  return rows.length;
}

async function addCard(binder, card) {
  const key = cardKey(card);
  const record = cardRecord(card);

  if (cloud()) {
    await run(
      sb.from("binder_cards").upsert({
        binder_id: binder.id,
        user_id: user.id,
        card_key: key,
        card: record,
      }),
    );
  }

  binder.cards[key] = record;
  saveLocal();
}

// Adds many cards at once (one database request). Cards already in the
// binder are left as they are. Returns how many were added.
async function addCards(binder, cards) {
  const records = cards
    .filter((card) => !binder.cards[cardKey(card)])
    .map((card) => [cardKey(card), cardRecord(card)]);

  if (!records.length) return 0;

  if (cloud()) {
    await run(
      sb.from("binder_cards").upsert(
        records.map(([key, card]) => ({
          binder_id: binder.id,
          user_id: user.id,
          card_key: key,
          card,
        })),
      ),
    );
  }

  records.forEach(([key, card]) => (binder.cards[key] = card));
  saveLocal();
  return records.length;
}

// Collected or not (stored inside the card record, so no database change needed)
// How many copies you have (collections). Older cards have no number yet:
// collected = 1, not collected = 0.
const quantityOf = (record) => record?.qty ?? (record?.owned ? 1 : 0);

// Collected or not; keeps the number of copies in step (collected = at least 1)
const setCardOwned = (binder, key, owned) =>
  updateCardRecord(binder, key, {
    owned,
    qty: owned ? Math.max(1, quantityOf(binder.cards[key])) : 0,
  });

// A number of copies; 0 = not collected
const setCardQuantity = (binder, key, qty) =>
  updateCardRecord(binder, key, { qty: Math.max(0, qty), owned: qty > 0 });

// Changes some fields of a card in a binder (owned, types, set name...)
async function updateCardRecord(binder, key, fields) {
  if (!binder.cards[key]) return; // removed in the meantime
  const record = { ...binder.cards[key], ...fields };

  if (cloud()) {
    await run(
      sb
        .from("binder_cards")
        .update({ card: record })
        .eq("binder_id", binder.id)
        .eq("card_key", key),
    );
  }

  binder.cards[key] = record;
  saveLocal();
}

async function removeCard(binder, key) {
  if (cloud()) {
    await run(
      sb
        .from("binder_cards")
        .delete()
        .eq("binder_id", binder.id)
        .eq("card_key", key),
    );
  }

  delete binder.cards[key];
  saveLocal();
}

// Removes many cards at once (one database request)
async function removeCards(binder, keys) {
  if (cloud()) {
    await run(
      sb
        .from("binder_cards")
        .delete()
        .eq("binder_id", binder.id)
        .in("card_key", keys),
    );
  }

  keys.forEach((key) => delete binder.cards[key]);
  saveLocal();
}

// Marks many cards collected / not collected (each card is its own row)
async function setCardsOwned(binder, keys, owned) {
  let failed = null;
  await forEachLimited(keys, 6, async (key) => {
    try {
      await setCardOwned(binder, key, owned);
    } catch (error) {
      failed = error;
    }
  });
  if (failed) throw failed;
}

// ---------- Profile data ----------

async function loadProfile() {
  const select = (columns) => sb.from("profiles").select(columns).eq("id", user.id).maybeSingle();
  let { data, error } = await select("username, avatar_url, showcase");
  if (error?.code === "42703") ({ data, error } = await select("username, avatar_url")); // no showcase column yet
  if (error) throw error;
  return { username: "", avatar_url: "", ...data, showcase: data?.showcase || [] };
}

async function saveProfile(fields) {
  await run(
    sb.from("profiles").upsert({
      id: user.id,
      ...fields,
      updated_at: new Date().toISOString(),
    }),
  );

  profile = { ...profile, ...fields };
}

// blob = the cropped square JPEG made by the crop dialog
async function uploadAvatar(blob) {
  const path = `${user.id}/avatar.jpg`;
  const bucket = sb.storage.from(CONFIG.avatarBucket);

  await run(
    bucket.upload(path, blob, { upsert: true, contentType: "image/jpeg" }),
  );

  // ?v= makes browsers show the new picture instead of a cached one
  const { publicUrl } = bucket.getPublicUrl(path).data;
  await saveProfile({ avatar_url: `${publicUrl}?v=${Date.now()}` });
}

// ---------- DOM ----------

const $ = (id) => document.getElementById(id);

const views = {
  home: $("homeView"),
  collection: $("collectionView"),
  tomodachi: $("tomodachiView"),
  binder: $("binderView"),
  scan: $("scanView"),
  grades: $("gradesView"),
  scanReport: $("scanReportView"),
  social: $("socialView"),
  socialSettings: $("socialSettingsView"),
  addFriend: $("addFriendView"),
  friend: $("friendView"),
  friendBinder: $("friendBinderView"),
  stores: $("storesView"),
  extras: $("extrasView"),
  coin: $("coinView"),
  profile: $("profileView"),
  settings: $("settingsView"),
};

// Which tab is highlighted for each view
const tabOfView = {
  home: "home",
  collection: "collection",
  tomodachi: "collection",
  binder: "collection",
  scan: "grades", // the camera is opened from the Scans tab
  grades: "grades",
  scanReport: "grades",
  social: "social",
  socialSettings: "social", // your showcase and sharing
  addFriend: "social", // search by username
  friend: "social", // someone's profile
  friendBinder: "social", // a collection a friend shared
  stores: "home", // Home → Stores: online shops and shops to visit
  extras: "home", // Home → Extras: small tools
  coin: "home", // Home → Extras → Coin flip
  profile: "profile",
  settings: "profile",
};

const homeView = views.home;
const tabBar = document.querySelector(".tab-bar");
const tabs = document.querySelectorAll(".tab");

const searchInput = $("searchInput");
const cardGrid = $("cardGrid");
const statusLine = $("status");
const loadMoreButton = $("loadMore");

const cardDialog = $("cardDialog");
const cardDetails = $("cardDetails");

// ---------- API ----------

async function fetchJson(url) {
  const response = await fetch(url);

  if (!response.ok) {
    throw new Error(`Request failed (${response.status}): ${url}`);
  }

  return response.json();
}

// TCGdex gives a base URL; add the quality and extension to get an image
// The picture of a card. TCGdex has pictures for only ~30% of Japanese
// cards; for most of the others data/ja-images.json (made by
// scripts/update-ja-images.mjs) knows the picture in TCGplayer's catalogue.
function imageUrl(card, quality) {
  if (card.image) return `${card.image}/${quality}.webp`;

  const productId =
    card.tp || // extra promo cards (see jaCardsByEnglishName)
    (card.lang === "ja" && jaImages?.[setIdOf(card)]?.[normalizeCardNumber(card.localId)]) ||
    // English cards TCGdex has no picture for (Trainer Gallery etc.)
    (card.lang === "en" && enImages?.[setIdOf(card)]?.[normalizeEnNumber(card.localId)]);
  return productId
    ? `https://tcgplayer-cdn.tcgplayer.com/product/${productId}_${quality === "high" ? "in_1000x1000" : "200w"}.jpg`
    : "";
}

// "006" -> "6" (how data/ja-images.json stores numbers)
function normalizeCardNumber(localId) {
  const value = String(localId || "").toLowerCase();
  return /^\d+$/.test(value) ? String(Number(value)) : value;
}

// "TG01" -> "tg1", "025" -> "25" (how data/en-images.json stores numbers)
function normalizeEnNumber(localId) {
  const value = String(localId || "").toLowerCase();
  const match = /^([a-z]*)0*(\d+)([a-z]*)$/.exec(value);
  return match ? `${match[1]}${match[2]}${match[3]}` : value;
}

let enImages = null; // English set id -> { card number -> TCGplayer product id }
let enImagesRequest = null;

function loadEnImages() {
  enImagesRequest ||= fetch("./data/en-images.json")
    .then((response) => (response.ok ? response.json() : {}))
    .catch(() => ({}))
    .then((data) => {
      enImages = data.cards || {};
    });
  return enImagesRequest;
}

let jaImages = null; // set id -> { card number -> TCGplayer product id }
let jaSetNames = {}; // Japanese set id -> English name ("M5" -> "Abyss Eye")
let jaImagesRequest = null;

function loadJaImages() {
  jaImagesRequest ||= fetch("./data/ja-images.json")
    .then((response) => (response.ok ? response.json() : {}))
    .catch(() => ({}))
    .then((data) => {
      jaImages = data.cards || {};
      jaSetNames = data.setNames || {};
    });
  return jaImagesRequest;
}

// ---------- Cardmarket ----------
// The Cardmarket button in card details opens a Google search made to put the
// card's Cardmarket page first: only cardmarket.com, with Cardmarket's own
// words for the card where known.
//   site:cardmarket.com Abyss Eye Mega Darkrai ex m5114
// data/cardmarket/*.json (made by scripts/update-cardmarket.mjs from
// Cardmarket's public catalogue) has "Abyss-Eye/Mega-Darkrai-ex-V3" (set /
// product name) per Cardmarket product; the card's details from TCGdex give
// the product id. The code Cardmarket puts at the end of its page addresses
// comes from the card ("m5" + "114", "MEW" + "006"). Without Cardmarket's
// words: the card's English name, the set name as printed ("30th
// CELEBRATION", else its English name) and the code or number. Cards in an
// Asian language get their language too ("Japanese"): those have their own
// pages on Cardmarket. English and German cards share one page, so no
// language word for them.
// (A link from Google can't carry Cardmarket's filters, e.g. sellers from
// Germany: set them once on the page.)

const CARDMARKET_SHARD = 2500; // product ids per file (see the script)
const cardmarketShards = new Map();

function loadCardmarketShard(productId) {
  const shard = Math.floor(productId / CARDMARKET_SHARD);
  if (!cardmarketShards.has(shard)) {
    cardmarketShards.set(
      shard,
      fetch(`./data/cardmarket/${shard}.json`)
        .then((response) => (response.ok ? response.json() : {}))
        .catch(() => ({})),
    );
  }
  return cardmarketShards.get(shard);
}

// Cardmarket's product id in a card's TCGdex details
const cardmarketProductOf = (fullCard) =>
  fullCard?.pricing?.cardmarket?.idProduct ||
  (fullCard?.variants_detailed || []).map((variant) => variant.thirdParty?.cardmarket).find(Boolean) ||
  null;

// The end of the page address: "m5114" (Japanese), "MEW006" / "LORTG05" (English, German)
function cardmarketCode(card) {
  const setId = setIdOf(card);
  if (card.lang === "ja") return `${setId.toLowerCase()}${card.localId}`;
  if (card.lang === "en" || card.lang === "de") {
    const abbr = setMaps.en?.get(setId)?.abbr; // German sets = English sets
    return abbr ? `${abbr.split(":")[0]}${card.localId}` : null; // "LOR:TG" -> "LOR"
  }
  return null;
}

const googleSearch = (words) =>
  `https://www.google.com/search?${new URLSearchParams({ q: ["site:cardmarket.com", ...words].filter(Boolean).join(" ") })}`;

// "Abyss-Eye/Mega-Darkrai-ex-V3" -> ["Abyss Eye", "Mega Darkrai ex"] (the
// "V3" = 3rd version of that card in the set: the code tells which one)
function cardmarketWords(path) {
  return path
    .split("/")
    .map((part) => part.replace(/-V\d+$/, "").replaceAll("-", " ").trim())
    .filter(Boolean);
}

const CARDMARKET_LANGUAGE_WORDS = { ja: "Japanese", "zh-tw": "Chinese", "zh-cn": "Chinese", id: "Indonesian" };
const cardmarketLanguage = (card) => CARDMARKET_LANGUAGE_WORDS[card.lang] || "";

// Without Cardmarket's words: "<English name> <set name> <code or number> <language>"
function cardmarketSearchUrl(card) {
  const set = setInfoOf(card);
  // The set's own name when it's in Latin letters ("30th CELEBRATION"), as
  // Cardmarket uses it; else its English name ("アビスアイ" -> "Abyss Eye")
  const printed = set?.name && !hasJapanese(set.name) ? set.name : "";
  const setName =
    printed || set?.nameEn || (card.lang === "de" ? setMaps.en?.get(setIdOf(card))?.name : "") || setNameOf(card);
  return googleSearch([
    englishNameOf(card) || card.name,
    setName,
    cardmarketCode(card) || card.localId,
    cardmarketLanguage(card),
  ]);
}

// The best search for this card (Cardmarket's own words where known)
async function cardmarketUrl(card, fullCard) {
  const productId = cardmarketProductOf(fullCard);
  if (productId) {
    await loadSets("en"); // English set codes ("MEW")
    const path = (await loadCardmarketShard(productId))[productId];
    if (path) return googleSearch([...cardmarketWords(path), cardmarketCode(card), cardmarketLanguage(card)]);
  }
  // The search needs the English name: make sure it's loaded
  if (ASIAN_LANGUAGES.has(card.lang)) await loadJaNames();
  if (card.lang === "de" && !englishNameOf(card)) {
    const setId = setIdOf(card);
    try {
      const list = await fetchList(`${CONFIG.apiBase}/en/cards?set.id=eq:${encodeURIComponent(setId)}`);
      englishSetCards.set(setId, { names: new Map(list.map((item) => [item.localId, item.name])) });
    } catch {
      // the German name then
    }
  }
  return cardmarketSearchUrl(card);
}

// From the app on the home screen, links open inside the app. iPhones have
// a special address ("x-safari-https://...") that opens the Safari app
// instead; used only there.
const runsAsHomeScreenApp = () =>
  navigator.standalone === true || window.matchMedia("(display-mode: standalone)").matches;
const isApple = () => /iPhone|iPad|iPod/.test(navigator.userAgent) ||
  (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

// Which browser app opens outside links (Cardmarket, Home → Stores) from
// the home-screen app on an iPhone. iOS has no address for "the default
// browser", so it's chosen in Settings; each browser has its own address.
const BROWSER_KEY = "linkBrowserV1";
const LINK_BROWSERS = [
  ["safari", "Safari"],
  ["chrome", "Chrome"],
  ["firefox", "Firefox"],
  ["edge", "Edge"],
  ["brave", "Brave"],
  ["app", "Inside traq"],
];
let linkBrowser = storageGet(BROWSER_KEY) || "safari";

// Which maps app opens a shop on Home → Stores (iPhone). iOS doesn't tell
// web apps which navigation app is the default, so it's chosen in Settings.
const MAPS_APP_KEY = "mapsAppV1";
const MAPS_APPS = [
  ["google", "Google Maps"],
  ["apple", "Apple Maps"],
];
let mapsApp = storageGet(MAPS_APP_KEY) || "google";

function browserAddress(href) {
  const secure = href.startsWith("https://");
  const rest = href.replace(/^https?:\/\//, "");
  if (linkBrowser === "chrome") return `${secure ? "googlechromes" : "googlechrome"}://${rest}`;
  if (linkBrowser === "firefox") return `firefox://open-url?url=${encodeURIComponent(href)}`;
  if (linkBrowser === "edge") return `microsoft-edge-${secure ? "https" : "http"}://${rest}`;
  if (linkBrowser === "brave") return `brave://open-url?url=${encodeURIComponent(href)}`;
  return `x-safari-${secure ? "https" : "http"}://${rest}`;
}

// Click handler for outside links (target="_blank"): elsewhere they already
// open in a browser tab
function openOutside(event) {
  const link = event.currentTarget;
  if (!runsAsHomeScreenApp() || !isApple() || linkBrowser === "app") return; // normal new tab
  if (!/^https?:\/\//.test(link.href)) return;
  event.preventDefault();
  window.location.href = browserAddress(link.href);
}
const openCardmarket = openOutside;

function renderBrowserChoices() {
  $("mapsPanel").hidden = !isApple();
  $("mapsChoices").replaceChildren(
    ...MAPS_APPS.map(([value, label]) =>
      createChip(label, mapsApp === value, () => {
        mapsApp = value;
        storageSet(MAPS_APP_KEY, value);
        renderBrowserChoices();
      }),
    ),
  );
  $("browserPanel").hidden = !isApple();
  $("browserChoices").replaceChildren(
    ...LINK_BROWSERS.map(([value, label]) =>
      createChip(label, linkBrowser === value, () => {
        linkBrowser = value;
        storageSet(BROWSER_KEY, value);
        renderBrowserChoices();
      }),
    ),
  );
}

// ---------- Card element ----------

// binder: when set, the card is shown inside that binder (button = Remove)
// entry: a binder's pocket entry (its cards are kept per pocket, not per card)
function createCard(card, { binder = null, entry = null } = {}) {
  const element = document.createElement("article");
  element.className = "card";

  // Lets the browser pick the right font for Japanese text
  if (card.lang) element.lang = card.lang;

  const source = imageUrl(card, "low");

  if (/^https?:\/\//i.test(source)) {
    const image = document.createElement("img");
    image.className = "card-image";
    image.src = source;
    image.alt = card.name || "Pokémon card";
    image.loading = "lazy";

    image.onerror = () => {
      const placeholder = document.createElement("div");
      placeholder.className = "image-placeholder";
      placeholder.textContent = card.name || "Image unavailable";
      image.replaceWith(placeholder);
    };

    element.appendChild(image);
  } else {
    const placeholder = document.createElement("div");
    placeholder.className = "image-placeholder";
    placeholder.textContent = card.name || "No image available";
    element.appendChild(placeholder);
  }

  const content = document.createElement("div");
  content.className = "card-content";

  const title = document.createElement("div");
  title.className = "card-title";
  title.textContent = card.name || "Unknown card";

  // Not English: the official English name underneath ("チルタリスex" / "Altaria ex")
  const titleEn = document.createElement("div");
  titleEn.className = "card-title-en";
  element.refreshEnglishName = () => {
    const english = englishNameOf(card);
    titleEn.textContent = english && english !== card.name ? english : "";
  };
  element.refreshEnglishName();
  loadEnglishNamesFor(card);

  // Line 1: set. Line 2: "20/189 · Holo". In a binder: the version you have;
  // in search: every version the card exists in ("Non-holo / Reverse holo")
  const meta = document.createElement("div");
  meta.className = "card-meta";

  const setLine = document.createElement("span");
  setLine.textContent = setLabelOf(card);

  const numberLine = document.createElement("span");
  const refreshNumberLine = () => {
    // Only when there's a choice: a card that exists in one version only
    // (e.g. a special illustration rare) shows nothing here
    let versions = "";
    if (binder) {
      const record = binder.cards[entry || cardKey(card)] || card;
      const variant = variantOf(record);
      versions = record.variants?.length > 1 && variant ? VARIANT_NAMES[variant] : "";
    } else {
      const list = card.variants || searchData.variants.get(cardKey(card)) || [];
      versions = list.length > 1 ? list.map((variant) => VARIANT_NAMES[variant]).join(" / ") : "";
    }
    numberLine.textContent = [numberLabel(card), versions].filter(Boolean).join(" · ");
  };
  refreshNumberLine();
  element.refreshNumberLine = refreshNumberLine;

  meta.append(setLine, numberLine);

  const actions = document.createElement("div");
  actions.className = "card-actions";

  const key = entry || cardKey(card);
  const ownedButton = document.createElement("button");

  const refreshOwnedButton = () => {
    if (binder) {
      // Not collected yet: shown in grey
      element.classList.toggle("missing", !binder.cards[key]?.owned);
      return;
    }

    const added = inAnyBinder(card);
    ownedButton.textContent = added ? "In binder ✓" : "Add +";
    ownedButton.className = added ? "owned" : "";
  };

  refreshOwnedButton();
  element.refreshOwned = refreshOwnedButton; // called after binders change

  const toggleCollected = async () => {
    const owned = !binder.cards[key]?.owned;

    element.classList.toggle("missing", !owned); // show it right away
    navigator.vibrate?.(15);

    const ok = await attempt(
      () => setCardOwned(binder, key, owned),
      "Could not save. Try again.",
    );

    refreshOwnedButton();
    refreshQuantity();
    if (ok) {
      updateBinderInfo();
      refreshBinderStats();
      showToast(owned ? `Collected ${card.name || "card"} ✓` : "Marked as not collected");
    }
  };

  // Collections: [−] 2 [+] = copies you have (tap the card for details)
  const quantity = document.createElement("div");
  quantity.className = "qty-control";
  const minus = Object.assign(document.createElement("button"), { type: "button", textContent: "−" });
  const count = Object.assign(document.createElement("span"), { className: "qty-count" });
  const plus = Object.assign(document.createElement("button"), { type: "button", textContent: "+" });
  minus.setAttribute("aria-label", "One copy less");
  plus.setAttribute("aria-label", "One copy more");
  quantity.append(minus, count, plus);

  const refreshQuantity = () => {
    if (!binder) return;
    const qty = quantityOf(binder.cards[key]);
    count.textContent = String(qty);
    count.setAttribute("aria-label", `${qty} ${qty === 1 ? "copy" : "copies"}`);
    minus.disabled = qty <= 0;
  };

  const changeQuantity = async (change) => {
    const qty = Math.max(0, quantityOf(binder.cards[key]) + change);
    count.textContent = String(qty); // show it right away
    element.classList.toggle("missing", qty === 0);
    const ok = await attempt(() => setCardQuantity(binder, key, qty), "Could not save. Try again.");
    refreshQuantity();
    refreshOwnedButton();
    if (ok) {
      updateBinderInfo();
      refreshBinderStats();
    }
  };

  minus.addEventListener("click", () => changeQuantity(-1));
  plus.addEventListener("click", () => changeQuantity(1));

  if (binder) {
    // In a collection: [− 2 +] [⋯] — the ⋯ menu has collect / version / remove
    refreshQuantity();

    const moreButton = document.createElement("button");
    moreButton.className = "more-button";
    moreButton.textContent = "⋯";
    moreButton.setAttribute("aria-label", "More");
    moreButton.addEventListener("click", () => {
      // Exists in more than one version: choose which one you have
      const record = binder.cards[key] || card;
      const versions =
        record.variants?.length > 1
          ? [
              { heading: "Version" },
              ...record.variants.map((variant) => ({
                label: `${VARIANT_NAMES[variant]}${variantOf(record) === variant ? " ✓" : ""}`,
                action: async () => {
                  const ok = await attempt(
                    () => updateCardRecord(binder, key, { variant }),
                    "Could not save. Try again.",
                  );
                  if (ok) element.refreshNumberLine();
                },
              })),
              { heading: "" },
            ]
          : [];

      openCardMenu(moreButton, [
        ...versions,
        {
          label: binder.cards[key]?.owned ? "Mark as not collected" : "Mark as collected",
          action: toggleCollected,
        },
        // A binder's cards are removed from their pocket (in Binder view)
        !entry && {
          label: "Remove from binder",
          danger: true,
          action: async () => {
            const ok = await attempt(
              () => removeCard(binder, key),
              "Could not remove the card. Try again.",
            );
            if (ok) {
              element.remove();
              updateBinderInfo();
            }
          },
        },
      ].filter(Boolean));
    });

    actions.append(quantity, moreButton);
    element.classList.add("in-binder");
  } else {
    ownedButton.addEventListener("click", () => openPicker(card));
    actions.append(ownedButton);
  }

  // Cards can be selected (tick in the corner): search results to add them
  // to a binder, binder cards to mark or remove them together
  const place = binder ? binder.id : "search";
  const tick = document.createElement("span");
  tick.className = "select-tick";
  tick.setAttribute("aria-hidden", "true");
  element.appendChild(tick);

  element.refreshSelected = () =>
    element.classList.toggle(
      "selected",
      selection.place === place && selection.cards.has(key),
    );
  element.refreshSelected();

  content.append(title, titleEn, meta, actions);
  element.appendChild(content);

  const selecting = () => selection.place === place;

  addCardGestures(element, {
    // While selecting, a tap selects / unselects instead of opening details
    onTap: () =>
      selecting() ? toggleSelected(card) : openCardDetails(card, { canAdd: !binder }),
    // Hold: while selecting = select; in a binder = collected <-> not
    // collected; in search = start selecting
    onHold: () => {
      if (selecting()) toggleSelected(card);
      else if (binder) toggleCollected();
      else startSelecting("search", card);
    },
  });

  return element;
}

// ---------- ⋯ menu ----------

const cardMenu = $("cardMenu");

function closeCardMenu() {
  cardMenu.hidden = true;
  cardMenu.replaceChildren();
}

// items: [{ label, action, danger }] or { heading } (a small title, or a
// divider line when empty) — shown next to the anchor button. An item with
// submenu (a function giving items, may be async) opens those in the same
// menu instead, with a Back row first.
function openCardMenu(anchor, items) {
  closeCardMenu();

  items.forEach(({ label, action, danger, heading, icon, submenu }) => {
    if (heading !== undefined) {
      const title = document.createElement("div");
      title.className = heading ? "menu-heading" : "menu-divider";
      title.textContent = heading;
      cardMenu.appendChild(title);
      return;
    }

    const item = document.createElement("button");
    item.type = "button";
    item.role = "menuitem";
    item.className = danger ? "danger" : "";
    if (icon) {
      // A little icon before the label
      item.classList.add("menu-with-icon");
      const symbol = document.createElement("span");
      symbol.className = "menu-icon";
      setIcon(symbol, icon);
      item.append(symbol, Object.assign(document.createElement("span"), { textContent: label }));
    } else {
      item.textContent = label;
    }
    if (submenu) {
      item.appendChild(Object.assign(document.createElement("span"), { className: "menu-more", textContent: "›" }));
      item.setAttribute("aria-haspopup", "menu");
      item.addEventListener("click", async () => {
        item.disabled = true;
        let subItems;
        try {
          subItems = await submenu();
        } catch (error) {
          console.error(error);
          closeCardMenu();
          showToast(withReason("Couldn't load the list.", error));
          return;
        }
        openCardMenu(anchor, [
          { label: "‹ Back", action: () => openCardMenu(anchor, items) },
          { heading: label },
          ...subItems,
        ]);
      });
    } else {
      item.addEventListener("click", () => {
        closeCardMenu();
        action();
      });
    }
    cardMenu.appendChild(item);
  });

  cardMenu.hidden = false;

  // Below the button, right edges lined up; above it if there's no room
  const box = anchor.getBoundingClientRect();
  const menu = cardMenu.getBoundingClientRect();
  const below = box.bottom + 6 + menu.height < window.innerHeight - 90;

  // Never off the top of the screen (a tall menu scrolls inside instead)
  cardMenu.style.top = `${Math.max(8, below ? box.bottom + 6 : box.top - 6 - menu.height)}px`;
  cardMenu.style.left = `${Math.max(8, box.right - menu.width)}px`;
}

document.addEventListener("pointerdown", (event) => {
  if (!cardMenu.hidden && !cardMenu.contains(event.target)) closeCardMenu();
});
window.addEventListener("scroll", () => cardMenu.hidden || closeCardMenu(), { passive: true });

// Tap = onTap, tap and hold = onHold. Buttons on the card keep working
// normally; moving the finger (scrolling) cancels both.
const HOLD_MS = 330;

function addCardGestures(element, { onTap, onHold }) {
  let timer = null;
  let start = null;
  let held = false;

  const cancel = () => {
    clearTimeout(timer);
    timer = null;
    element.classList.remove("pressing");
  };

  element.addEventListener("pointerdown", (event) => {
    if (event.button > 0 || event.target.closest("button")) return;

    held = false;
    start = { x: event.clientX, y: event.clientY };

    if (onHold) {
      element.classList.add("pressing");
      timer = setTimeout(() => {
        timer = null;
        held = true;
        element.classList.remove("pressing");
        onHold();
      }, HOLD_MS);
    }
  });

  element.addEventListener("pointermove", (event) => {
    if (start && Math.hypot(event.clientX - start.x, event.clientY - start.y) > 10) {
      start = null;
      cancel();
    }
  });

  element.addEventListener("pointerup", cancel);
  element.addEventListener("pointercancel", () => {
    start = null;
    cancel();
  });
  element.addEventListener("pointerleave", cancel);

  element.addEventListener("click", (event) => {
    if (event.target.closest("button")) return;

    // The click that follows a hold must not also open the details
    if (held) {
      held = false;
      return;
    }

    if (start) onTap();
    start = null;
  });

  // No "save image" menu when holding the card
  if (onHold) element.addEventListener("contextmenu", (event) => event.preventDefault());
}

function refreshSearchCards() {
  cardGrid.querySelectorAll(".card").forEach((card) => card.refreshOwned?.());
}

// A person's round picture: their photo, or the first letter of their name
// on their colour (like other apps do when there's no picture)
function createPersonAvatar(person, size = "") {
  const avatar = document.createElement("div");
  avatar.className = `person-avatar ${size}`.trim();
  avatar.setAttribute("aria-hidden", "true");
  const color = person.color || DEFAULT_COLORS[7];
  avatar.style.setProperty("--person-color", color);
  avatar.style.setProperty("--person-ink", inkFor(color));

  const showLetter = () => {
    avatar.replaceChildren();
    // The first character as you see it (also emoji, accents, 日本語)
    const name = (person.name || "").trim() || "?";
    const first = Intl.Segmenter ? [...new Intl.Segmenter().segment(name)][0].segment : [...name][0];
    avatar.textContent = first.toLocaleUpperCase();
  };

  if (person.photo) {
    const image = document.createElement("img");
    image.alt = "";
    image.src = person.photo;
    image.onerror = showLetter;
    avatar.appendChild(image);
  } else {
    showLetter();
  }
  return avatar;
}

// Coloured square with the binder's icon (a person: their round picture)
function createCover(binder, size = "") {
  if (isPerson(binder)) return createPersonAvatar(binder, size);
  const cover = document.createElement("div");
  cover.className = `binder-cover ${size}`.trim();
  cover.style.setProperty("--binder-color", binder.color || DEFAULT_COLORS[7]);
  cover.style.setProperty("--cover-ink", inkFor(binder.color || DEFAULT_COLORS[7]));
  setIcon(cover, binder.icon);
  cover.setAttribute("aria-hidden", "true");
  return cover;
}

// ---------- Sets and types ----------
// TCGdex's search results only have id, number, name and image. The set comes
// from the card id ("swsh3-20" = set "swsh3", card 20) plus the list of sets
// (one request per language, also gives the release order). Types come from
// extra searches per type, and are stored with cards in binders.

const TYPE_ORDER = [
  "Grass", "Fire", "Water", "Lightning", "Psychic", "Fighting",
  "Darkness", "Metal", "Fairy", "Dragon", "Colorless",
];

const setMaps = {}; // language -> Map(set id -> { id, lang, name, date, order, official })
const setRequests = {};

// Pokémon TCG Pocket (the phone game) is in TCGdex too, as the "tcgp" series
// (sets A1, A2b, P-A, B1...). traq is for real cards only: those sets are left
// out of the set lists and their cards out of every search.
const pocketSets = {}; // language -> Set(set id)
const POCKET_SERIES = "tcgp";
const isPocketCard = (card) => Boolean(pocketSets[card.lang]?.has(setIdOf(card)));

// Release dates: data/set-dates.json (made by scripts/update-set-dates.mjs),
// plus sets looked up later because they're newer than the file
const SET_DATES_KEY = "setDatesV1";
let setDatesRequest = null;

function loadSetDates() {
  setDatesRequest ||= fetch("./data/set-dates.json")
    .then((response) => (response.ok ? response.json() : {}))
    .catch(() => ({}))
    .then((file) => {
      let extra = {};
      try {
        extra = JSON.parse(storageGet(SET_DATES_KEY) || "{}");
      } catch {
        extra = {};
      }
      const dates = Object.fromEntries(
        CONFIG.languages.map((language) => [
          language,
          { ...file[language], ...extra[language] },
        ]),
      );
      dates.abbr = file.abbr || {}; // official abbreviations: { en: { "sv03.5": "MEW" } }
      return dates;
    });

  return setDatesRequest;
}

function loadSets(language) {
  setRequests[language] ||= Promise.all([
    fetchJson(`${CONFIG.apiBase}/${language}/sets`),
    loadSetDates(),
    ASIAN_LANGUAGES.has(language) ? loadJaImages() : null, // extra pictures + English set names
    language === "en" ? loadEnImages() : null, // extra pictures for English cards
    // Not every language has TCG Pocket (Japanese doesn't): no series = nothing to hide
    fetchJson(`${CONFIG.apiBase}/${language}/series/${POCKET_SERIES}`).catch(() => null),
  ])
    .then(([list, dates, , , pocket]) => {
      pocketSets[language] = new Set((pocket?.sets || []).map((set) => set.id));
      setMaps[language] = new Map(
        list
          .filter((set) => !pocketSets[language].has(set.id))
          .map((set, index) => [
            set.id,
            {
              id: set.id,
              lang: language,
              name: set.name,
              // Japanese sets: the English name too ("アビスアイ" + "Abyss Eye")
              nameEn: ASIAN_LANGUAGES.has(language) ? jaSetNames[set.id] || "" : "",
              date: dates[language]?.[set.id] || "",
              // Code printed on cards: "MEW" (English), the set id for Japanese ("SV2a")
              abbr: dates.abbr?.[language]?.[set.id] || "",
              order: index,
              official: set.cardCount?.official,
            },
          ]),
      );
    })
    .catch((error) => {
      console.error("Could not load sets:", error);
      delete setRequests[language]; // try again next time
    });

  return setRequests[language];
}

const loadAllSets = () => Promise.all(CONFIG.languages.map(loadSets));

// Sets without a date (newer than the file): look them up and remember them
const dateLookups = new Set();

async function fillMissingDates(sets) {
  const missing = sets.filter(
    (set) => !set.date && !dateLookups.has(`${set.lang}/${set.id}`),
  );
  if (!missing.length) return false;

  let extra = {};
  try {
    extra = JSON.parse(storageGet(SET_DATES_KEY) || "{}");
  } catch {
    extra = {};
  }

  await forEachLimited(missing.slice(0, 20), 4, async (set) => {
    dateLookups.add(`${set.lang}/${set.id}`);
    try {
      const full = await fetchJson(
        `${CONFIG.apiBase}/${set.lang}/sets/${encodeURIComponent(set.id)}`,
      );
      if (full.releaseDate) {
        set.date = full.releaseDate;
        (extra[set.lang] ||= {})[set.id] = full.releaseDate;
      }
    } catch (error) {
      console.error("Could not look up set:", error);
    }
  });

  storageSet(SET_DATES_KEY, JSON.stringify(extra));
  return true;
}

const setInfoOf = (card) => setMaps[card.lang]?.get(setIdOf(card));
// The set a card is grouped and filtered by: "en/sm115" (also for Shiny Vault cards)
const setKeyOf = (card) => `${card.lang}/${mainSetId(setIdOf(card))}`;

// Finds a set by what's typed:
//   "PAF"                      -> the whole set (number: null)
//   "PAF 234", "paf234",
//   "SV2a 006/165", "sv03.5-6" -> that set, that card number
//   "Abyss Eye", "paldean fates 12" -> a set by its name (Japanese sets also
//                              by their English name), maybe with a number
// Codes are the official abbreviation (English: "MEW") or the set id
// (Japanese: "SV2a"). Returns { sets: ["en/sv04.5"], number, code, byName }
// or null when the text isn't a set (then it's searched as a card name).
function parseSetNumber(text, langs = CONFIG.languages) {
  const raw = text.trim();
  if (!raw) return null;

  const setsFor = (code) => {
    const wanted = code.toLowerCase();
    const sets = [];
    langs.forEach((language) => {
      setMaps[language]?.forEach((set) => {
        if (set.id.toLowerCase() === wanted || set.abbr.toLowerCase() === wanted) {
          sets.push(`${language}/${set.id}`);
        }
      });
    });
    return sets;
  };

  const found = (code, number) => {
    const sets = setsFor(code);
    return sets.length ? { sets, number, code } : null;
  };

  // Just a code
  if (/^[a-z0-9.\-]+$/i.test(raw)) {
    const whole = found(raw, null);
    if (whole) return whole;
  }

  // Code, then a space / - / #, then the number (and maybe "/165")
  const spaced = raw.match(/^([a-z0-9.\-]+?)[\s\-#]+([a-z]*\d+[a-z]*)(?:\s*\/\s*\d+)?$/i);
  if (spaced) {
    const result = found(spaced[1], spaced[2]);
    if (result) return result;
  }

  // No space: "PAF234" - try the longest code first
  const compact = raw.replace(/\s*\/\s*\d+$/, "");
  for (let split = compact.length - 1; split > 0; split--) {
    const code = compact.slice(0, split);
    const number = compact.slice(split);
    if (!/^\d+$/.test(number) || !/[a-z]/i.test(code)) continue;
    const result = found(code, number);
    if (result) return result;
  }

  // The set's name (whole name, any case / punctuation), maybe with a number
  const plain = (value) => value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
  const byName = (name, number) => {
    const wanted = plain(name);
    if (wanted.length < 3) return null;
    const sets = [];
    langs.forEach((language) => {
      setMaps[language]?.forEach((set) => {
        if (plain(set.name) === wanted || (set.nameEn && plain(set.nameEn) === wanted)) {
          sets.push(`${language}/${set.id}`);
        }
      });
    });
    return sets.length ? { sets, number, code: name, byName: true } : null;
  };

  const named = byName(raw, null);
  if (named) return named;

  const withNumber = raw.match(/^(.+?)\s+#?(\d+)(?:\s*\/\s*\d+)?$/);
  if (withNumber) return byName(withNumber[1], withNumber[2]);

  return null;
}

// A card number, alone or after a name:
//   "TG05", "tg5", "GG23", "SWSH075"      -> letters + digits
//   "006/165", "1/SV-P"                    -> number / set size (or set code)
//   "pikachu TG05", "pikachu 25"           -> name + number (any number)
// Returns { name, number, total, candidates } or null.
function parseCardNumber(text) {
  const words = text.trim().split(/\s+/);
  const last = (words.pop() || "").replace(/^#/, "");
  const name = words.join(" ");

  const coded = /^([a-z]{1,6})-?(\d{1,4})([a-z]?)$/i.exec(last);
  if (coded) {
    // TCGdex writes them in capitals, often with 2 or 3 digits: try those
    const [, letters, digits, end] = coded;
    const candidates = [digits, digits.padStart(2, "0"), digits.padStart(3, "0")].map(
      (number) => `${letters.toUpperCase()}${number}${end.toUpperCase()}`,
    );
    return { name, number: last, total: "", candidates: [...new Set(candidates)] };
  }

  const fraction = /^(\d{1,4})\s*\/\s*([a-z0-9-]+)$/i.exec(last);
  if (fraction) {
    const [, digits, total] = fraction;
    // "Contains" search; 3 digits keeps it narrow ("006" matches 006, 1006...)
    return { name, number: digits, total, candidates: [digits.padStart(3, "0")], contains: true };
  }

  // A plain number only together with a name ("pikachu 25")
  if (name && /^\d{1,4}$/.test(last)) return { name, number: last, total: "", candidates: [] };
  return null;
}

// Does this card have that number (and set size, for "006/165")?
function matchesCardNumber(card, parsed) {
  if (!sameNumber(card.localId, parsed.number) &&
      normalizeEnNumber(card.localId) !== normalizeEnNumber(parsed.number)) return false;
  if (!parsed.total) return true;
  if (/^\d+$/.test(parsed.total)) {
    // The set must really have that many cards (promo sets have no size)
    return Number(setInfoOf(card)?.official) === Number(parsed.total);
  }
  return setIdOf(card).toLowerCase() === parsed.total.toLowerCase();
}

// Card number "006" matches "6", "06" and "006"
function sameNumber(localId, number) {
  const a = String(localId || "").toLowerCase();
  const b = String(number || "").toLowerCase();
  if (/^\d+$/.test(a) && /^\d+$/.test(b)) return Number(a) === Number(b);
  return a === b;
}

// Oldest first: by release date, then by the API's order
function compareSets(a, b) {
  const dateA = a?.date || "9999";
  const dateB = b?.date || "9999";
  if (dateA !== dateB) return dateA < dateB ? -1 : 1;
  return (a?.order ?? Infinity) - (b?.order ?? Infinity) || 0;
}

// Subsets: cards from the same packs as a main set that the card database
// keeps as a set of their own (Hidden Fates' Shiny Vault, the Classic
// Collection of Celebrations and of 30th Celebration, the Trainer Galleries,
// Crown Zenith's Galarian Gallery). traq shows them inside their main set:
// picking the main set finds them too, and collections group them under it.
// Same ids in every language that has them.
const SUBSET_OF = {
  sma: "sm115",
  "swsh4.5sv": "swsh4.5",
  cel25cc: "cel25",
  swsh9tg: "swsh9",
  swsh10tg: "swsh10",
  swsh11tg: "swsh11",
  swsh12tg: "swsh12",
  "swsh12.5gg": "swsh12.5",
  "30th-c": "30th",
};
const isSubset = (setId) => Boolean(SUBSET_OF[setId]);
const mainSetId = (setId) => SUBSET_OF[setId] || setId;
// A main set and its subsets in this language: ["sm115", "sma"]
const withSubsets = (language, setId) => [
  setId,
  ...Object.keys(SUBSET_OF).filter((subset) => SUBSET_OF[subset] === setId && setMaps[language]?.has(subset)),
];
// The main set a card is shown in (its own set when it isn't in a subset)
const mainSetInfoOf = (card) => setMaps[card.lang]?.get(mainSetId(setIdOf(card))) || setInfoOf(card);

function setIdOf(card) {
  const id = card.id || "";
  const suffix = card.localId ? `-${card.localId}` : "";
  if (suffix && id.endsWith(suffix)) return id.slice(0, -suffix.length);
  return id.slice(0, id.lastIndexOf("-")) || id;
}

// "アビスアイ · Abyss Eye" for Japanese sets with an English name
function setLabel(set) {
  if (!set) return "";
  // German sets have the same ids as the English ones
  const english = set.nameEn || (set.lang === "de" ? setMaps.en?.get(set.id)?.name : "");
  return english && english !== set.name ? `${set.name} · ${english}` : set.name;
}
const setLabelOf = (card) => setLabel(setInfoOf(card)) || setNameOf(card);
// The main set's name for a subset card ("Hidden Fates" for a Shiny Vault card)
const mainSetLabelOf = (card) =>
  (isSubset(setIdOf(card)) && setLabel(mainSetInfoOf(card))) || setLabelOf(card) || setIdOf(card);

const setNameOf = (card) =>
  card.setName || setMaps[card.lang]?.get(setIdOf(card))?.name || "";


// "20/189" like printed on the card (just "SWSH075" for promo-style numbers)
function numberLabel(card) {
  if (!card.localId) return "";
  const official = setMaps[card.lang]?.get(setIdOf(card))?.official;
  return official && /^\d+$/.test(card.localId)
    ? `${card.localId}/${official}`
    : `#${card.localId}`;
}

// Holo versions. card.variants = the versions this card exists in,
// card.variant = the one you have (when there's a choice)
const VARIANT_NAMES = { normal: "Non-holo", holo: "Holo", reverse: "Reverse holo" };

// From TCGdex's { normal, holo, reverse, ... } to ["normal", "reverse"]
const variantList = (variants) =>
  Object.keys(VARIANT_NAMES).filter((name) => variants?.[name]);

const variantOf = (card) =>
  card.variants?.includes(card.variant) ? card.variant : card.variants?.[0];

// A card's rarity: stored on binder cards, looked up for search results
// (only for the rarities chosen in the filter, see loadSearchRarities)
const rarityOf = (card) => card.rarity ?? searchData.rarities.get(cardKey(card));

// Array of types ([] for trainers / energy), or null while not known yet
const typesOf = (card) =>
  Array.isArray(card.types) ? card.types : searchData.types.get(cardKey(card)) ?? null;

// ---------- Sort & filter ----------
// Saved per place: the search, and each binder separately.
// { sort: [{ field, dir }], types: [], langs: [], sets: [], collected }

const FILTERS_KEY = "filtersV1";

const emptyFilters = () => ({
  sort: [],
  types: [],
  langs: [],
  sets: [], // "<language>/<set id>"
  rarities: [], // "Special illustration rare", ...
  collected: "all", // all | yes | no (binders only)
  groupBySet: false, // collections: false | "asc" (oldest set first; on by default there) | "desc" (newest first)
});

// 3-way toggles ("By set", "By type"): off -> ascending -> descending -> off
const nextGrouping = (value) => (value === "asc" ? "desc" : value === "desc" ? false : "asc");

function showGrouping(button, label, value) {
  button.setAttribute("aria-pressed", String(Boolean(value)));
  button.textContent = value ? `${label} ${value === "desc" ? "↓" : "↑"}` : label;
  button.setAttribute(
    "aria-label",
    value ? `${label}, ${value === "desc" ? "descending" : "ascending"}. Tap to change.` : `${label}: off`,
  );
}

// Collections sorted by set first (before the "By set" toggle): grouped by
// set now, with the set taken out of the sort levels
function migrateGroupBySet(filters) {
  Object.entries(filters).forEach(([place, value]) => {
    if (place === "search" || place === "slot" || !value?.sort) return;
    if (value.groupBySet === undefined && value.sort[0]?.field === "set") {
      value.groupBySet = value.sort[0].dir === "desc" ? "desc" : "asc";
      value.sort = value.sort.slice(1);
    }
    if (value.groupBySet === true) value.groupBySet = "asc"; // on/off from before
  });
  return filters;
}

let allFilters = (() => {
  try {
    const data = JSON.parse(storageGet(FILTERS_KEY) || "{}");
    return data && typeof data === "object" ? migrateGroupBySet(data) : {};
  } catch {
    return {};
  }
})();

// "By set" is on by default now. Collections saved before were off only
// because that was the default then: switched on once (switching it off
// again is kept)
const GROUP_BY_SET_DEFAULT_KEY = "groupBySetDefaultV1";
if (!storageGet(GROUP_BY_SET_DEFAULT_KEY)) {
  Object.entries(allFilters).forEach(([place, value]) => {
    if (place !== "search" && place !== "slot" && value && value.groupBySet === false) value.groupBySet = "asc";
  });
  storageSet(FILTERS_KEY, JSON.stringify(allFilters));
  storageSet(GROUP_BY_SET_DEFAULT_KEY, "1");
}

// place: "search" or a binder id
function filtersFor(place) {
  // Inside a collection "By set" is on by default (not for the search)
  const defaults = isSearchPlace(place) ? {} : { groupBySet: "asc" };
  // Missing settings filled in on the same object: a new copy each time would
  // leave the dialog's buttons changing an old copy (e.g. "Collected")
  const filters = (allFilters[place] ||= {});
  Object.entries({ ...emptyFilters(), ...defaults }).forEach(([name, value]) => {
    if (!(name in filters)) filters[name] = value;
  });
  return filters;
}

const saveFilters = () => storageSet(FILTERS_KEY, JSON.stringify(allFilters));

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

const typeRank = (card) => {
  const types = typesOf(card);
  return types?.length ? TYPE_ORDER.indexOf(types[0]) : TYPE_ORDER.length;
};

// Each field: label + compare(a, b) for "ascending"
const SORT_FIELDS = {
  name: { label: "Name", compare: (a, b) => collator.compare(a.name || "", b.name || "") },
  set: {
    label: "Set (release date)",
    // Subset cards right after their main set's cards
    compare: (a, b) =>
      compareSets(mainSetInfoOf(a), mainSetInfoOf(b)) ||
      collator.compare(setKeyOf(a), setKeyOf(b)) ||
      isSubset(setIdOf(a)) - isSubset(setIdOf(b)) ||
      collator.compare(setNameOf(a), setNameOf(b)),
  },
  number: { label: "Card number", compare: (a, b) => collator.compare(a.localId || "", b.localId || "") },
  type: { label: "Type", compare: (a, b) => typeRank(a) - typeRank(b) },
  // Every print of a Pokémon together (reprints, Radiant / Shining / ☆
  // versions…), oldest first; Trainers and Energy at the end, by name
  dex: {
    label: "Pokédex number",
    compare: (a, b) => {
      const first = dexNumberOf(a);
      const second = dexNumberOf(b);
      return (
        first - second ||
        (first === NO_DEX ? collator.compare(a.name || "", b.name || "") : 0) ||
        // The same Pokémon: oldest print first
        SORT_FIELDS.set.compare(a, b) ||
        SORT_FIELDS.number.compare(a, b)
      );
    },
  },
  lang: { label: "Language", compare: (a, b) => collator.compare(a.lang || "", b.lang || "") },
  added: { label: "Date added", binderOnly: true, compare: (a, b) => a._index - b._index },
  collected: {
    label: "Collected",
    binderOnly: true,
    compare: (a, b) => Number(Boolean(b.owned)) - Number(Boolean(a.owned)), // collected first
  },
};

// ---------- Pokédex number of a card ----------
// Found from the card's name with data/pokemon.json (English, German and
// Japanese names): "Radiant Charizard", "Schimmerndes Glurak", "かがやく
// リザードン" -> 6. The first Pokémon named wins ("Pikachu & Zekrom GX" -> 25),
// the longest name where one contains another ("Mewtwo", not "Mew").
// Japanese / Chinese / Indonesian cards by their English name
// (data/ja-names.json) where there is one. TCGdex's own number is used where
// it was stored with the card (enrichBinder).
// Trainers, Energy and unknown names: NO_DEX, so they come last.

const NO_DEX = 100000;
let dexIndex = null; // { latin: Map(name -> number), kana: [[name, number]] longest first }
const dexNumberCache = new Map(); // cardKey|name -> number
let dexLoading = false;

const latinWords = (text) =>
  String(text || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .split(/[^a-z0-9♀♂]+/)
    .filter(Boolean);

function buildDexIndex() {
  const latin = new Map();
  const kana = [];
  pokemonNames.forEach(([number, en, ja, de]) => {
    [en, de].forEach((name) => {
      const key = latinWords(name).join(" ");
      if (key && !latin.has(key)) latin.set(key, number);
    });
    if (ja) kana.push([foldKana(ja), number]);
  });
  kana.sort((a, b) => b[0].length - a[0].length);
  dexIndex = { latin, kana };
}

function dexFromName(name) {
  if (!name) return NO_DEX;
  // Latin: the earliest word where a name starts, the longest name there
  const words = latinWords(name);
  for (let start = 0; start < words.length; start++) {
    for (let length = Math.min(4, words.length - start); length >= 1; length--) {
      const number = dexIndex.latin.get(words.slice(start, start + length).join(" "));
      if (number) return number;
    }
  }
  // Japanese: the name that comes first in it (longest when tied)
  const folded = foldKana(name);
  let best = null;
  for (const [kana, number] of dexIndex.kana) {
    const at = folded.indexOf(kana);
    if (at >= 0 && (!best || at < best.at)) best = { at, number };
  }
  return best ? best.number : NO_DEX;
}

// Loads what's needed (once), then shows the list again in the new order
function loadDexNames() {
  if (dexLoading) return;
  dexLoading = true;
  Promise.allSettled([loadPokemonNames(), loadJaNames()]).then(() => {
    dexLoading = false;
    if (!pokemonNames) return;
    dexNumberCache.clear();
    if (currentView === "binder") renderBinderCards();
    else if (currentView === "home") showSearchResults();
  });
}

function dexNumberOf(card) {
  if (!pokemonNames || !jaNamesData) {
    loadDexNames();
    return NO_DEX;
  }
  if (!dexIndex) buildDexIndex();
  const types = typesOf(card);
  if (Array.isArray(types) && !types.length) return NO_DEX; // Trainer / Energy
  if (card.dexId?.length) return Number(card.dexId[0]) || NO_DEX; // from TCGdex
  const key = `${cardKey(card)}|${card.name}`;
  if (!dexNumberCache.has(key)) {
    // Japanese / Chinese: the English name first (older Japanese names in
    // TCGdex are machine translated); an English name that's no Pokémon is a
    // Trainer ("Thunder Mountain", not サンダー = Zapdos)
    const english = ASIAN_LANGUAGES.has(card.lang) && !card.extra ? englishNameOf(card) : "";
    dexNumberCache.set(key, english ? dexFromName(english) : dexFromName(card.name));
  }
  return dexNumberCache.get(key);
}

// All rarities TCGdex knows (for Home / the pocket search), most common first
const RARITY_ORDER = [
  "Common", "Uncommon", "Rare", "Rare Holo", "Holo Rare", "Double rare", "Triple Rare",
  "Illustration rare", "Special illustration rare", "Ultra Rare", "Hyper rare",
  "Secret Rare", "Shiny rare", "Shiny Ultra Rare", "ACE SPEC Rare", "Character Rare",
  "Character Super Rare", "Promo",
];
let allRarities = [];

async function loadRarities() {
  if (allRarities.length) return allRarities;
  const lists = await Promise.allSettled(
    CONFIG.languages.map((language) => fetchJson(`${CONFIG.apiBase}/${language}/rarities`)),
  );
  const found = new Set(lists.flatMap((result) => (result.status === "fulfilled" ? result.value : [])));
  found.delete("None");
  const rank = (rarity) => (RARITY_ORDER.includes(rarity) ? RARITY_ORDER.indexOf(rarity) : 999);
  allRarities = [...found].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
  return allRarities;
}

const needsTypes = (filters) =>
  filters.types.length > 0 || filters.sort.some((level) => level.field === "type");

const activeFilterCount = (filters) =>
  filters.sort.length +
  [filters.types, filters.langs, filters.sets, filters.rarities].filter((list) => list.length).length +
  (filters.collected !== "all" ? 1 : 0);

// cards: in their default order. Returns the cards to show, in order.
function applyFilters(cards, filters) {
  const shown = cards.filter((card) => {
    if (filters.langs.length && !filters.langs.includes(card.lang)) return false;
    if (filters.sets.length && !filters.sets.includes(setKeyOf(card))) {
      return false;
    }

    if (filters.types.length) {
      const types = typesOf(card) || [];
      const matches = types.length
        ? types.some((type) => filters.types.includes(type))
        : filters.types.includes("none");
      if (!matches) return false;
    }

    if (filters.rarities.length && !filters.rarities.includes(rarityOf(card))) return false;

    if (filters.collected === "yes" && !card.owned) return false;
    if (filters.collected === "no" && card.owned) return false;

    return true;
  });

  // Grouped by set: the set (by release date) always comes first, then the sort levels
  const levels = filters.groupBySet
    ? [{ field: "set", dir: filters.groupBySet === "desc" ? "desc" : "asc" }, ...filters.sort]
    : filters.sort;
  if (!levels.length) return shown;

  // Sort level 1, then level 2 for ties, and so on; then the default order
  const order = new Map(shown.map((card, index) => [card, index]));

  return shown.sort((a, b) => {
    for (const { field, dir } of levels) {
      const result = SORT_FIELDS[field]?.compare(a, b) || 0;
      if (result) return dir === "desc" ? -result : result;
    }
    return order.get(a) - order.get(b);
  });
}

// ---------- Sort & filter dialog ----------

const filterDialog = $("filterDialog");
let filterPlace = "search"; // which list the dialog is changing

// Home and the pocket search: lists of TCGdex cards (not a collection)
const isSearchPlace = (place) => place === "search" || place === "slot";

// Sets the dialog offers: on Home / in the pocket search every set (to browse
// a set without typing), in a collection only the sets of its cards
function filterSets() {
  if (isSearchPlace(filterPlace)) {
    // Subsets come with their main set
    return CONFIG.languages.flatMap((language) => [...(setMaps[language]?.values() || [])].filter((set) => !isSubset(set.id)));
  }

  const binder = binders.find((item) => item.id === filterPlace);
  const sets = new Map();
  Object.values(binder?.cards || {}).forEach((card) => {
    const value = setKeyOf(card);
    if (sets.has(value)) return;
    sets.set(value, mainSetInfoOf(card) || {
      id: mainSetId(setIdOf(card)),
      lang: card.lang,
      name: setNameOf(card) || setIdOf(card),
      date: "",
    });
  });
  return [...sets.values()];
}

// The cards of the collection the dialog is for
const filterSource = () =>
  Object.values(binders.find((binder) => binder.id === filterPlace)?.cards || {});

async function openFilters(place) {
  filterPlace = place;
  $("setSearch").value = "";

  // Sections open when something is chosen in them (Set always on Home)
  const filters = filtersFor(place);
  $("typeSection").open = filters.types.length > 0;
  $("raritySection").open = filters.rarities.length > 0;
  $("langSection").open = filters.langs.length > 0;
  $("setSection").open = filters.sets.length > 0 || isSearchPlace(place);

  renderFilterDialog();
  filterDialog.showModal();

  if (isSearchPlace(place) && !allRarities.length) {
    loadRarities().then(() => filterDialog.open && renderFilterDialog());
  }

  // The full set list may still be loading
  await loadAllSets();
  if (filterDialog.open && filterPlace === place) renderSetList();
}

function createChip(label, active, onClick) {
  const chip = document.createElement("button");
  chip.type = "button";
  chip.className = "chip";
  chip.textContent = label;
  chip.setAttribute("aria-pressed", String(active));
  chip.addEventListener("click", onClick);
  return chip;
}

function toggleInList(list, value) {
  const index = list.indexOf(value);
  if (index >= 0) list.splice(index, 1);
  else list.push(value);
}

function renderFilterDialog() {
  const filters = filtersFor(filterPlace);
  const inBinder = !isSearchPlace(filterPlace);

  // Sort levels: [field] [direction] [×]
  const levels = $("sortLevels");
  levels.replaceChildren();

  const usable = Object.entries(SORT_FIELDS).filter(([, field]) => inBinder || !field.binderOnly);

  filters.sort.forEach((level, index) => {
    const row = document.createElement("div");
    row.className = "sort-level";

    const label = document.createElement("span");
    label.className = "sort-step muted";
    label.textContent = index ? "then" : "";

    const select = document.createElement("select");
    select.setAttribute("aria-label", `Sort level ${index + 1}`);
    usable.forEach(([value, field]) => {
      const usedElsewhere = filters.sort.some((other, i) => i !== index && other.field === value);
      if (usedElsewhere) return;
      select.add(new Option(field.label, value, false, value === level.field));
    });
    select.addEventListener("change", () => {
      level.field = select.value;
      // Every print of a Pokémon together: not split up by set (can be
      // switched on again)
      if (level.field === "dex" && inBinder) filters.groupBySet = false;
      filtersChanged();
    });

    const direction = document.createElement("button");
    direction.type = "button";
    direction.className = "direction-button";
    direction.textContent = level.dir === "desc" ? "↓ Descending" : "↑ Ascending";
    direction.addEventListener("click", () => {
      level.dir = level.dir === "desc" ? "asc" : "desc";
      filtersChanged();
    });

    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "remove-level";
    remove.textContent = "×";
    remove.setAttribute("aria-label", "Remove this sort");
    remove.addEventListener("click", () => {
      filters.sort.splice(index, 1);
      filtersChanged();
    });

    row.append(label, select, direction, remove);
    levels.appendChild(row);
  });

  const unused = usable.filter(([value]) => !filters.sort.some((level) => level.field === value));
  const addButton = $("addSort");
  addButton.hidden = !unused.length;
  addButton.textContent = filters.sort.length ? "+ Then sort by" : "+ Add sort";

  // Collected (binders only)
  $("collectedSection").hidden = !inBinder;
  const collected = $("collectedChoices");
  collected.replaceChildren(
    ...[
      ["all", "All"],
      ["yes", "Collected"],
      ["no", "Not collected"],
    ].map(([value, label]) =>
      createChip(label, filters.collected === value, () => {
        filters.collected = value;
        filtersChanged();
      }),
    ),
  );

  // Types (+ "No type" for trainers and energy)
  $("typeChips").replaceChildren(
    ...[...TYPE_ORDER, "none"].map((type) =>
      createChip(type === "none" ? "No type" : type, filters.types.includes(type), () => {
        toggleInList(filters.types, type);
        filtersChanged();
      }),
    ),
  );

  // Rarities: every rarity on Home / in the pocket search, a collection's own otherwise
  const rarities = isSearchPlace(filterPlace)
    ? allRarities
    : [...new Set(filterSource().map((card) => card.rarity).filter(Boolean))].sort();
  const shownRarities = [...new Set([...filters.rarities, ...rarities])];
  $("rarityChips").replaceChildren(
    ...(shownRarities.length
      ? shownRarities.map((rarity) =>
          createChip(rarity, filters.rarities.includes(rarity), () => {
            toggleInList(filters.rarities, rarity);
            filtersChanged();
          }),
        )
      : [Object.assign(document.createElement("span"), {
          className: "muted",
          textContent: isSearchPlace(filterPlace) ? "Loading..." : "No rarities yet.",
        })]),
  );

  // How many are chosen, shown on each folded section
  const chosen = (list) => (list.length ? `${list.length} chosen` : "");
  $("typeCount").textContent = chosen(filters.types);
  $("rarityCount").textContent = chosen(filters.rarities);
  $("langCount").textContent = filters.langs.map((language) => language.toUpperCase()).join(", ");

  // Languages
  $("langChips").replaceChildren(
    ...CONFIG.languages.map((language) =>
      createChip(language.toUpperCase(), filters.langs.includes(language), () => {
        toggleInList(filters.langs, language);
        filtersChanged();
      }),
    ),
  );

  renderSetList();
}

// Set list: "2023-09-22  151  EN". Selected sets first, then newest first.
// The search box matches the name, the set code or the date.
const SET_LIST_LIMIT = 150;

function renderSetList() {
  const filters = filtersFor(filterPlace);
  const search = $("setSearch").value.trim().toLowerCase();
  const all = filterSets();

  const matches = all
    .filter((set) =>
      !search ||
      `${set.name} ${set.nameEn || ""} ${set.abbr || ""} ${set.id} ${set.date} ${set.lang}`.toLowerCase().includes(search),
    )
    .sort((a, b) => {
      const selectedA = filters.sets.includes(`${a.lang}/${a.id}`);
      const selectedB = filters.sets.includes(`${b.lang}/${b.id}`);
      if (selectedA !== selectedB) return selectedA ? -1 : 1;
      return compareSets(b, a); // newest first
    });

  $("setCount").textContent = filters.sets.length ? `${filters.sets.length} chosen` : "";

  const list = $("setList");
  list.replaceChildren();

  if (!matches.length) {
    const empty = document.createElement("p");
    empty.className = "muted set-empty";
    empty.textContent = all.length ? "No set matches." : "No sets yet.";
    list.appendChild(empty);
    return;
  }

  matches.slice(0, SET_LIST_LIMIT).forEach((set) => {
    const value = `${set.lang}/${set.id}`;

    const row = document.createElement("button");
    row.type = "button";
    row.className = "set-row";
    row.setAttribute("aria-pressed", String(filters.sets.includes(value)));

    const date = document.createElement("span");
    date.className = "set-date";
    date.textContent = set.date || "—";

    const name = document.createElement("span");
    name.className = "set-name";
    name.textContent = set.name;
    if (set.nameEn && set.nameEn !== set.name) {
      const english = document.createElement("small");
      english.className = "set-name-en";
      english.textContent = set.nameEn;
      name.appendChild(english);
    }

    const language = document.createElement("span");
    language.className = "set-lang";
    language.textContent = set.lang.toUpperCase();

    row.append(date, name, language);
    row.addEventListener("click", () => {
      toggleInList(filters.sets, value);
      filtersChanged();
    });
    list.appendChild(row);
  });

  if (matches.length > SET_LIST_LIMIT) {
    const more = document.createElement("p");
    more.className = "muted set-empty";
    more.textContent = `${matches.length - SET_LIST_LIMIT} more — type to narrow it down.`;
    list.appendChild(more);
  }

  // Newer sets than the dates file: look up their dates, then show them
  fillMissingDates(matches.slice(0, SET_LIST_LIMIT)).then((looked) => {
    if (looked && filterDialog.open) renderSetList();
  });
}

$("setSearch").addEventListener("input", renderSetList);

function filtersChanged() {
  saveFilters();
  renderFilterDialog();
  updateFilterBadges();

  if (filterPlace === "search") {
    // Some filters change which cards are loaded (sets, languages); the
    // others only filter / sort what's loaded
    if (sourceKey(currentSearchSource()) !== searchData.sourceKey) runSearch();
    else showSearchResults();
  } else if (filterPlace === "slot") {
    if (sourceKey(slotSource()) !== slotSearch.sourceKey) runSlotSearch();
    else showSlotResults();
  } else if (currentView === "binder") {
    renderBinderCards();
  }
}

function updateFilterBadges() {
  const set = (button, count) => {
    const badge = button.querySelector(".filter-badge");
    badge.hidden = !count;
    badge.textContent = String(count);
    button.classList.toggle("active", count > 0);
  };

  set($("searchFilter"), activeFilterCount(filtersFor("search")));
  // (not created here: the first time, the pocket search copies Home's languages)
  set($("slotFilter"), allFilters.slot ? activeFilterCount(filtersFor("slot")) : 0);
  if (openBinderId) set($("binderFilter"), activeFilterCount(filtersFor(openBinderId)));
}

$("addSort").addEventListener("click", () => {
  const filters = filtersFor(filterPlace);
  const inBinder = !isSearchPlace(filterPlace);
  const next = Object.entries(SORT_FIELDS).find(
    ([value, field]) =>
      (inBinder || !field.binderOnly) && !filters.sort.some((level) => level.field === value),
  );
  if (!next) return;

  filters.sort.push({ field: next[0], dir: "asc" });
  filtersChanged();
});

$("filterReset").addEventListener("click", () => {
  allFilters[filterPlace] = emptyFilters();
  filtersChanged();
});

$("filterDone").addEventListener("click", () => filterDialog.close());

// ---------- Home: search ----------
// All results are loaded at once (a name search is at most a few hundred
// cards), so sorting and filtering always cover every result. They are
// shown 60 at a time.

const SEARCH_CHUNK = 60;

const searchData = {
  source: { query: "", sets: [], langs: [], types: [], dexIds: [], active: false }, // what was loaded
  sourceKey: "",
  requestId: 0, // used to ignore outdated responses
  results: [], // every card found, in the default order
  shownList: [], // results after filters and sorting
  shown: 0, // how many of shownList are on screen
  failed: 0, // requests that could not be loaded
  types: new Map(), // "<language>/<id>" -> types, for this search
  typesLoaded: false,
  variants: new Map(), // "<language>/<id>" -> ["normal", "reverse"...]
  rarities: new Map(), // "<language>/<id>" -> rarity (for the chosen rarities)
  raritiesLoaded: new Set(), // rarities already looked up for this search
  forceName: "", // "MEW" searched as a name instead of the set MEW
};

const searchInfo = $("searchInfo");

// Logo big + centred before a search, small at the top after it
function setIdle(idle) {
  if (homeView.classList.contains("idle") === idle) return;

  const apply = () => homeView.classList.toggle("idle", idle);

  const reduceMotion = window.matchMedia(
    "(prefers-reduced-motion: reduce)",
  ).matches;

  // No animation while a dialog (e.g. Sort & filter) is open: the animation
  // would be drawn on top of the dialog
  const dialogOpen = Boolean(document.querySelector("dialog[open]"));

  if (document.startViewTransition && !reduceMotion && !dialogOpen) {
    document.startViewTransition(apply);
  } else {
    apply();
  }
}

// ---------- What to load ----------
// A search loads cards from TCGdex based on the typed name and the filters:
//  - chosen sets: only those sets (with the name too, if one is typed)
//  - a name: cards with that name, in the chosen languages
// Without a name or a set nothing is loaded: the other filters (language,
// type, sorting) are presets, e.g. "always English", used once you search.
// They then filter and sort what was loaded.

const hasJapanese = (text) => /[぀-ヿ㐀-鿿ｦ-ﾟ]/.test(text);

// Words after a Pokémon's name that Japanese cards also have in Latin letters
const NAME_SUFFIXES = ["ex", "gx", "v", "vmax", "vstar", "v-union", "break", "prime", "lv.x", "star"];

function currentSearchSource() {
  const query = searchInput.value.trim();
  const filters = filtersFor("search");

  return {
    query,
    sets: [...filters.sets],
    langs: filters.langs.length ? [...filters.langs] : [...CONFIG.languages],
    types: [], // types are filtered after loading
    active: Boolean(query || filters.sets.length),
  };
}

const sourceKey = (source) =>
  JSON.stringify([source.query, source.sets, source.langs, source.types, source.active]);

// English name -> Pokédex numbers, so Japanese cards of the same Pokémon are
// found too ("Dragapult" -> 887 -> ドラパルト). Uses TCGdex's English GraphQL.
const dexCache = new Map();

async function dexIdsFor(query) {
  const key = query.toLowerCase();
  if (dexCache.has(key)) return dexCache.get(key);

  let ids = [];
  try {
    const response = await fetch(`${CONFIG.apiBase}/graphql`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        query: "query ($name: String) { cards(filters: { name: $name }) { dexId } }",
        variables: { name: query },
      }),
    });
    const cards = (await response.json())?.data?.cards || [];

    // Cards of one Pokémon only (tag teams would add their partner too)
    const single = cards.filter((card) => card.dexId?.length === 1);
    ids = [...new Set((single.length ? single : cards).flatMap((card) => card.dexId || []))];
  } catch (error) {
    console.error("Could not look up the Pokédex number:", error);
  }

  ids = ids.slice(0, 10);
  dexCache.set(key, ids);
  return ids;
}

// The requests for the current search. extra adds a filter, e.g.
// "types=Fire" or "variants.holo=true" (used to find types / versions).
function searchRequests(extra = "") {
  return buildRequests(searchData.source, extra);
}

// The requests for any search source (Home, or the pocket search)
function buildRequests(source, extra = "") {
  const { query, sets, langs, types, dexIds } = source;

  // Where to look: each chosen set, or each chosen language
  const places = sets.length
    ? [
        // A main set: its subsets too (Hidden Fates + its Shiny Vault); each
        // set once (a code like "30C" can name a main set and its subset)
        ...new Set(
          sets.flatMap((value) => {
            const [language, ...rest] = value.split("/");
            return withSubsets(language, rest.join("/")).map((setId) => `${language}/${setId}`);
          }),
        ),
      ].map((value) => {
        const [language, ...rest] = value.split("/");
        return { language, params: [`set.id=eq:${encodeURIComponent(rest.join("/"))}`] };
      })
    : langs.map((language) => ({ language, params: [] }));

  const requests = [];

  places.forEach(({ language, params }) => {
    // The name: as typed, or for Japanese with a Latin name, by Pokédex number.
    // Or only a card number ("TG05"): by card number.
    let names = [""];
    if (!query && source.localIds?.length) {
      names = source.localIds.map((id) =>
        source.localIdContains ? `localId=${encodeURIComponent(id)}` : `localId=eq:${encodeURIComponent(id)}`,
      );
    } else if (query) {
      names =
        DEX_LANGUAGES.has(language) && !hasJapanese(query) && dexIds.length
          ? dexIds.map((id) => `dexId=eq:${id}`)
          : [`name=${encodeURIComponent(query)}`];
    } else if (source.goldStar) {
      names = GOLD_STAR_NAMES; // just "gold star": every gold star
    }

    const typeParams = types.length ? types.map((type) => `types=${encodeURIComponent(type)}`) : [""];

    names.forEach((name) => {
      typeParams.forEach((type) => {
        const all = [...params, name, type, extra].filter(Boolean).join("&");
        requests.push({ language, url: `${CONFIG.apiBase}/${language}/cards?${all}` });
      });
    });
  });

  return requests;
}

async function fetchList(url) {
  const results = await fetchJson(url);
  if (!Array.isArray(results)) throw new Error("Unexpected response");
  return results;
}

// Mixes the languages in blocks of 30 (JA, EN, JA, EN...) so both show up early
function interleave(lists, block = 30) {
  const mixed = [];
  for (let start = 0; lists.some((list) => start < list.length); start += block) {
    lists.forEach((list) => mixed.push(...list.slice(start, start + block)));
  }
  return mixed;
}

// Japanese cards found by Pokédex number: keep "ex", "V"... from the typed name
function matchesSuffixes(card, query) {
  const wanted = query.toLowerCase().split(/\s+/).filter((word) => NAME_SUFFIXES.includes(word));
  const name = (card.name || "").toLowerCase();
  return wanted.every((word) => name.includes(word));
}

// ---------- English names for Japanese cards ----------
// data/ja-names.json (made by scripts/update-ja-images.mjs) has the English
// name of most Japanese cards, from TCGplayer: "altaria ex" then finds
// チルタリスex even where TCGdex has no Pokédex number for it. It also has
// Japanese promo cards TCGdex doesn't have at all (e.g. Kanazawa's Pikachu,
// S-P 144): those become extra cards with their TCGplayer picture.
// Loaded only when a search is typed in Latin letters.

let jaNamesRequest = null;

function loadJaNames() {
  jaNamesRequest ||= fetch("./data/ja-names.json")
    .then((response) => (response.ok ? response.json() : {}))
    .catch(() => ({}))
    .then((data) => {
      jaNamesData = {
        names: data.names || {},
        extraSets: data.extra?.sets || {},
        extraCards: data.extra?.cards || [],
      };
      return jaNamesData;
    });
  return jaNamesRequest;
}

let jaNamesData = null; // once loaded

// ---------- Official English names under non-English cards ----------
// Japanese / Chinese / Indonesian: from data/ja-names.json (same set codes
// and numbers). German: the English card with the same id (same sets).

const englishSetCards = new Map(); // English set id -> { names: Map(localId -> name) }
const englishSetQueue = [];
let englishSetLoading = 0;

function englishNameOf(card) {
  if (!card || card.lang === "en" || card.extra) return "";
  if (card.lang === "de") return englishSetCards.get(setIdOf(card))?.names?.get(card.localId) || "";
  if (ASIAN_LANGUAGES.has(card.lang)) return jaNamesData?.names?.[setIdOf(card)]?.[card.localId] || "";
  return "";
}

// Loads what englishNameOf needs for this card (once), then updates the cards
function loadEnglishNamesFor(card) {
  if (!card || card.lang === "en" || card.extra) return;

  if (ASIAN_LANGUAGES.has(card.lang)) {
    if (!jaNamesData) loadJaNames().then(refreshEnglishNames);
    return;
  }

  if (card.lang === "de") {
    const setId = setIdOf(card);
    if (englishSetCards.has(setId)) return;
    englishSetCards.set(setId, { names: null });
    englishSetQueue.push(setId);
    pumpEnglishSets();
  }
}

// A few sets at a time (a German name search can touch many sets)
function pumpEnglishSets() {
  while (englishSetLoading < 4 && englishSetQueue.length) {
    const setId = englishSetQueue.shift();
    englishSetLoading += 1;
    fetchList(`${CONFIG.apiBase}/en/cards?set.id=eq:${encodeURIComponent(setId)}`)
      .then((list) => {
        englishSetCards.get(setId).names = new Map(list.map((card) => [card.localId, card.name]));
        refreshEnglishNames();
      })
      .catch(() => (englishSetCards.get(setId).names = new Map()))
      .finally(() => {
        englishSetLoading -= 1;
        pumpEnglishSets();
      });
  }
}

let englishRefreshTimer = null;
function refreshEnglishNames() {
  clearTimeout(englishRefreshTimer);
  englishRefreshTimer = setTimeout(() => {
    document.querySelectorAll(".card").forEach((card) => card.refreshEnglishName?.());
  }, 50);
}

// Words of a name: "Kanazawa's Pikachu" -> ["kanazawa", "s", "pikachu"]
const nameWords = (text) =>
  text.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").split(/[^a-z0-9]+/).filter(Boolean);

// Every typed word must be a word of the name (or the start of one, for
// words of 3+ letters): "altaria ex" matches "Altaria ex", not "Exeggutor"
function namesMatch(name, query) {
  const words = nameWords(name);
  return nameWords(query).every((typed) =>
    words.some((word) => (typed.length >= 3 ? word.startsWith(typed) : word === typed)),
  );
}

// ---------- Gold stars ----------
// TCGdex names them three ways: "Regice ☆", "Umbreon ★" and "Pikachu Star".
// Japanese ones are "レジアイススター" or even wrong ("領土スター"), so for
// those the English name from data/ja-names.json ("Regice Star") decides.
// A search with "gold star", "star" at the end, ☆ or ★ shows only gold stars:
// "pikachu star" = Pikachu's gold stars, "gold star" alone = all of them.

const isGoldStarName = (name) =>
  /[☆★]/.test(name || "") || /^(?!Team\b).*\S Star(?:$|\s*[(（δ])/.test(name || "");

const isGoldStar = (card) => isGoldStarName(card.name) || isGoldStarName(englishNameOf(card));

// The name part of a gold star search ("" for just "gold star"), or null
// when the search isn't one ("Team Star" and "Rayquaza VSTAR" aren't)
function parseGoldStar(query) {
  const text = (query || "").trim();
  let base = text.replace(/[☆★]/g, " ").replace(/\bgold\s*star\b/gi, " ");
  if (base === text) {
    const match = /^(.*?)\s*\bstar$/i.exec(text);
    if (!match || /^team$/i.test(match[1].trim())) return null;
    base = match[1];
  }
  return base.replace(/\s+/g, " ").trim();
}

// TCGdex name searches that find every gold star (plus some others, filtered out after)
const GOLD_STAR_NAMES = ["name=%E2%98%86", "name=%E2%98%85", "name=Star"];

// A Japanese set's TCGdex cards, once per set
const jaSetCards = new Map();
function loadJaSetCards(setId) {
  if (!jaSetCards.has(setId)) {
    jaSetCards.set(
      setId,
      fetchList(`${CONFIG.apiBase}/ja/cards?set.id=eq:${encodeURIComponent(setId)}`).catch(() => []),
    );
  }
  return jaSetCards.get(setId);
}

const JA_NAME_SETS_MAX = 25; // how many sets one name search may load
const JA_NAME_CARDS_MAX = 400;

// Japanese cards whose English name matches. sets: only these
// ("ja/<set id>"), or all when empty. goldStar: only gold stars (then the
// name may be empty: all of them).
async function jaCardsByEnglishName(query, sets = [], goldStar = false) {
  if (!query && !goldStar) return [];
  if (query && (hasJapanese(query) || nameWords(query).length === 0)) return [];
  const matches = (name) => (!query || namesMatch(name, query)) && (!goldStar || isGoldStarName(name));
  const { names, extraSets, extraCards } = await loadJaNames();
  const allowed = sets.length
    ? new Set(sets.filter((value) => value.startsWith("ja/")).map((value) => value.slice(3)))
    : null;

  // TCGdex cards: which numbers in which sets
  const wanted = new Map(); // set id -> Set(localId)
  let count = 0;
  for (const [setId, cards] of Object.entries(names)) {
    if (allowed && !allowed.has(setId)) continue;
    for (const [localId, name] of Object.entries(cards)) {
      if (!matches(name)) continue;
      if (!wanted.has(setId)) wanted.set(setId, new Set());
      wanted.get(setId).add(localId);
      count += 1;
    }
    if (count > JA_NAME_CARDS_MAX) break;
  }

  const found = [];
  const setIds = [...wanted.keys()].slice(0, JA_NAME_SETS_MAX);
  const lists = await Promise.all(setIds.map(loadJaSetCards));
  lists.forEach((list, index) => {
    const numbers = wanted.get(setIds[index]);
    list.forEach((card) => {
      if (numbers.has(card.localId)) found.push({ ...card, lang: "ja" });
    });
  });

  // Promo cards only TCGplayer has
  if (!allowed) {
    extraCards.forEach(([code, localId, name, productId]) => {
      if (!matches(name)) return;
      found.push({
        id: `${code}-${localId}`,
        localId,
        name,
        lang: "ja",
        setName: extraSets[code]?.name || code,
        tp: productId, // TCGplayer picture
        extra: true, // not in TCGdex (no details, types or versions there)
      });
    });
  }

  return found;
}

// "Set Paldean Fates (PAF) · Search "PAF" as a name"
function showSetHint(element, setNumber, query, asName) {
  const names = setNumber.sets
    .map((value) => {
      const [language, ...rest] = value.split("/");
      return setLabel(setMaps[language]?.get(rest.join("/"))) || rest.join("/");
    })
    .join(", ");

  const button = document.createElement("button");
  button.type = "button";
  button.className = "link-button";
  button.textContent = `Search "${query}" as a name`;
  button.addEventListener("click", asName);

  const code = setNumber.byName ? "" : ` (${setNumber.code.toUpperCase()})`;
  element.replaceChildren(`Set ${names}${code} · `, button);
  element.hidden = false;
}

// Runs the search for the typed name and the filters. Shows just the logo
// and the search bar only when there's no name and no filter at all.
async function runSearch() {
  const requestId = ++searchData.requestId;
  const source = currentSearchSource();

  // Something else is shown now: stop selecting
  if (sourceKey(source) !== searchData.sourceKey && selection.place === "search") {
    setSelecting(null);
  }

  searchData.sourceKey = sourceKey(source);
  searchData.source = { ...source, dexIds: [] };
  searchData.results = [];
  searchData.shownList = [];
  searchData.types = new Map();
  searchData.typesLoaded = false;
  searchData.variants = new Map();
  searchData.rarities = new Map();
  searchData.raritiesLoaded = new Set();
  if (searchData.forceName !== source.query) searchData.forceName = "";
  $("searchHint").hidden = true;
  cardGrid.replaceChildren();
  loadMoreButton.hidden = true;
  searchInfo.textContent = "";

  setIdle(!source.active);

  if (!source.active) {
    statusLine.textContent = "";
    return;
  }

  statusLine.textContent = source.sets.length && !source.query ? "Loading set..." : "Searching...";

  // "MEW 006": a set code and a number -> load that set, keep that number
  await loadAllSets();
  if (requestId !== searchData.requestId) return;

  // "pikachu star" / "gold star": only gold stars, searched by the name part
  const goldStarName = source.query ? parseGoldStar(source.query) : null;
  const typed = goldStarName ?? source.query;
  if (goldStarName !== null) {
    Object.assign(searchData.source, { query: goldStarName, goldStar: true });
    await loadJaNames(); // the English names tell Japanese gold stars apart
    if (requestId !== searchData.requestId) return;
  }

  let setNumber = typed ? parseSetNumber(typed, source.langs) : null;
  // "MEW" is also a Pokémon: after "Search as a name", it's a name search
  if (setNumber && !setNumber.number && searchData.forceName === source.query) setNumber = null;
  if (setNumber) {
    searchData.source = { ...searchData.source, query: "", sets: setNumber.sets, number: setNumber.number };
    if (!setNumber.number) showSetHint($("searchHint"), setNumber, source.query, () => {
      searchData.forceName = source.query;
      runSearch();
    });
  }

  // "TG05", "pikachu TG05", "006/165": a card number (with or without a name)
  const cardNumber = !setNumber && typed ? parseCardNumber(typed) : null;
  if (cardNumber?.name) {
    searchData.source = { ...searchData.source, query: cardNumber.name };
  } else if (cardNumber?.candidates.length) {
    searchData.source = {
      ...searchData.source,
      query: "",
      localIds: cardNumber.candidates,
      localIdContains: Boolean(cardNumber.contains),
    };
  }
  const query = searchData.source.query; // the name part

  // An English name also finds the Japanese cards of that Pokémon
  if (!setNumber && query && !hasJapanese(query) && source.langs.some((language) => DEX_LANGUAGES.has(language))) {
    searchData.source.dexIds = await dexIdsFor(query);
    if (requestId !== searchData.requestId) return;
  }

  const requests = searchRequests();
  const [settled] = await Promise.all([
    Promise.allSettled(requests.map(({ url }) => fetchList(url))),
    loadAllSets(), // set names, for the cards and sorting
  ]);

  if (requestId !== searchData.requestId) return;

  searchData.failed = 0;

  // One list per language, without duplicates (types / numbers can overlap)
  const seen = new Set();
  const byLanguage = new Map();

  settled.forEach((result, index) => {
    if (result.status === "rejected") {
      searchData.failed += 1;
      console.error(result.reason);
      return;
    }

    const { language } = requests[index];
    const byDex = DEX_LANGUAGES.has(language) && searchData.source.dexIds.length && !hasJapanese(query);

    result.value.forEach((card) => {
      const full = { ...card, lang: language };
      const key = cardKey(full);
      if (seen.has(key) || isPocketCard(full)) return;
      if (byDex && query && !matchesSuffixes(full, query)) return;
      if (searchData.source.goldStar && !isGoldStar(full)) return;
      if (setNumber?.number && !sameNumber(full.localId, setNumber.number)) return;
      if (cardNumber && !matchesCardNumber(full, cardNumber)) return;
      seen.add(key);
      full.setName = setNameOf(full);
      if (!byLanguage.has(language)) byLanguage.set(language, []);
      byLanguage.get(language).push(full);
    });
  });

  // English name -> Japanese cards (TCGplayer names, and promos TCGdex lacks)
  const { goldStar } = searchData.source;
  if (!setNumber && (query || goldStar) && source.langs.includes("ja")) {
    const extra = await jaCardsByEnglishName(query, source.sets, goldStar);
    if (requestId !== searchData.requestId) return;
    extra.forEach((card) => {
      const key = cardKey(card);
      if (seen.has(key)) return;
      if (cardNumber && !matchesCardNumber(card, cardNumber)) return;
      seen.add(key);
      card.setName = card.setName || setNameOf(card);
      if (!byLanguage.has("ja")) byLanguage.set("ja", []);
      byLanguage.get("ja").push(card);
    });
  }

  const lists = [...byLanguage.values()];
  searchData.results = searchData.source.sets.length ? lists.flat() : interleave(lists);
  await showSearchResults();

  loadSearchVariants(); // holo / non-holo, shown on the cards when ready
}

// Builds "<language>/<id>" -> [values] from one extra search per value
async function loadPerValue(values, param) {
  const { requestId } = searchData;
  const jobs = values.flatMap((value) =>
    searchRequests(param(value)).map((request) => ({ ...request, value })),
  );

  const settled = await Promise.allSettled(jobs.map(({ url }) => fetchList(url)));
  if (requestId !== searchData.requestId) return null;

  const found = new Map();
  settled.forEach((result, index) => {
    if (result.status !== "fulfilled") return;
    const { language, value } = jobs[index];
    result.value.forEach((card) => {
      const key = `${language}/${card.id}`;
      if (!found.has(key)) found.set(key, []);
      if (!found.get(key).includes(value)) found.get(key).push(value);
    });
  });

  return found;
}

// Types of every result: one search per type (only when sorting / filtering by type)
async function loadSearchTypes() {
  const types = await loadPerValue(TYPE_ORDER, (type) => `types=${encodeURIComponent(type)}`);
  if (!types) return false;

  // Cards found by no type search are trainers / energy
  searchData.results.forEach((card) => {
    if (!types.has(cardKey(card))) types.set(cardKey(card), []);
  });

  searchData.types = types;
  searchData.typesLoaded = true;
  return true;
}

// Rarity of the results, for the chosen rarities only (one search each)
async function loadSearchRarities(rarities) {
  const found = await loadPerValue(rarities, (rarity) => `rarity=eq:${encodeURIComponent(rarity)}`);
  if (!found) return false;
  found.forEach(([rarity], key) => searchData.rarities.set(key, rarity));
  rarities.forEach((rarity) => searchData.raritiesLoaded.add(rarity));
  return true;
}

// Which versions (non-holo, holo, reverse holo) each result exists in.
// Skipped for huge lists (all cards), where it would mean megabytes.
const VARIANTS_MAX = 3000;

async function loadSearchVariants() {
  if (!searchData.results.length || searchData.results.length > VARIANTS_MAX) return;

  const variants = await loadPerValue(
    Object.keys(VARIANT_NAMES),
    (variant) => `variants.${variant}=true`,
  );
  if (!variants) return;

  // Same order everywhere: non-holo, holo, reverse holo
  variants.forEach((list) => list.sort((a, b) =>
    Object.keys(VARIANT_NAMES).indexOf(a) - Object.keys(VARIANT_NAMES).indexOf(b),
  ));

  searchData.variants = variants;
  cardGrid.querySelectorAll(".card").forEach((card) => card.refreshNumberLine?.());
}

// Applies the filters and shows the first cards (after a search or a change)
async function showSearchResults() {
  if (!searchData.source.active) {
    statusLine.textContent = "";
    return;
  }

  const filters = filtersFor("search");
  const { requestId } = searchData;

  if (needsTypes(filters) && !searchData.typesLoaded && searchData.results.length) {
    statusLine.textContent = "Loading types...";
    cardGrid.replaceChildren();
    loadMoreButton.hidden = true;
    if (!(await loadSearchTypes())) return;
  }

  const missingRarities = filters.rarities.filter((rarity) => !searchData.raritiesLoaded.has(rarity));
  if (missingRarities.length && searchData.results.length) {
    statusLine.textContent = "Loading rarities...";
    cardGrid.replaceChildren();
    loadMoreButton.hidden = true;
    if (!(await loadSearchRarities(missingRarities))) return;
  }

  if (requestId !== searchData.requestId) return;

  searchData.shownList = applyFilters(searchData.results, filters);
  searchData.shown = 0;
  cardGrid.replaceChildren();
  showMoreSearchResults();

  const total = searchData.results.length;
  const shown = searchData.shownList.length;

  searchInfo.textContent = !total
    ? ""
    : shown < total
      ? `${shown.toLocaleString()} of ${countLabel(total)}`
      : countLabel(total);

  if (!total) {
    statusLine.textContent = searchData.failed
      ? "Could not reach TCGdex. Check your connection."
      : "No cards found.";
  } else if (!shown) {
    statusLine.textContent = "No cards match your filters.";
  } else if (searchData.failed) {
    statusLine.textContent = "Some results could not be loaded.";
  } else {
    statusLine.textContent = "";
  }
}

function showMoreSearchResults() {
  const next = searchData.shownList.slice(searchData.shown, searchData.shown + SEARCH_CHUNK);
  next.forEach((card) => cardGrid.appendChild(createCard(card)));
  searchData.shown += next.length;

  const left = searchData.shownList.length - searchData.shown;
  loadMoreButton.hidden = left <= 0;
  loadMoreButton.textContent = `Load more (${left.toLocaleString()} left)`;

  if (selection.place === "search") refreshSelection();
}

// ---------- Collection: binder list ----------

const binderGrid = $("binderGrid");
const collectionMessage = $("collectionMessage");

const countLabel = (count) =>
  `${count.toLocaleString()} ${count === 1 ? "card" : "cards"}`;

// e.g. "3 / 10 collected", or "No cards yet"
function collectedLabel(binder) {
  const { owned, total } = tally(binder);
  return total
    ? `${isBinderComplete(binder) ? "★ " : ""}${owned.toLocaleString()} / ${total.toLocaleString()} collected`
    : "No cards yet";
}

// ---------- Sorting the Collection page ----------

const COLLECTION_SORT_KEY = "collectionSortV1";
const progress = (binder) => {
  const { owned, total } = tally(binder);
  return total ? owned / total : -1;
};

const COLLECTION_SORTS = {
  newest: { label: "Newest first", compare: (a, b) => (b.createdAt || "").localeCompare(a.createdAt || "") },
  oldest: { label: "Oldest first", compare: (a, b) => (a.createdAt || "").localeCompare(b.createdAt || "") },
  nameAsc: { label: "Name A → Z", compare: (a, b) => collator.compare(a.name, b.name) },
  nameDesc: { label: "Name Z → A", compare: (a, b) => collator.compare(b.name, a.name) },
  most: { label: "Most cards", compare: (a, b) => cardList(b).length - cardList(a).length },
  progress: { label: "Most collected (%)", compare: (a, b) => progress(b) - progress(a) },
};


// Group by type (toggle next to Sort), each type with a divider; the chosen
// sort then orders each group. Types in order of their name: ascending =
// Binders, Collections, Tomobako; descending = the other way round.
// Tap: ascending -> descending -> off
const COLLECTION_GROUP_KEY = "collectionGroupV1";
let collectionGroup = (() => {
  const saved = storageGet(COLLECTION_GROUP_KEY);
  if (saved === "on") return "asc"; // on/off from before
  if (saved === "off") return false; // switched off
  return saved === "desc" ? "desc" : "asc"; // on by default
})();

const kindNameCompare = (a, b) =>
  collator.compare(KIND_TITLES[a.kind || "collection"], KIND_TITLES[b.kind || "collection"]);

// Sorting by type ("Type", "Collections first", "Binders first") from
// before became the toggle
let collectionSort = (() => {
  const saved = storageGet(COLLECTION_SORT_KEY);
  if (["type", "collections", "binders"].includes(saved)) {
    collectionGroup = "asc";
    storageSet(COLLECTION_GROUP_KEY, "asc");
    storageSet(COLLECTION_SORT_KEY, "oldest");
    return "oldest";
  }
  return COLLECTION_SORTS[saved] ? saved : "oldest";
})();

$("collectionGroup").addEventListener("click", () => {
  collectionGroup = nextGrouping(collectionGroup);
  storageSet(COLLECTION_GROUP_KEY, collectionGroup || "off");
  renderCollection();
});

$("collectionSort").addEventListener("click", () => {
  openCardMenu($("collectionSort"), [
    { heading: "Sort by" },
    ...Object.entries(COLLECTION_SORTS).map(([value, sort]) => ({
      label: `${sort.label}${value === collectionSort ? " ✓" : ""}`,
      action: () => {
        collectionSort = value;
        storageSet(COLLECTION_SORT_KEY, value);
        renderCollection();
      },
    })),
  ]);
});

// Collection: the shown list (archived ones or the others), selecting
let showArchived = false;
let binderSelection = null; // Set of binder ids while selecting, else null

function renderCollection() {
  binderGrid.replaceChildren();
  $("collectionSort").classList.toggle("active", collectionSort !== "oldest");

  const archivedCount = topLevelBinders().filter(isArchived).length;
  if (!archivedCount) showArchived = false;
  const archivedButton = $("collectionArchived");
  archivedButton.hidden = !archivedCount;
  archivedButton.setAttribute("aria-pressed", String(showArchived));
  archivedButton.textContent = showArchived ? `‹ Back to collections` : `Archived · ${archivedCount.toLocaleString()}`;

  // Grouped by type first (when on), then the sort; ties keep the order they were made in
  const sorted = topLevelBinders().filter((binder) => isArchived(binder) === showArchived).sort(
    (a, b) =>
      (collectionGroup ? kindNameCompare(a, b) * (collectionGroup === "desc" ? -1 : 1) : 0) ||
      COLLECTION_SORTS[collectionSort].compare(a, b) ||
      binders.indexOf(a) - binders.indexOf(b),
  );
  showGrouping($("collectionGroup"), "By type", collectionGroup);
  $("collectionInfo").textContent = sorted.length
    ? `${sorted.length.toLocaleString()} ${showArchived ? "archived" : sorted.length === 1 ? "collection" : "collections"}`
    : "";

  // Selecting: the bar instead of the Select button
  if (binderSelection) binderSelection.forEach((id) => sorted.some((binder) => binder.id === id) || binderSelection.delete(id));
  const selecting = Boolean(binderSelection);
  $("collectionSelect").hidden = selecting || !sorted.length;
  $("collectionSelectBar").hidden = !selecting;
  $("binderGrid").classList.toggle("selecting", selecting);
  if (selecting) {
    const count = binderSelection.size;
    $("collectionSelectAll").textContent = sorted.length && count === sorted.length ? "Select none" : "Select all";
    $("collectionArchiveSelected").textContent = `${showArchived ? "Unarchive" : "Archive"}${count ? ` ${count}` : ""}`;
    $("collectionDeleteSelected").textContent = `Delete${count ? ` ${count}` : ""}`;
    $("collectionArchiveSelected").disabled = !count;
    $("collectionDeleteSelected").disabled = !count;
  }

  // Grouped by type: a divider before each type, like the set dividers
  const byType = Boolean(collectionGroup);
  let lastKind = null;

  sorted.forEach((binder) => {
    const type = binder.kind || "collection";
    if (byType && type !== lastKind) {
      binderGrid.appendChild(createKindDivider(type, sorted.filter((item) => (item.kind || "collection") === type)));
      lastKind = type;
    }

    const tile = document.createElement("button");
    tile.type = "button";
    tile.className = "binder-tile";

    const name = document.createElement("div");
    name.className = "binder-name";
    name.textContent = binder.name;

    const count = document.createElement("div");
    count.className = "muted binder-count";
    count.textContent = collectedLabel(binder);
    count.classList.toggle("complete", isBinderComplete(binder)); // gold when all collected

    // What kind: "Collection" or "Binder · 3 × 3 · 2 pages"
    const kind = document.createElement("div");
    kind.className = "binder-kind";
    kind.textContent = isSlotBinder(binder)
      ? `Binder · ${LAYOUTS.find(([value]) => value === binder.layout)?.[1] || binder.layout} · ` +
        `${binder.pages.length} ${binder.pages.length === 1 ? "page" : "pages"}`
      : isTomodachi(binder)
        ? `Tomobako · ${peopleLabel(peopleOf(binder).length)}`
        : "Collection";

    tile.classList.toggle("complete", isBinderComplete(binder)); // gold outline when all collected
    tile.append(createCover(binder), name, kind, count);
    if (selecting) {
      const selected = binderSelection.has(binder.id);
      tile.classList.toggle("selected", selected);
      tile.setAttribute("aria-pressed", String(selected));
    }
    tile.addEventListener("click", () => {
      if (!binderSelection) {
        openBinder(binder);
        return;
      }
      if (binderSelection.has(binder.id)) binderSelection.delete(binder.id);
      else binderSelection.add(binder.id);
      renderCollection();
    });
    binderGrid.appendChild(tile);
  });

  collectionMessage.textContent = sorted.length
    ? ""
    : showArchived
      ? "Nothing archived."
      : archivedCount
        ? "Everything is archived. Tap Archived to see it."
        : "Nothing here yet. Make a collection (a list), a binder (pages with pockets) or a Tomobako (cards for your friends).";
}

// The collections shown right now (for Select all)
const shownCollections = () => topLevelBinders().filter((binder) => isArchived(binder) === showArchived);

function setBinderSelecting(on) {
  binderSelection = on ? new Set() : null;
  renderCollection();
}

$("collectionSelect").addEventListener("click", () => setBinderSelecting(true));
$("collectionSelectDone").addEventListener("click", () => setBinderSelecting(false));
$("collectionSelectAll").addEventListener("click", () => {
  if (!binderSelection) return;
  const shown = shownCollections();
  const all = shown.length && shown.every((binder) => binderSelection.has(binder.id));
  binderSelection = new Set(all ? [] : shown.map((binder) => binder.id));
  renderCollection();
});
$("collectionArchived").addEventListener("click", () => {
  showArchived = !showArchived;
  binderSelection = null;
  renderCollection();
});

$("collectionArchiveSelected").addEventListener("click", () => {
  if (!binderSelection?.size) return;
  const count = binderSelection.size;
  binderSelection.forEach((id) => (showArchived ? archivedIds.delete(id) : archivedIds.add(id)));
  saveArchived();
  const label = `${count} ${count === 1 ? "collection" : "collections"}`;
  showToast(showArchived ? `${label} back in Collection.` : `${label} archived. Collection → Archived shows them.`);
  binderSelection = null;
  renderCollection();
});

$("collectionDeleteSelected").addEventListener("click", async () => {
  if (!binderSelection?.size) return;
  const chosen = binders.filter((binder) => binderSelection.has(binder.id));
  const count = chosen.length;
  const cards = chosen.reduce((sum, binder) => sum + cardList(binder).length, 0);
  const what = count === 1 ? `"${chosen[0].name}"` : `these ${count} collections`;
  if (!confirm(`Delete ${what} and the ${cards.toLocaleString()} ${cards === 1 ? "card" : "cards"} in ${count === 1 ? "it" : "them"}? This can't be undone. (Archive hides them instead.)`)) return;
  const ok = await attempt(() => deleteBinders(chosen), "Could not delete. Try again.");
  if (!ok) return;
  showToast(`Deleted ${count === 1 ? chosen[0].name : `${count} collections`}.`);
  binderSelection = null;
  renderCollection();
});

const peopleLabel = (count) => `${count.toLocaleString()} ${count === 1 ? "person" : "people"}`;

// ● Collections ──────────── 3 · 12/20  (gold with ★ when all collected)
const KIND_TITLES = { collection: "Collections", binder: "Binders", tomodachi: "Tomobako" };

function createKindDivider(kind, items) {
  const cards = items.flatMap(cardList);
  const owned = cards.filter((card) => card.owned).length;
  const complete = cards.length > 0 && owned === cards.length;

  const divider = document.createElement("div");
  divider.className = `kind-divider kind-${kind}` + (complete ? " complete" : "");

  const name = document.createElement("span");
  name.className = "kind-divider-name";
  name.textContent = KIND_TITLES[kind] || kind;

  const line = document.createElement("span");
  line.className = "kind-divider-line";

  const meta = document.createElement("span");
  meta.className = "kind-divider-meta";
  meta.textContent = [
    items.length.toLocaleString(),
    cards.length ? `${complete ? "★ " : ""}${owned.toLocaleString()}/${cards.length.toLocaleString()}` : "",
  ]
    .filter(Boolean)
    .join(" · ");

  divider.append(name, line, meta);
  return divider;
}

// ---------- Tomobako: people and their cards ----------
// Each person is a compact card: picture, name and a small progress bar on
// the left, the cards meant for them on the right, so many people fit on one
// screen. Tap the left side to open their cards as a normal collection page.

const PERSON_PREVIEW_MAX = 8; // cards shown per person (about 2 rows)

// Sorting the people (saved on this device, the same for every Tomobako)
const PEOPLE_SORT_KEY = "peopleSortV1";
const personProgress = (person) => {
  const cards = Object.values(person.cards);
  return cards.length ? cards.filter((card) => card.owned).length / cards.length : -1;
};
const PEOPLE_SORTS = {
  added: { label: "Order added", compare: () => 0 },
  nameAsc: { label: "Name A → Z", compare: (a, b) => collator.compare(a.name, b.name) },
  nameDesc: { label: "Name Z → A", compare: (a, b) => collator.compare(b.name, a.name) },
  most: { label: "Most collected (%)", compare: (a, b) => personProgress(b) - personProgress(a) },
  least: {
    label: "Least collected (%)",
    // People without cards last here too
    compare: (a, b) => (personProgress(a) < 0) - (personProgress(b) < 0) || personProgress(a) - personProgress(b),
  },
};
let peopleSort = PEOPLE_SORTS[storageGet(PEOPLE_SORT_KEY)] ? storageGet(PEOPLE_SORT_KEY) : "added";

$("peopleSort").addEventListener("click", () => {
  openCardMenu($("peopleSort"), [
    { heading: "Sort people by" },
    ...Object.entries(PEOPLE_SORTS).map(([value, sort]) => ({
      label: `${sort.label}${value === peopleSort ? " ✓" : ""}`,
      action: () => {
        peopleSort = value;
        storageSet(PEOPLE_SORT_KEY, value);
        renderTomodachi();
      },
    })),
  ]);
});

let openTomodachiId = null;

const currentTomodachi = () =>
  binders.find((binder) => binder.id === openTomodachiId && isTomodachi(binder));

function renderTomodachi() {
  const group = currentTomodachi();
  if (!group) {
    showView("collection");
    return;
  }

  $("tomodachiTitle").textContent = group.name;
  $("tomodachiHeadCover").replaceChildren(createCover(group, "small"));
  $("tomodachiCount").textContent = collectedLabel(group);
  $("tomodachiCount").classList.toggle("complete", isBinderComplete(group));

  // Ties keep the order they were added in
  const added = peopleOf(group);
  const people = [...added].sort(
    (a, b) => PEOPLE_SORTS[peopleSort].compare(a, b) || added.indexOf(a) - added.indexOf(b),
  );
  $("tomodachiInfo").textContent = people.length ? peopleLabel(people.length) : "";
  $("peopleSort").classList.toggle("active", peopleSort !== "added");
  $("peopleSort").hidden = people.length < 2;

  // Right after opening the app the picture lists (Japanese cards, English
  // cards TCGdex has no picture for) may not be loaded yet: draw again when they are
  const picturesMissing = !jaImages || !enImages;
  if (picturesMissing) {
    Promise.all([loadJaImages(), loadEnImages()]).then(() => {
      if (currentView === "tomodachi" && currentTomodachi() === group) renderTomodachi();
    });
  }

  const list = $("peopleList");
  list.replaceChildren(
    ...people.map((person) => {
      const cards = Object.values(person.cards);
      const owned = cards.filter((card) => card.owned).length;
      const complete = isBinderComplete(person);

      // The whole card is one button: tap anywhere = the person's own page
      const box = document.createElement("button");
      box.type = "button";
      box.className = "person-card";
      box.classList.toggle("complete", complete);
      box.setAttribute("aria-label", `${person.name}: ${count0(cards, owned)}`);
      box.addEventListener("click", () => openBinder(person));

      // Left: picture, name, progress
      const row = document.createElement("div");
      row.className = "person-row";

      const name = document.createElement("span");
      name.className = "person-name";
      name.textContent = person.name;

      const count = document.createElement("span");
      count.className = "person-count";
      count.textContent = cards.length
        ? `${complete ? "★ " : ""}${owned.toLocaleString()} / ${cards.length.toLocaleString()}`
        : "0 cards";

      // Progress bar, gold when everything is collected (like a complete set)
      const bar = document.createElement("span");
      bar.className = "person-bar";
      const fill = document.createElement("span");
      fill.style.width = `${cards.length ? (owned / cards.length) * 100 : 0}%`;
      bar.appendChild(fill);

      row.append(createPersonAvatar(person), name, bar, count);

      box.append(row, createPersonCards(person, cards));
      return box;
    }),
  );

  $("tomodachiMessage").textContent = people.length
    ? ""
    : "No one here yet. Add a person, then give them cards from Home (Add to collection).";
}

// "2 of 5 collected" for screen readers
const count0 = (cards, owned) =>
  cards.length ? `${owned} of ${cards.length} collected` : "no cards yet";

// The cards meant for a person, small (grey = not collected yet), only to
// show them: tapping anywhere on the person's card opens their page.
function createPersonCards(person, cards) {
  const grid = document.createElement("div");
  grid.className = "person-cards";

  if (!cards.length) {
    const empty = document.createElement("p");
    empty.className = "muted person-empty";
    empty.textContent = "No cards yet";
    grid.appendChild(empty);
    return grid;
  }

  const more = cards.length - PERSON_PREVIEW_MAX;
  const shown = more > 0 ? cards.slice(0, PERSON_PREVIEW_MAX - 1) : cards;

  shown.forEach((card) => {
    const tile = document.createElement("span");
    tile.className = "person-thumb";
    tile.classList.toggle("missing", !card.owned);

    const source = imageUrl(card, "low");
    if (/^https?:\/\//i.test(source)) {
      const image = document.createElement("img");
      image.src = source;
      image.alt = "";
      image.loading = "lazy";
      image.onerror = () => {
        image.remove();
        tile.textContent = card.name || "";
      };
      tile.appendChild(image);
    } else {
      tile.textContent = card.name || "";
    }

    grid.appendChild(tile);
  });

  if (more > 0) {
    const rest = document.createElement("span");
    rest.className = "person-thumb person-more";
    rest.textContent = `+${(more + 1).toLocaleString()}`;
    grid.appendChild(rest);
  }

  return grid;
}

// ---------- One binder ----------

let openBinderId = null;

const currentBinder = () =>
  binders.find((binder) => binder.id === openBinderId);

// A binder shows its pages, or (switch above the toolbar) all its cards as a
// collection: sorting, filters and "By set" make the missing cards easy to
// spot. Remembered per binder on this device.
const BINDER_MODES_KEY = "binderModesV1";
const binderModes = (() => {
  try {
    return JSON.parse(storageGet(BINDER_MODES_KEY) || "{}") || {};
  } catch {
    return {};
  }
})();

// The open binder shown as a collection (a collection always is one)
const showsList = (binder) => isSlotBinder(binder) && binderModes[binder.id] === "list";
const showsPages = (binder) => isSlotBinder(binder) && !showsList(binder);

function setBinderMode(mode) {
  const binder = currentBinder();
  if (!binder || (binderModes[binder.id] || "pages") === mode) return;
  if (mode === "list") binderModes[binder.id] = "list";
  else delete binderModes[binder.id];
  storageSet(BINDER_MODES_KEY, JSON.stringify(binderModes));
  if (selection.place === binder.id) setSelecting(null);
  scrollPositions.binder = 0;
  window.scrollTo(0, 0);
  renderBinder();
}

$("binderModes").addEventListener("click", (event) => {
  const button = event.target.closest("button[data-mode]");
  if (button) setBinderMode(button.dataset.mode);
});

const binderCards = $("binderCards");
const binderTitle = $("binderTitle");
const binderCount = $("binderCount");
const binderMessage = $("binderMessage");
const binderHeadCover = $("binderHeadCover");

function openBinder(binder) {
  if (isTomodachi(binder)) {
    openTomodachiId = binder.id;
    scrollPositions.tomodachi = 0;
    showView("tomodachi");
    return;
  }
  if (isPerson(binder)) openTomodachiId = binder.group;
  openBinderId = binder.id;
  scrollPositions.binder = 0;
  showView("binder");
}

function updateBinderInfo() {
  const binder = currentBinder();
  if (!binder) return;

  const count = Object.keys(binder.cards).length;
  const shown = binderCards.querySelectorAll(".card").length;

  binderCount.textContent = collectedLabel(binder);
  binderCount.classList.toggle("complete", isBinderComplete(binder));

  if (showsPages(binder)) {
    const pages = binder.pages.length;
    binderMessage.textContent =
      `${LAYOUTS.find(([value]) => value === binder.layout)?.[1] || binder.layout} · ` +
      `${pages} ${pages === 1 ? "page" : "pages"} · ${countLabel(count)}`;
    return;
  }

  // Same style as on Home: "3 cards", "2 of 3 cards"
  binderMessage.textContent = !count
    ? isSlotBinder(binder) ? "Empty. Add cards in Binder view." : "Empty. Add cards from Home."
    : shown < count
      ? `${shown} of ${countLabel(count)}`
      : `${countLabel(count)} · hold to collect`;
}

function renderBinder() {
  const binder = currentBinder();

  if (!binder) {
    showView(currentTomodachi() ? "tomodachi" : "collection");
    return;
  }

  binderTitle.textContent = binder.name;
  $("binderBack").setAttribute("aria-label", isPerson(binder) ? "Back to the people" : "Back to collection");
  binderHeadCover.replaceChildren(createCover(binder, "small"));
  views.binder.classList.toggle("slot-binder", showsPages(binder));
  views.binder.classList.toggle("binder-as-list", showsList(binder));
  $("binderModes").hidden = !isSlotBinder(binder);
  $("binderModes").querySelectorAll("button").forEach((button) =>
    button.setAttribute("aria-pressed", String(button.dataset.mode === (showsList(binder) ? "list" : "pages"))),
  );
  updateFilterBadges();
  renderBinderBody();

  // Set list (names, "20/189") on first visit: show the numbers once loaded.
  // Then look up types and versions of cards that don't have them yet.
  const setsMissing = CONFIG.languages.some((language) => !setMaps[language]);

  Promise.all(CONFIG.languages.map(loadSets)).then(() => {
    if (setsMissing && currentView === "binder" && openBinderId === binder.id) {
      renderBinderBody();
    }
    enrichBinder(binder);
  });
}

// The open binder's cards: a collection's list, or a binder's pages
function renderBinderBody() {
  const binder = currentBinder();
  if (!binder) return;
  if (showsPages(binder)) renderSlotBinder(binder);
  else renderBinderCards();
}

// ---------- Binder pages ----------
// Pages of numbered pockets (2×2, 3×3 or 3×4). Cards stay where they are put:
// no sorting or filters. Tap an empty pocket to search a card for it. Hold a
// card and drag it to another pocket (hold without moving = collected or
// not). Drag a page by its handle to move it; numbers follow the new order.

const PAGE_HANDLE_SVG =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="9" cy="6" r="1.4"/><circle cx="15" cy="6" r="1.4"/><circle cx="9" cy="12" r="1.4"/><circle cx="15" cy="12" r="1.4"/><circle cx="9" cy="18" r="1.4"/><circle cx="15" cy="18" r="1.4"/></svg>';

// "#025 Pikachu" (a Pokédex pocket)
const wantLabel = (want, name) => `#${String(want).padStart(3, "0")}${name ? ` ${name}` : ""}`;

function renderSlotBinder(binder) {
  // Switched to the collection view meanwhile (e.g. names loaded later)
  if (showsList(binder)) {
    if (currentBinder() === binder) renderBinderCards();
    return;
  }
  normalizePages(binder);
  // Pokédex pockets show names: once they're loaded, draw again
  if (!pokemonNames && binder.pages.some((page) => page.wants?.some(Boolean))) {
    loadPokemonNames()
      .then(() => {
        if (currentBinder() === binder) renderSlotBinder(binder);
      })
      .catch(() => {});
  }
  const [columns] = binder.layout.split("x").map(Number);
  const size = pocketsPerPage(binder);

  $("binderSets").hidden = true;
  binderCards.classList.add("pages-mode");

  const elements = binder.pages.map((page, pageIndex) => {
    const section = document.createElement("section");
    section.className = "binder-page";
    section.dataset.page = String(pageIndex);
    section.style.setProperty("--pocket-columns", columns);

    // Head: [⠿] Page 2 · 10–18 ............ [⋯]
    const head = document.createElement("div");
    head.className = "binder-page-head";

    const handle = document.createElement("button");
    handle.type = "button";
    handle.className = "page-handle";
    handle.setAttribute("aria-label", `Move page ${pageIndex + 1}`);
    handle.innerHTML = PAGE_HANDLE_SVG;
    handle.addEventListener("pointerdown", (event) => startPageDrag(event, binder, pageIndex, section));

    // "Page 2" unless you named it; tap the name to change it
    const title = document.createElement("button");
    title.type = "button";
    title.className = "binder-page-title";
    title.textContent = pageLabel(page, pageIndex);
    title.title = "Rename page";
    title.addEventListener("click", () => renamePage(binder, pageIndex));

    const range = document.createElement("span");
    range.className = "binder-page-number";
    range.textContent = `${pageIndex * size + 1}–${(pageIndex + 1) * size}`;

    const more = document.createElement("button");
    more.type = "button";
    more.className = "page-more";
    more.textContent = "⋯";
    more.setAttribute("aria-label", `Page ${pageIndex + 1} options`);
    more.addEventListener("click", () => openPageMenu(more, binder, pageIndex));

    head.append(handle, title, range, more);

    const pockets = document.createElement("div");
    pockets.className = "pockets";

    page.slots.forEach((entry, slotIndex) => {
      const pocket = document.createElement("div");
      pocket.className = "pocket";
      pocket.dataset.page = String(pageIndex);
      pocket.dataset.slot = String(slotIndex);

      // Faint number behind the pocket
      const number = document.createElement("span");
      number.className = "pocket-number";
      number.textContent = String(pageIndex * size + slotIndex + 1);
      pocket.appendChild(number);

      const record = entry && binder.cards[entry];
      const want = page.wants?.[slotIndex];
      if (record) {
        pocket.appendChild(createPocketCard(binder, entry, record, pageIndex, slotIndex));
      } else {
        pocket.classList.add("empty");
        pocket.setAttribute("role", "button");
        pocket.tabIndex = 0;
        // Pokédex binders: the Pokémon this pocket is for, faint, with its number and name
        const name = want ? pokemonNameOf(want) : "";
        if (want) {
          pocket.classList.add("wanted");
          const picture = Object.assign(document.createElement("img"), {
            className: "pocket-want-image",
            src: pokemonSprite(want),
            alt: "",
            loading: "lazy",
            draggable: false,
          });
          const label = document.createElement("span");
          label.className = "pocket-want-label";
          label.textContent = wantLabel(want, name);
          pocket.append(picture, label);
        }
        pocket.setAttribute("aria-label", want ? `Pocket for ${name || `#${want}`}: add a card` : `Pocket ${number.textContent}: add a card`);
        pocket.addEventListener("click", () => {
          if (!drag.justDropped) openSlotSearch(binder, pageIndex, slotIndex, want ? { query: name, title: wantLabel(want, name) } : {});
        });
      }

      pockets.appendChild(pocket);
    });

    section.append(head, pockets);
    return section;
  });

  const addButton = document.createElement("button");
  addButton.type = "button";
  addButton.className = "add-page";
  addButton.textContent = "+ Add page";
  addButton.addEventListener("click", async () => {
    const ok = await attempt(() => addPage(binder), "Could not add the page.");
    if (ok) renderSlotBinder(binder);
  });

  binderCards.replaceChildren(...elements, addButton);
  updateBinderInfo();
}

function createPocketCard(binder, entry, record, pageIndex, slotIndex) {
  const card = document.createElement("div");
  card.className = "card pocket-card" + (record.owned ? "" : " missing");
  if (record.lang) card.lang = record.lang;

  const source = imageUrl(record, "low");
  if (/^https?:\/\//i.test(source)) {
    const image = document.createElement("img");
    image.className = "card-image";
    image.src = source;
    image.alt = record.name || "Pokémon card";
    image.loading = "lazy";
    image.draggable = false;
    image.onerror = () => {
      const placeholder = document.createElement("div");
      placeholder.className = "image-placeholder";
      placeholder.textContent = record.name || "Card";
      image.replaceWith(placeholder);
    };
    card.appendChild(image);
  } else {
    const placeholder = document.createElement("div");
    placeholder.className = "image-placeholder";
    placeholder.textContent = record.name || "Card";
    card.appendChild(placeholder);
  }

  card.addEventListener("pointerdown", (event) =>
    startCardPress(event, { binder, entry, record, pageIndex, slotIndex, card }),
  );
  card.addEventListener("contextmenu", (event) => event.preventDefault());
  return card;
}

// Tap on a card in a pocket: what to do with it
function openPocketMenu(anchor, { binder, entry, record, pageIndex, slotIndex }) {
  openCardMenu(anchor, [
    { label: "Details", action: () => openCardDetails(record) },
    { label: "Replace…", action: () => openSlotSearch(binder, pageIndex, slotIndex) },
    {
      label: record.owned ? "Mark as not collected" : "Mark as collected",
      action: () => togglePocketCollected(binder, entry),
    },
    {
      label: "Remove from pocket",
      danger: true,
      action: async () => {
        const ok = await attempt(() => clearSlot(binder, pageIndex, slotIndex), "Could not remove the card.");
        if (ok) renderSlotBinder(binder);
      },
    },
  ]);
}

async function togglePocketCollected(binder, entry) {
  const owned = !binder.cards[entry]?.owned;
  navigator.vibrate?.(15);
  const ok = await attempt(() => setCardOwned(binder, entry, owned), "Could not save. Try again.");
  if (!ok) return;
  renderSlotBinder(binder);
  showToast(owned ? "Collected ✓" : "Marked as not collected");
}

const pageLabel = (page, pageIndex) => page.name || `Page ${pageIndex + 1}`;

// Empty name = back to "Page N" (which follows the page's position)
async function renamePage(binder, pageIndex) {
  const page = binder.pages[pageIndex];
  const answer = prompt(
    `Name for page ${pageIndex + 1} (leave empty for "Page ${pageIndex + 1}")`,
    page.name || "",
  );
  if (answer === null) return;

  const pages = copyPages(binder);
  const name = answer.trim().slice(0, 40);
  if (name) pages[pageIndex].name = name;
  else delete pages[pageIndex].name;

  const ok = await attempt(() => saveBinderPages(binder, pages), "Could not rename the page.");
  if (ok) renderSlotBinder(binder);
}

function openPageMenu(anchor, binder, pageIndex) {
  const last = binder.pages.length - 1;
  const run = (action, message) => async () => {
    const ok = await attempt(action, message);
    if (ok) renderSlotBinder(binder);
  };

  openCardMenu(anchor, [
    { label: "Rename page…", action: () => renamePage(binder, pageIndex) },
    { label: "Add page before", action: run(() => addPage(binder, pageIndex), "Could not add the page.") },
    { label: "Add page after", action: run(() => addPage(binder, pageIndex + 1), "Could not add the page.") },
    ...(pageIndex > 0
      ? [{ label: "Move page up", action: run(() => movePage(binder, pageIndex, pageIndex - 1), "Could not move the page.") }]
      : []),
    ...(pageIndex < last
      ? [{ label: "Move page down", action: run(() => movePage(binder, pageIndex, pageIndex + 1), "Could not move the page.") }]
      : []),
    {
      label: "Delete page",
      danger: true,
      action: async () => {
        const cards = binder.pages[pageIndex].slots.filter(Boolean).length;
        const question = cards
          ? `Delete "${pageLabel(binder.pages[pageIndex], pageIndex)}" and the ${countLabel(cards)} in it?`
          : `Delete "${pageLabel(binder.pages[pageIndex], pageIndex)}"?`;
        if (!confirm(question)) return;
        await run(() => deletePage(binder, pageIndex), "Could not delete the page.")();
      },
    },
  ]);
}

// ---------- Drag and drop (cards and pages) ----------

const drag = {
  mode: null, // null | "press" | "armed" | "card" | "page"
  info: null, // what is being dragged
  start: null, // { x, y }
  timer: null,
  ghost: null,
  target: null, // pocket / page under the finger
  pointerId: null,
  scrollSpeed: 0,
  justDropped: false, // ignore the click that follows a drop
};

// While holding / dragging, the page must not scroll (touch screens)
document.addEventListener(
  "touchmove",
  (event) => {
    if (drag.mode === "armed" || drag.mode === "card" || drag.mode === "page") event.preventDefault();
  },
  { passive: false },
);

function startCardPress(event, info) {
  if (event.button > 0 || selection.place) return;
  drag.mode = "press";
  drag.info = info;
  drag.start = { x: event.clientX, y: event.clientY };
  drag.pointerId = event.pointerId;

  // Held long enough: lifted. Move = drag; let go = collected or not
  drag.timer = setTimeout(() => {
    if (drag.mode !== "press") return;
    drag.mode = "armed";
    info.card.classList.add("lifted");
    navigator.vibrate?.(15);
  }, HOLD_MS);

  addDragListeners();
}

function startPageDrag(event, binder, pageIndex, section) {
  if (event.button > 0) return;
  event.preventDefault();
  drag.mode = "page";
  drag.info = { binder, pageIndex, section };
  drag.start = { x: event.clientX, y: event.clientY };
  drag.pointerId = event.pointerId;
  section.classList.add("page-dragging");
  makeGhost(event, pageLabel(binder.pages[pageIndex], pageIndex));
  addDragListeners();
}

function makeGhost(event, label, image) {
  const ghost = document.createElement("div");
  ghost.className = "drag-ghost";
  if (image) {
    ghost.classList.add("card-ghost");
    ghost.appendChild(image);
  } else {
    ghost.textContent = label;
  }
  document.body.appendChild(ghost);
  drag.ghost = ghost;
  moveGhost(event);
}

function moveGhost(event) {
  if (!drag.ghost) return;
  drag.ghost.style.transform = `translate(${event.clientX}px, ${event.clientY}px)`;
}

function addDragListeners() {
  window.addEventListener("pointermove", onDragMove);
  window.addEventListener("pointerup", onDragEnd);
  window.addEventListener("pointercancel", onDragCancel);
}

function removeDragListeners() {
  window.removeEventListener("pointermove", onDragMove);
  window.removeEventListener("pointerup", onDragEnd);
  window.removeEventListener("pointercancel", onDragCancel);
}

function setDragTarget(element) {
  if (drag.target === element) return;
  drag.target?.classList.remove("drop-target");
  drag.target = element;
  element?.classList.add("drop-target");
}

function onDragMove(event) {
  if (event.pointerId !== drag.pointerId) return;
  const moved = Math.hypot(event.clientX - drag.start.x, event.clientY - drag.start.y);

  if (drag.mode === "press") {
    if (moved > 10) cleanupDrag(); // scrolling, not a press
    return;
  }

  if (drag.mode === "armed" && moved > 8) {
    drag.mode = "card";
    drag.info.card.closest(".pocket")?.classList.add("dragging-from");
    const picture = drag.info.card.querySelector("img, .image-placeholder")?.cloneNode(true);
    makeGhost(event, "", picture);
  }

  if (drag.mode !== "card" && drag.mode !== "page") return;

  moveGhost(event);

  // What's under the finger (the ghost lets the pointer through)
  const under = document.elementFromPoint(event.clientX, event.clientY);
  if (drag.mode === "card") {
    const pocket = under?.closest(".pocket");
    setDragTarget(pocket && binderCards.contains(pocket) ? pocket : null);
  } else {
    const page = under?.closest(".binder-page");
    setDragTarget(page && page !== drag.info.section ? page : null);
  }

  // Near the top / bottom edge: scroll
  const edge = 90;
  drag.scrollSpeed =
    event.clientY < edge ? -12 : event.clientY > window.innerHeight - edge - 60 ? 12 : 0;
  if (drag.scrollSpeed) autoScroll();
}

function autoScroll() {
  if (drag.autoScrolling) return;
  drag.autoScrolling = true;
  const step = () => {
    if (!drag.scrollSpeed || (drag.mode !== "card" && drag.mode !== "page")) {
      drag.autoScrolling = false;
      return;
    }
    window.scrollBy(0, drag.scrollSpeed);
    requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

async function onDragEnd(event) {
  if (event.pointerId !== drag.pointerId) return;
  const { mode, info, target } = drag;
  cleanupDrag();

  if (mode === "press") {
    // A tap on the card: its menu
    openPocketMenu(info.card, info);
    return;
  }

  if (mode === "armed") {
    // Held without moving: collected or not
    togglePocketCollected(info.binder, info.entry);
    return;
  }

  // Ignore the click the browser sends after a drop
  drag.justDropped = true;
  setTimeout(() => (drag.justDropped = false), 50);

  if (mode === "card" && target) {
    const to = { page: Number(target.dataset.page), slot: Number(target.dataset.slot) };
    const from = { page: info.pageIndex, slot: info.slotIndex };
    if (to.page === from.page && to.slot === from.slot) return;
    const ok = await attempt(() => swapSlots(info.binder, from, to), "Could not move the card.");
    if (ok) renderSlotBinder(info.binder);
    return;
  }

  if (mode === "page" && target) {
    const toIndex = Number(target.dataset.page);
    const ok = await attempt(() => movePage(info.binder, info.pageIndex, toIndex), "Could not move the page.");
    if (ok) {
      renderSlotBinder(info.binder);
      showToast(`Moved to page ${toIndex + 1}`);
    }
  }
}

function onDragCancel(event) {
  if (event.pointerId === drag.pointerId) cleanupDrag();
}

function cleanupDrag() {
  clearTimeout(drag.timer);
  removeDragListeners();
  drag.info?.card?.classList.remove("lifted");
  drag.info?.section?.classList.remove("page-dragging");
  binderCards.querySelectorAll(".dragging-from").forEach((pocket) => pocket.classList.remove("dragging-from"));
  setDragTarget(null);
  drag.ghost?.remove();
  drag.ghost = null;
  drag.mode = null;
  drag.scrollSpeed = 0;
}

// ---------- Searching a card for a pocket ----------
// Like the Home search (name, "MEW 006", or a set chosen in Sort & filter,
// with the same filters), but the card you tap goes straight into the pocket.
// Its filters are its own; the first time they start from Home's languages.

const slotDialog = $("slotDialog");
const slotSearch = {
  binder: null,
  onPick: null, // set: the dialog picks a card for something else (e.g. a scan)
  pageIndex: 0,
  slotIndex: 0,
  requestId: 0,
  sourceKey: "",
  source: null, // what was loaded (for type lookups)
  results: [],
  shownList: [],
  shown: 0,
  typesLoaded: false,
  raritiesLoaded: new Set(),
  forceName: "", // a set code searched as a name instead
  timer: null,
};

function slotFilters() {
  if (!allFilters.slot) {
    allFilters.slot = { ...emptyFilters(), langs: [...filtersFor("search").langs] };
    saveFilters();
  }
  return filtersFor("slot");
}

function slotSource() {
  const filters = slotFilters();
  const query = $("slotQuery").value.trim();
  return {
    query,
    sets: [...filters.sets],
    langs: filters.langs.length ? [...filters.langs] : [...CONFIG.languages],
    types: [],
    dexIds: [],
    active: Boolean(query || filters.sets.length),
  };
}

// options: { query, title } (a Pokédex pocket starts with its Pokémon's name)
function openSlotSearch(binder, pageIndex, slotIndex, options = {}) {
  Object.assign(slotSearch, { binder, pageIndex, slotIndex, onPick: null });
  const number = pageIndex * pocketsPerPage(binder) + slotIndex + 1;
  $("slotTitle").textContent = options.title ? `Card for ${options.title}` : `Card for pocket ${number}`;
  $("slotQuery").value = options.query || "";

  slotFilters();
  updateFilterBadges();
  // Name already filled in (Pokédex pocket): keyboard stays closed, to pick a
  // card right away. (A dialog with autofocus takes the focus, not its input)
  const prefilled = Boolean(options.query);
  slotDialog.autofocus = prefilled;
  slotDialog.showModal();
  slotDialog.autofocus = false;
  runSlotSearch();
  if (prefilled) {
    if (document.activeElement === $("slotQuery")) $("slotQuery").blur();
  } else if (!slotFilters().sets.length) {
    $("slotQuery").focus();
  }
}

// The same search, to pick a card for something else (title, onPick(card))
function openCardPicker(title, onPick) {
  Object.assign(slotSearch, { binder: null, onPick });
  $("slotTitle").textContent = title;
  $("slotQuery").value = "";
  slotFilters();
  updateFilterBadges();
  slotDialog.showModal();
  runSlotSearch();
  if (!slotFilters().sets.length) $("slotQuery").focus();
}

async function runSlotSearch() {
  const requestId = ++slotSearch.requestId;
  const source = slotSource();
  const status = $("slotStatus");

  slotSearch.sourceKey = sourceKey(source);
  slotSearch.results = [];
  slotSearch.shownList = [];
  slotSearch.typesLoaded = false;
  slotSearch.raritiesLoaded = new Set();
  if (slotSearch.forceName !== source.query) slotSearch.forceName = "";
  $("slotResults").replaceChildren();
  $("slotMore").hidden = true;

  if (!source.active) {
    $("slotHint").hidden = true;
    status.textContent = "Type a name or a set code and number (MEW 006), or choose a set in the filters.";
    return;
  }

  status.textContent = "Searching...";
  await loadAllSets();
  if (requestId !== slotSearch.requestId) return;

  // "MEW 006": that set, that number. "PAF": the whole set.
  // "pikachu star" / "gold star": only gold stars, searched by the name part
  const goldStarName = source.query ? parseGoldStar(source.query) : null;
  const typed = goldStarName ?? source.query;
  const goldStar = goldStarName !== null;
  if (goldStar) {
    await loadJaNames(); // the English names tell Japanese gold stars apart
    if (requestId !== slotSearch.requestId) return;
  }

  let setNumber = typed ? parseSetNumber(typed, source.langs) : null;
  if (setNumber && !setNumber.number && slotSearch.forceName === source.query) setNumber = null;
  const request = setNumber
    ? { ...source, query: "", sets: setNumber.sets, goldStar }
    : { ...source, query: typed, goldStar };
  $("slotHint").hidden = true;
  if (setNumber && !setNumber.number) {
    showSetHint($("slotHint"), setNumber, source.query, () => {
      slotSearch.forceName = source.query;
      runSlotSearch();
    });
  }

  // "TG05", "pikachu TG05", "006/165": a card number (with or without a name)
  const cardNumber = !setNumber && typed ? parseCardNumber(typed) : null;
  if (cardNumber?.name) {
    request.query = cardNumber.name;
  } else if (cardNumber?.candidates.length) {
    Object.assign(request, { query: "", localIds: cardNumber.candidates, localIdContains: Boolean(cardNumber.contains) });
  }

  if (!setNumber && request.query && !hasJapanese(request.query) && source.langs.some((language) => DEX_LANGUAGES.has(language))) {
    request.dexIds = await dexIdsFor(request.query);
    if (requestId !== slotSearch.requestId) return;
  }

  const requests = buildRequests(request);
  const settled = await Promise.allSettled(requests.map(({ url }) => fetchList(url)));
  if (requestId !== slotSearch.requestId) return;

  const seen = new Set();
  const results = [];
  settled.forEach((result, index) => {
    if (result.status !== "fulfilled") return;
    const { language } = requests[index];
    const byDex = DEX_LANGUAGES.has(language) && request.dexIds.length && request.query && !hasJapanese(request.query);
    result.value.forEach((card) => {
      const full = { ...card, lang: language };
      if (seen.has(cardKey(full)) || isPocketCard(full)) return;
      if (byDex && !matchesSuffixes(full, request.query)) return;
      if (goldStar && !isGoldStar(full)) return;
      if (setNumber?.number && !sameNumber(full.localId, setNumber.number)) return;
      if (cardNumber && !matchesCardNumber(full, cardNumber)) return;
      seen.add(cardKey(full));
      full.setName = setNameOf(full);
      results.push(full);
    });
  });

  // English name -> Japanese cards (TCGplayer names, and promos TCGdex lacks)
  if (!setNumber && (request.query || goldStar) && source.langs.includes("ja")) {
    const extra = await jaCardsByEnglishName(request.query, source.sets, goldStar);
    if (requestId !== slotSearch.requestId) return;
    extra.forEach((card) => {
      if (seen.has(cardKey(card))) return;
      if (cardNumber && !matchesCardNumber(card, cardNumber)) return;
      seen.add(cardKey(card));
      card.setName = card.setName || setNameOf(card);
      results.push(card);
    });
  }

  slotSearch.source = request;
  slotSearch.results = results;
  await showSlotResults();
}

// Types of the results (only when filtering / sorting by type)
async function loadSlotTypes() {
  const { requestId } = slotSearch;
  const jobs = TYPE_ORDER.flatMap((type) =>
    buildRequests(slotSearch.source, `types=${encodeURIComponent(type)}`).map((request) => ({ ...request, type })),
  );
  const settled = await Promise.allSettled(jobs.map(({ url }) => fetchList(url)));
  if (requestId !== slotSearch.requestId) return false;

  const types = new Map();
  settled.forEach((result, index) => {
    if (result.status !== "fulfilled") return;
    const { language, type } = jobs[index];
    result.value.forEach((card) => {
      const key = `${language}/${card.id}`;
      if (!types.has(key)) types.set(key, []);
      types.get(key).push(type);
    });
  });

  slotSearch.results.forEach((card) => (card.types = types.get(cardKey(card)) || []));
  slotSearch.typesLoaded = true;
  return true;
}

// Rarity of the results, for the chosen rarities only
async function loadSlotRarities(rarities) {
  const { requestId } = slotSearch;
  const jobs = rarities.flatMap((rarity) =>
    buildRequests(slotSearch.source, `rarity=eq:${encodeURIComponent(rarity)}`).map((request) => ({ ...request, rarity })),
  );
  const settled = await Promise.allSettled(jobs.map(({ url }) => fetchList(url)));
  if (requestId !== slotSearch.requestId) return false;

  const found = new Map();
  settled.forEach((result, index) => {
    if (result.status !== "fulfilled") return;
    const { language, rarity } = jobs[index];
    result.value.forEach((card) => found.set(`${language}/${card.id}`, rarity));
  });

  slotSearch.results.forEach((card) => {
    if (found.has(cardKey(card))) card.rarity = found.get(cardKey(card));
  });
  rarities.forEach((rarity) => slotSearch.raritiesLoaded.add(rarity));
  return true;
}

async function showSlotResults() {
  const filters = slotFilters();
  const status = $("slotStatus");
  const { requestId } = slotSearch;
  if (!slotSearch.source) return;

  if (needsTypes(filters) && !slotSearch.typesLoaded && slotSearch.results.length) {
    status.textContent = "Loading types...";
    if (!(await loadSlotTypes())) return;
  }

  const missingRarities = filters.rarities.filter((rarity) => !slotSearch.raritiesLoaded.has(rarity));
  if (missingRarities.length && slotSearch.results.length) {
    status.textContent = "Loading rarities...";
    if (!(await loadSlotRarities(missingRarities))) return;
  }
  if (requestId !== slotSearch.requestId) return;

  slotSearch.shownList = applyFilters(slotSearch.results, filters);
  slotSearch.shown = 0;
  $("slotResults").replaceChildren();
  showMoreSlotResults();

  const total = slotSearch.results.length;
  const shown = slotSearch.shownList.length;
  status.textContent = !total
    ? "No cards found."
    : !shown
      ? "No cards match your filters."
      : `${shown < total ? `${shown} of ` : ""}${countLabel(total)} · tap one to put it in the pocket`;
}

function showMoreSlotResults() {
  const grid = $("slotResults");
  const next = slotSearch.shownList.slice(slotSearch.shown, slotSearch.shown + 60);

  next.forEach((card) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "slot-result";
    button.title = `${card.name} · ${setNameOf(card)} ${numberLabel(card)}`;

    const source = imageUrl(card, "low");
    if (/^https?:\/\//i.test(source)) {
      const image = document.createElement("img");
      image.src = source;
      image.alt = card.name || "";
      image.loading = "lazy";
      image.onerror = () => image.replaceWith(Object.assign(document.createElement("span"), { textContent: card.name }));
      button.appendChild(image);
    } else {
      button.appendChild(Object.assign(document.createElement("span"), { textContent: card.name }));
    }

    // "MEW 6/165" style label: set code (or name) and number
    const label = document.createElement("small");
    const info = setInfoOf(card);
    label.textContent = [info?.abbr || (card.lang === "ja" ? info?.id : ""), numberLabel(card)]
      .filter(Boolean)
      .join(" ") || card.name;
    button.appendChild(label);

    button.addEventListener("click", () => (slotSearch.onPick ? slotSearch.onPick(card) : putInSlot(card)));
    grid.appendChild(button);
  });

  slotSearch.shown += next.length;
  const left = slotSearch.shownList.length - slotSearch.shown;
  $("slotMore").hidden = left <= 0;
  $("slotMore").textContent = `Load more (${left} left)`;
}

async function putInSlot(card) {
  const { binder, pageIndex, slotIndex } = slotSearch;
  const ok = await attempt(() => placeCard(binder, pageIndex, slotIndex, card), "Could not put the card in.");
  if (!ok) return;
  slotDialog.close();
  renderSlotBinder(binder);
  enrichBinder(binder); // types and holo versions for the new card
}

$("slotQuery").addEventListener("input", () => {
  clearTimeout(slotSearch.timer);
  slotSearch.timer = setTimeout(runSlotSearch, 300);
});
$("slotFilter").addEventListener("click", () => openFilters("slot"));
$("slotMore").addEventListener("click", showMoreSlotResults);
$("slotClose").addEventListener("click", () => slotDialog.close());



// Progress per set in a binder (all its cards, not only the filtered ones):
// Map("<language>/<set id>" -> { key, card, total, owned, complete })
function binderSetStats(binder) {
  const stats = new Map();
  Object.values(binder.cards).forEach((card) => {
    const key = setKeyOf(card);
    if (!stats.has(key)) stats.set(key, { key, card, total: 0, owned: 0 });
    const stat = stats.get(key);
    stat.total += 1;
    if (card.owned) stat.owned += 1;
  });
  stats.forEach((stat) => (stat.complete = stat.total > 0 && stat.owned === stat.total));
  return stats;
}

const isBinderComplete = (binder) => {
  const { owned, total } = tally(binder);
  return total > 0 && owned === total;
};

// "Sets" panel: shown when the binder has cards from 2 or more sets.
// Tap a set to show only that set (tap again to show all).
function renderSetStats(binder, stats) {
  const panel = $("binderSets");
  panel.hidden = stats.size < 2;
  if (stats.size < 2) return;

  const list = [...stats.values()].sort((a, b) => compareSets(mainSetInfoOf(b.card), mainSetInfoOf(a.card)));
  const complete = list.filter((stat) => stat.complete).length;

  $("binderSetsSummary").textContent =
    `${list.length} sets` + (complete ? ` · ${complete} complete ★` : "");

  const filters = filtersFor(binder.id);

  $("binderSetsList").replaceChildren(
    ...list.map((stat) => {
      const row = document.createElement("button");
      row.type = "button";
      row.className = "set-stat" + (stat.complete ? " complete" : "");
      row.style.setProperty("--set-color", setColor(stat.key));
      row.setAttribute("aria-pressed", String(filters.sets.includes(stat.key)));

      const name = document.createElement("span");
      name.className = "set-stat-name";
      name.textContent = mainSetLabelOf(stat.card);

      const date = document.createElement("span");
      date.className = "set-stat-date";
      date.textContent = [mainSetInfoOf(stat.card)?.date, stat.card.lang?.toUpperCase()]
        .filter(Boolean)
        .join(" · ");

      const bar = document.createElement("span");
      bar.className = "set-stat-bar";
      const fill = document.createElement("span");
      fill.style.width = `${Math.round((stat.owned / stat.total) * 100)}%`;
      bar.appendChild(fill);

      const count = document.createElement("span");
      count.className = "set-stat-count";
      count.textContent = `${stat.complete ? "★ " : ""}${stat.owned}/${stat.total}`;

      row.append(name, date, bar, count);
      row.addEventListener("click", () => {
        const only = filters.sets.length === 1 && filters.sets[0] === stat.key;
        filters.sets = only ? [] : [stat.key];
        saveFilters();
        updateFilterBadges();
        renderBinderCards();
      });
      return row;
    }),
  );
}

function renderBinderCards() {
  const binder = currentBinder();
  if (!binder) return;

  // Default order: newest first. _index = order added, for "Date added".
  // A binder's cards are kept per pocket: _entry = that pocket's entry
  const slots = isSlotBinder(binder);
  const cards = Object.entries(binder.cards)
    .map(([entry, card], index) => ({ ...card, _index: index, ...(slots ? { _entry: entry } : {}) }))
    .reverse();

  const filters = filtersFor(binder.id);
  binderShownList = applyFilters(cards, filters);

  const stats = binderSetStats(binder);
  renderSetStats(binder, stats);

  // Grouped by set (toggle): a divider where a new set starts
  const bySet = Boolean(filters.groupBySet);
  showGrouping($("binderGroup"), "By set", filters.groupBySet);

  binderCards.classList.remove("pages-mode");
  binderCards.replaceChildren(...renderBinderGrid(binder, bySet, stats));
  requestAnimationFrame(layoutDividerLines);

  updateBinderInfo();
  if (selection.place === binder.id) refreshSelection();
}

// Normal grid, with a divider where a new set starts (when sorted by set)
function renderBinderGrid(binder, bySet, stats) {
  const elements = [];
  let lastSet = null;

  binderShownList.forEach((card) => {
    const key = setKeyOf(card);
    if (bySet && key !== lastSet) {
      elements.push(createSetDivider(card, stats.get(key)));
      lastSet = key;
    }
    elements.push(createCard(card, { binder, entry: card._entry }));
  });

  return elements;
}

let binderShownList = []; // the open binder's cards after filters, in order

// A set's own colour for its marker (same set = same colour every time)
function setColor(key) {
  let hash = 0;
  for (const char of key) hash = (hash * 31 + char.charCodeAt(0)) | 0;
  return `hsl(${Math.abs(hash) % 360} 70% 60%)`;
}

// ● 151 ─────────── 2023-09-22 · EN · 2/3  (gold with ★ when all collected)
function createSetDivider(card, stat) {
  const info = mainSetInfoOf(card);
  const divider = document.createElement("div");
  divider.className = "set-divider" + (stat?.complete ? " complete" : "");
  divider.dataset.set = setKeyOf(card);
  divider.style.setProperty("--set-color", setColor(setKeyOf(card)));

  // The line runs behind the name and shows after its last word (also when
  // the name takes 2 rows), right up to the date
  const name = document.createElement("span");
  name.className = "set-divider-name";
  const text = document.createElement("span");
  text.className = "set-divider-text";
  text.textContent = mainSetLabelOf(card);
  name.appendChild(text);

  const meta = document.createElement("span");
  meta.className = "set-divider-meta";
  const progress = stat ? `${stat.complete ? "★ " : ""}${stat.owned}/${stat.total}` : "";
  meta.textContent = [info?.date, card.lang?.toUpperCase(), progress].filter(Boolean).join(" · ");

  divider.append(name, meta);
  return divider;
}

// Where each divider's text ends (last row), so its line starts right there
// (the gradient of a complete set begins bright after the last word)
function layoutDividerLines() {
  binderCards.querySelectorAll(".set-divider-name").forEach((name) => {
    const rows = name.firstElementChild?.getClientRects();
    if (!rows?.length) return;
    const end = rows[rows.length - 1].right - name.getBoundingClientRect().left;
    name.style.setProperty("--line-start", `${Math.max(0, Math.round(end))}px`);
  });
}
window.addEventListener("resize", () => requestAnimationFrame(layoutDividerLines));

// After marking cards collected: update set progress without redrawing cards
function refreshBinderStats() {
  const binder = currentBinder();
  if (!binder) return;

  const stats = binderSetStats(binder);
  renderSetStats(binder, stats);

  binderCards.querySelectorAll(".set-divider").forEach((divider) => {
    const stat = stats.get(divider.dataset.set);
    if (stat) divider.replaceWith(createSetDivider(stat.card, stat));
  });
  requestAnimationFrame(layoutDividerLines);

}

// Runs a few at a time, so a big binder doesn't send hundreds of requests at once
async function forEachLimited(items, limit, task) {
  const queue = [...items];
  const workers = Array.from({ length: Math.min(limit, queue.length) }, async () => {
    while (queue.length) await task(queue.shift());
  });
  await Promise.all(workers);
}

// Cards added before types were stored: look them up once and save them
const enriching = new Set();

async function enrichBinder(binder) {
  const missing = Object.entries(binder.cards).filter(
    ([key, card]) =>
      !card.extra && // promo cards TCGdex doesn't have
      (!Array.isArray(card.types) || !Array.isArray(card.variants) || !("rarity" in card)) &&
      !enriching.has(`${binder.id}|${key}`),
  );
  if (!missing.length) return;

  let changed = false;

  await forEachLimited(missing, 4, async ([key, card]) => {
    const id = `${binder.id}|${key}`;
    enriching.add(id);

    try {
      const full = await fetchJson(
        `${CONFIG.apiBase}/${card.lang}/cards/${encodeURIComponent(card.id)}`,
      );
      await updateCardRecord(binder, key, {
        types: full.types || [],
        variants: variantList(full.variants),
        rarity: full.rarity && full.rarity !== "None" ? full.rarity : "",
        setName: full.set?.name || card.setName || "",
        ...(full.dexId?.length ? { dexId: full.dexId } : {}), // for "Pokédex number"
      });
      changed = true;
    } catch (error) {
      console.error("Could not look up card:", error);
    } finally {
      enriching.delete(id);
    }
  });

  if (changed && currentView === "binder" && openBinderId === binder.id) {
    renderBinderBody();
  }
}

// ---------- View: cards per row, card only ----------
// Separate for Home and for Collection (all binders), saved on this device.

const LAYOUT_KEY = "layoutV2";
const defaultLayout = () => ({ columns: 2, minimal: false });

let layouts = (() => {
  try {
    const saved = JSON.parse(storageGet(LAYOUT_KEY) || "null");
    if (saved) return { home: { ...defaultLayout(), ...saved.home }, collection: { ...defaultLayout(), ...saved.collection } };

    // Before: one setting for both. Both start from it.
    const old = { ...defaultLayout(), ...JSON.parse(storageGet("layoutV1") || "{}") };
    return { home: { ...old }, collection: { ...old } };
  } catch {
    return { home: defaultLayout(), collection: defaultLayout() };
  }
})();

const layoutViews = { home: views.home, collection: views.binder };

const COLUMN_CHOICES = [2, 3, 4, 5];

// cols-N sets the grid; "dense" (3 or more) makes the card text smaller
function applyLayout() {
  Object.entries(layoutViews).forEach(([place, view]) => {
    const { columns, minimal } = layouts[place];
    COLUMN_CHOICES.forEach((count) => view.classList.toggle(`cols-${count}`, columns === count));
    view.classList.toggle("dense", columns >= 3);
    view.classList.toggle("minimal", minimal);
  });
}

function setLayout(place, change) {
  layouts[place] = { ...layouts[place], ...change };
  storageSet(LAYOUT_KEY, JSON.stringify(layouts));
  applyLayout();
}

const tick = (on) => (on ? " ✓" : "");

function openViewMenu(anchor, place) {
  const layout = layouts[place];

  openCardMenu(anchor, [
    { heading: "Cards per row" },
    ...COLUMN_CHOICES.map((count) => ({
      label: `${count} per row${tick(layout.columns === count)}`,
      action: () => setLayout(place, { columns: count }),
    })),
    { heading: "Show" },
    { label: `Full cards${tick(!layout.minimal)}`, action: () => setLayout(place, { minimal: false }) },
    { label: `Card only${tick(layout.minimal)}`, action: () => setLayout(place, { minimal: true }) },
  ]);
}

document.querySelectorAll(".view-button").forEach((button) => {
  button.addEventListener("click", () => openViewMenu(button, button.dataset.place));
});

applyLayout();

// ---------- Selecting several cards ----------
// Hold a card (search) or tap the Select button; tap cards to tick them.
// Search: "Add to collection" puts them all in one collection.
// Binder: ⋯ marks them collected / not collected, "Remove" takes them out.

const selection = { place: null, cards: new Map() }; // place: "search" / binder id
const selectionBar = $("selectionBar");

// The grid and the cards (after filters) of the place being selected in
const selectionGrid = () => (selection.place === "search" ? cardGrid : binderCards);
const selectionList = () =>
  selection.place === "search" ? searchData.shownList : binderShownList;

// place: "search", a binder id, or null to stop
function setSelecting(place) {
  selection.place = place;
  selection.cards.clear();

  views.home.classList.toggle("selecting", place === "search");
  views.binder.classList.toggle("selecting", Boolean(place) && place !== "search");
  selectionBar.hidden = !place;

  $("searchSelect").classList.toggle("active", place === "search");
  $("binderSelect").classList.toggle("active", Boolean(place) && place !== "search");

  // Search: Add to collection. Collection: ⋯ (collected) and Remove.
  $("selectionAdd").hidden = place !== "search";
  $("selectionMore").hidden = !place || place === "search";
  $("selectionRemove").hidden = !place || place === "search";

  refreshSelection();
  cardGrid.querySelectorAll(".card").forEach((card) => card.refreshSelected?.());
  binderCards.querySelectorAll(".card").forEach((card) => card.refreshSelected?.());
}

function startSelecting(place, card) {
  if (selection.place !== place) setSelecting(place);
  navigator.vibrate?.(15);
  if (card && !selection.cards.has(cardKey(card))) toggleSelected(card);
}

function toggleSelected(card) {
  const key = cardKey(card);
  if (selection.cards.has(key)) selection.cards.delete(key);
  else selection.cards.set(key, card);
  refreshSelection();
}

function refreshSelection() {
  if (!selection.place) return;

  selectionGrid().querySelectorAll(".card").forEach((card) => card.refreshSelected?.());

  const count = selection.cards.size;
  $("selectionCount").textContent = count ? `${count} selected` : "Tap cards to select";
  ["selectionAdd", "selectionMore", "selectionRemove"].forEach((id) => ($(id).disabled = !count));

  const list = selectionList();
  const all = list.length > 0 && list.every((card) => selection.cards.has(cardKey(card)));
  $("selectionAll").textContent = all ? "Select none" : "Select all";
}

$("searchSelect").addEventListener("click", () =>
  setSelecting(selection.place === "search" ? null : "search"),
);
$("binderSelect").addEventListener("click", () =>
  setSelecting(selection.place === openBinderId ? null : openBinderId),
);
$("selectionCancel").addEventListener("click", () => setSelecting(null));

// Every card that passes the filters (also the ones not loaded on screen yet)
$("selectionAll").addEventListener("click", () => {
  const list = selectionList();
  const all = list.every((card) => selection.cards.has(cardKey(card)));
  if (all) selection.cards.clear();
  else list.forEach((card) => selection.cards.set(cardKey(card), card));
  refreshSelection();
});

$("selectionAdd").addEventListener("click", () => openPicker([...selection.cards.values()]));

// Binder: mark the selected cards collected / not collected
$("selectionMore").addEventListener("click", () => {
  const binder = currentBinder();
  if (!binder) return;
  const keys = [...selection.cards.keys()];

  const mark = (owned) => async () => {
    const ok = await attempt(() => setCardsOwned(binder, keys, owned), "Could not save. Try again.");
    if (!ok) return;
    showToast(`${countLabel(keys.length)} marked as ${owned ? "collected" : "not collected"}.`);
    setSelecting(null);
    renderBinderCards();
  };

  openCardMenu($("selectionMore"), [
    { label: "Mark as collected", action: mark(true) },
    { label: "Mark as not collected", action: mark(false) },
  ]);
});

// Binder: remove the selected cards
$("selectionRemove").addEventListener("click", async () => {
  const binder = currentBinder();
  if (!binder) return;
  const keys = [...selection.cards.keys()];

  if (!confirm(`Remove ${countLabel(keys.length)} from "${binder.name}"?`)) return;

  const ok = await attempt(() => removeCards(binder, keys), "Could not remove the cards. Try again.");
  if (!ok) return;

  showToast(`Removed ${countLabel(keys.length)} from ${binder.name}.`);
  setSelecting(null);
  renderBinderCards();
});

// ---------- Binder picker ("Add +" on a card, or several selected cards) ----------

const pickerDialog = $("pickerDialog");
const pickerList = $("pickerList");
let pickerCard = null; // one card: tap binders to add / remove it
let pickerCards = null; // several cards: tap a binder to add them all

// cardOrCards: one card, or an array of selected cards
function openPicker(cardOrCards) {
  const many = Array.isArray(cardOrCards);
  pickerCards = many ? cardOrCards : null;
  pickerCard = many ? null : cardOrCards;

  $("pickerTitle").textContent = many
    ? `Add ${countLabel(cardOrCards.length)} to…`
    : "Add to collection";
  $("pickerCardName").textContent = many ? "Choose a binder." : cardOrCards.name || "";
  $("pickerDone").textContent = many ? "Cancel" : "Done";

  renderPicker();
  pickerDialog.showModal();
}

// Several cards: add them all to this binder, then stop selecting
async function addSelectionTo(binder) {
  let added = 0;
  const ok = await attempt(async () => {
    // Binder: into the next empty pockets. Collection: added to the list.
    added = isSlotBinder(binder)
      ? await placeInEmptyPockets(binder, pickerCards)
      : await addCards(binder, pickerCards);
  }, "Could not add the cards. Try again.");

  if (!ok) return;

  const skipped = pickerCards.length - added;
  showToast(
    `Added ${countLabel(added)} to ${binder.name}` +
      (skipped ? ` (${skipped} already in it)` : "") +
      ".",
  );

  pickerDialog.close();
  setSelecting(null);
}

// Search adds cards to collections only. Binders are filled from their own
// page (tap an empty pocket), so they aren't offered here. Tomodachi
// collections show their people underneath their name.
const pickerTargets = () => binders.filter((binder) => !isSlotBinder(binder) && !isTomodachi(binder) && !isArchived(binder));

// Before each Tomodachi collection's people: its name as a small heading
function pickerHeading(binder, index, targets) {
  if (!isPerson(binder) || targets[index - 1]?.group === binder.group) return null;
  const group = binders.find((item) => item.id === binder.group);
  const heading = document.createElement("div");
  heading.className = "picker-heading";
  heading.textContent = group ? `${group.name} · Tomobako` : "Tomobako";
  return heading;
}

// Plain collections first, then each Tomodachi collection's people together
function pickerOrder() {
  const targets = pickerTargets();
  const groups = binders.filter(isTomodachi);
  return [
    ...targets.filter((binder) => !isPerson(binder)),
    ...groups.flatMap((group) => targets.filter((binder) => binder.group === group.id)),
  ];
}

function renderPicker() {
  pickerList.replaceChildren();
  const targets = pickerOrder();

  if (!targets.length) {
    const empty = document.createElement("p");
    empty.className = "muted";
    empty.textContent = pickerCards
      ? "No collections yet. Make one to put these cards in."
      : "No collections yet. Make one to put this card in.";
    pickerList.appendChild(empty);
    return;
  }

  if (pickerCards) {
    targets.forEach((binder, index) => {
      const heading = pickerHeading(binder, index, targets);
      if (heading) pickerList.appendChild(heading);
      const item = document.createElement("button");
      item.type = "button";
      item.className = "picker-item";

      const name = document.createElement("span");
      name.className = "picker-name";
      name.textContent = binder.name;

      const count = document.createElement("span");
      count.className = "muted picker-count";
      count.textContent = countLabel(Object.keys(binder.cards).length);

      item.append(createCover(binder, "small"), name, count);
      item.addEventListener("click", () => {
        item.disabled = true;
        addSelectionTo(binder);
      });
      pickerList.appendChild(item);
    });
    return;
  }

  const key = cardKey(pickerCard);

  targets.forEach((binder, index) => {
    const heading = pickerHeading(binder, index, targets);
    if (heading) pickerList.appendChild(heading);
    const inBinder = hasCard(binder, pickerCard);
    const slots = isSlotBinder(binder);

    const item = document.createElement("button");
    item.type = "button";
    item.className = "picker-item";
    item.setAttribute("aria-pressed", String(inBinder));

    const name = document.createElement("span");
    name.className = "picker-name";
    name.textContent = binder.name;

    const check = document.createElement("span");
    check.className = "picker-check";
    check.textContent = inBinder && !slots ? "✓" : "+";

    // Binders: always adds (into the next empty pocket), even a second copy
    if (slots) {
      const hint = document.createElement("span");
      hint.className = "muted picker-count";
      hint.textContent = inBinder ? "in it · add again" : "next pocket";
      item.append(createCover(binder, "small"), name, hint, check);
    } else {
      item.append(createCover(binder, "small"), name, check);
    }

    item.addEventListener("click", async () => {
      item.disabled = true;

      const ok = await attempt(
        () =>
          slots
            ? placeInEmptyPockets(binder, [pickerCard])
            : inBinder
              ? removeCard(binder, key)
              : addCard(binder, pickerCard),
        "Could not update the binder. Try again.",
      );

      if (ok && slots) showToast(`Put in ${binder.name}.`);
      renderPicker();
    });

    pickerList.appendChild(item);
  });
}

// ---------- Binder editor (new / edit / delete) ----------

const binderDialog = $("binderDialog");
const binderNameInput = $("binderName");
const binderPreview = $("binderPreview");
const colorChoices = $("colorChoices");
const iconChoices = $("iconChoices");
const deleteBinderButton = $("deleteBinder");

const editor = {
  binder: null,
  kind: "collection", // or "binder"
  layout: "3x3", // binders: pockets per page
  color: DEFAULT_COLORS[7],
  icon: BINDER_ICONS[0],
  onSaved: null,
};

function buildChoices() {
  BINDER_COLORS.forEach((color) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "swatch";
    button.dataset.value = color;
    button.style.background = color;
    button.setAttribute("aria-label", `Colour ${color}`);
    button.addEventListener("click", () => {
      editor.color = color;
      refreshEditor();
    });
    colorChoices.appendChild(button);
  });

  BINDER_ICONS.forEach((icon) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "icon-choice";
    button.dataset.value = icon;
    setIcon(button, icon);
    button.setAttribute("aria-label", `Icon ${icon.replace("traq:", "").replaceAll("_", " ")}`);
    button.addEventListener("click", () => {
      editor.icon = icon;
      refreshEditor();
    });
    iconChoices.appendChild(button);
  });
}

function refreshEditor() {
  colorChoices.querySelectorAll("button").forEach((button) => {
    button.setAttribute(
      "aria-pressed",
      String(button.dataset.value === editor.color),
    );
  });

  iconChoices.querySelectorAll("button").forEach((button) => {
    button.setAttribute(
      "aria-pressed",
      String(button.dataset.value === editor.icon),
    );
  });

  // The chosen Pokémon picture among the search results
  $("pokemonIconResults").querySelectorAll("[data-value]").forEach((button) => {
    button.setAttribute("aria-pressed", String(button.dataset.value === editor.icon));
  });

  binderPreview.replaceChildren(createCover(editor));

  // Binders: pockets per page
  $("layoutSection").hidden = editor.kind !== "binder";
  $("layoutChoices").replaceChildren(
    ...LAYOUTS.map(([value, label]) =>
      createChip(label, editor.layout === value, () => {
        editor.layout = value;
        refreshEditor();
      }),
    ),
  );
  $("layoutNote").hidden = !editor.binder;
}

const KIND_NAMES = { collection: "collection", binder: "binder", tomodachi: "Tomobako" };
const DEFAULT_ICONS = { binder: "menu_book", tomodachi: "favorite" };

// kind: "collection", "binder" or "tomodachi" (for a new one).
// onSaved(binder) runs after a new one is created.
function openBinderEditor(binder = null, onSaved = null, kind = "collection") {
  editor.binder = binder;
  editor.onSaved = onSaved;
  editor.kind = binder ? binder.kind || "collection" : kind;
  editor.layout = binder?.layout || "3x3";
  editor.color =
    binder?.color || DEFAULT_COLORS[binders.length % DEFAULT_COLORS.length];
  editor.icon = binder?.icon || DEFAULT_ICONS[editor.kind] || BINDER_ICONS[0];

  const what = KIND_NAMES[editor.kind] || "collection";
  $("binderDialogTitle").textContent = binder ? `Edit ${what}` : `New ${what}`;
  binderNameInput.value = binder?.name || "";
  deleteBinderButton.hidden = !binder;

  $("pokemonIconSearch").value = "";
  pokemonFocus = null;
  const current = pokemonIconInfo(editor.icon);
  pokemonShiny = Boolean(current?.shiny);
  showPokemonResults();
  refreshEditor();
  binderDialog.showModal();
  // A Pokémon cover: its name in the search, all its pictures shown
  if (current) {
    loadPokemonNames()
      .then(() => {
        const entry = pokemonNames.find(([id]) => String(id) === current.id);
        if (!entry || !binderDialog.open || $("pokemonIconSearch").value) return;
        $("pokemonIconSearch").value = entry[1];
        showPokemonResults();
      })
      .catch(() => {});
  }
}

// ---------- Ready-made binders ----------
// From "+ New" on the Collection page:
// - Master set: a binder with every card of a set in its pockets,
//   in card number order, not collected yet (hold one to mark it collected).
// - Pokédex: a binder with a pocket for every Pokémon of a generation (or all
//   of them), in Pokédex order. A pocket shows the Pokémon it's for until a
//   card of it is put in (tap it: the search starts with its name).
//   page.wants = [National Pokédex number or null, ...] per pocket.
// - Pokémon master set: a collection with every card of one Pokémon (by its
//   Pokédex number, so ex, V, … too) in one language, chosen after the Pokémon.
// - Illustrator: a collection with every card one illustrator drew, in one
//   language or all of them, chosen after the illustrator.
// - Special rarities (a submenu): a collection with every Gold Star, Prism
//   Star, Shining, Amazing Rare… card in one language, chosen after the
//   rarity. The cards are in data/special-rarities.json
//   (scripts/update-special-rarities.mjs), checked against other lists so
//   none is forgotten; cards TCGdex lacks come with their TCGplayer picture.

const GENERATIONS = [
  ["Generation I", "Kanto", 1, 151],
  ["Generation II", "Johto", 152, 251],
  ["Generation III", "Hoenn", 252, 386],
  ["Generation IV", "Sinnoh", 387, 493],
  ["Generation V", "Unova", 494, 649],
  ["Generation VI", "Kalos", 650, 721],
  ["Generation VII", "Alola", 722, 809],
  ["Generation VIII", "Galar", 810, 905],
  ["Generation IX", "Paldea", 906, 1025],
];

const templateDialog = $("templateDialog");
const template = { type: null, busy: false, items: [], pokemon: null, illustrator: null, drawn: null, special: null };

const pokemonNameOf = (number) => pokemonNames?.find(([id]) => id === Number(number))?.[1] || "";
const templateLanguages = () => (filtersFor("search").langs.length ? [...filtersFor("search").langs] : [...CONFIG.languages]);

function templateStatus(text) {
  $("templateStatus").textContent = text || "";
  $("templateStatus").hidden = !text;
}

async function openTemplate(type) {
  Object.assign(template, { type, busy: false, items: [], pokemon: null, illustrator: null, drawn: null, special: null });
  const titles = { set: "Master set", dex: "Pokédex", pokemon: "Pokémon master set", illustrator: "Illustrator" };
  const notes = {
    set: "A binder with every card of the set in its pockets, in card number order. Hold a card to mark it collected.",
    dex: "A binder with a pocket for every Pokémon, in Pokédex order. Tap a pocket to find a card of its Pokémon.",
    pokemon: "A collection with every card of one Pokémon in one language. Choose the Pokémon, then the language.",
    illustrator: "A collection with every card one illustrator drew. Choose the illustrator, then the language.",
  };
  $("templateTitle").textContent = titles[type];
  $("templateNote").textContent = notes[type];
  $("templateSearch").value = "";
  $("templateSearch").hidden = type === "dex";
  $("templateSearch").placeholder =
    type === "set" ? "Search sets (name or code)" : type === "illustrator" ? "Search illustrators" : "Search Pokémon (name or number)";
  $("templateList").replaceChildren();
  templateStatus("Loading…");
  templateDialog.showModal();
  try {
    if (type === "set") {
      await loadAllSets();
      const langs = new Set(templateLanguages());
      template.items = Object.values(setMaps)
        .flatMap((map) => [...map.values()])
        .filter((set) => langs.has(set.lang) && !isSubset(set.id)) // subsets come with their main set
        .sort((a, b) => (b.date || "").localeCompare(a.date || "") || a.name.localeCompare(b.name));
    } else if (type === "illustrator") {
      template.items = await loadIllustrators();
    } else if (type === "dex") {
      template.items = [...GENERATIONS.map(([name, region, from, to]) => ({ name, region, from, to })), { name: "National Pokédex", region: "All generations", from: 1, to: 1025 }];
    } else {
      await loadPokemonNames();
      template.items = pokemonNames;
    }
    templateStatus("");
  } catch (error) {
    console.error(error);
    templateStatus(withReason("Couldn't load the list.", error));
    return;
  }
  renderTemplateList();
  if (type !== "dex") $("templateSearch").focus();
}

// ---------- Special rarities ----------
// data/special-rarities.json: { kinds: [{ id, name, icon, note, missing?,
// gaps?: { lang: text }, cards: { lang: [[id, number, name, picture, set
// name, TCGplayer product id (only cards TCGdex doesn't have)]] } }] }
let specialRaritiesRequest = null;
function loadSpecialRarities() {
  specialRaritiesRequest ||= fetch("./data/special-rarities.json")
    .then((response) => (response.ok ? response.json() : Promise.reject(new Error(`HTTP ${response.status}`))))
    .then((data) => data.kinds || [])
    .catch((error) => {
      specialRaritiesRequest = null; // try again next time
      throw error;
    });
  return specialRaritiesRequest;
}

// The submenu of + New: one row per rarity
async function specialRarityMenu() {
  const kinds = await loadSpecialRarities();
  return kinds.map((kind) => ({ label: kind.name, icon: kind.icon, action: () => openSpecialTemplate(kind) }));
}

// A rarity is chosen: now the language
function openSpecialTemplate(kind) {
  Object.assign(template, { type: "special", busy: false, items: [], pokemon: null, illustrator: null, drawn: null, special: kind });
  $("templateTitle").textContent = kind.name;
  $("templateNote").textContent = `${kind.note}. Which language? Every card of it goes into the collection.${kind.missing ? ` ${kind.missing}` : ""}`;
  $("templateSearch").value = "";
  $("templateSearch").hidden = true;
  templateStatus("");
  renderTemplateList();
  templateDialog.showModal();
}

// Every card of a special rarity in one language
async function makeSpecialCollection(kind, language) {
  const cards = (kind.cards[language] || []).map(([id, localId, name, image, setName, tp]) => ({
    id,
    localId,
    name,
    ...(image ? { image } : {}),
    lang: language,
    ...(setName ? { setName } : {}),
    ...(tp ? { tp, extra: true } : {}), // not in TCGdex: TCGplayer picture
  }));
  if (!cards.length) throw new Error(`No ${kind.name} cards in ${LANGUAGE_NAMES[language] || language}`);
  templateStatus(`Adding ${cards.length} cards…`);
  const binder = await createBinder({ name: `${kind.name} · ${language.toUpperCase()}`, color: newColor(), icon: kind.icon, kind: "collection" });
  await addCards(binder, cards);
  showToast(`${countLabel(cards.length)}: use + on the ones you have.`);
  return binder;
}

// Pokémon master set: the Pokémon is chosen, now the language
function chooseTemplatePokemon(entry) {
  template.pokemon = entry;
  $("templateTitle").textContent = `${entry[1]} master set`;
  $("templateNote").textContent = "Which language? All cards will be in it: its sets, its promos.";
  $("templateSearch").hidden = true;
  renderTemplateList();
}

// ---------- Illustrators ----------
// Every language's list of illustrators, one entry per name (the same name
// written in other capitals is the same person): { name, variants: { lang:
// [exact names] } }. The API only finds cards by the exact name.
let illustrators = null;
async function loadIllustrators() {
  if (illustrators) return illustrators;
  const lists = await Promise.all(
    CONFIG.languages.map((language) => fetchList(`${CONFIG.apiBase}/${language}/illustrators`).catch(() => [])),
  );
  const byName = new Map();
  lists.forEach((names, index) => {
    const language = CONFIG.languages[index];
    names.forEach((raw) => {
      const exact = String(raw || "").trim();
      if (!exact || exact.includes('""')) return; // broken entries
      const key = exact.toLocaleLowerCase().replace(/\s+/g, " ");
      let entry = byName.get(key);
      if (!entry) byName.set(key, (entry = { name: exact, key, variants: {} }));
      // Show the name as written in mixed case if there is such a spelling
      if (entry.name === entry.name.toUpperCase() && exact !== exact.toUpperCase()) entry.name = exact;
      (entry.variants[language] ||= []).includes(exact) || entry.variants[language].push(exact);
    });
  });
  if (!byName.size) throw new Error("No illustrators");
  illustrators = [...byName.values()].sort((a, b) => collator.compare(a.name, b.name));
  return illustrators;
}

// Illustrators whose name starts with what was typed first, then the ones
// with it anywhere in their name (or a word of it)
function findIllustrators(query) {
  const typed = query.toLocaleLowerCase().replace(/\s+/g, " ");
  if (!typed) return template.items;
  const starts = [];
  const contains = [];
  template.items.forEach((entry) => {
    if (entry.key.startsWith(typed)) starts.push(entry);
    else if (entry.key.includes(typed)) contains.push(entry);
  });
  return [...starts, ...contains];
}

// The illustrator is chosen: find their cards in every language, then the
// language (or all of them)
async function chooseTemplateIllustrator(entry) {
  template.illustrator = entry;
  template.drawn = null;
  $("templateTitle").textContent = entry.name;
  $("templateNote").textContent = "Which language? Every card they drew in it goes into the collection.";
  $("templateSearch").hidden = true;
  $("templateList").replaceChildren();
  templateStatus(`Looking for every card ${entry.name} drew…`);
  const drawn = {};
  // Pocket cards are left out: their sets need to be known
  await Promise.all(Object.keys(entry.variants).map((language) => loadSets(language).catch(() => {})));
  await Promise.all(
    Object.entries(entry.variants).map(async ([language, names]) => {
      const found = new Map();
      for (const name of names) {
        const list = await fetchList(`${CONFIG.apiBase}/${language}/cards?illustrator=eq:${encodeURIComponent(name)}`).catch(() => []);
        list.forEach((card) => {
          const record = { id: card.id, localId: card.localId, name: card.name, image: card.image, lang: language };
          if (!isPocketCard(record)) found.set(cardKey(record), record);
        });
      }
      if (found.size) drawn[language] = [...found.values()];
    }),
  );
  if (template.illustrator !== entry) return; // went back meanwhile
  template.drawn = drawn;
  renderTemplateList();
}

function templateRow(title, meta, onChoose) {
  const row = document.createElement("button");
  row.type = "button";
  row.className = "picker-item template-row";
  const text = document.createElement("span");
  text.className = "picker-name";
  text.textContent = title;
  const info = document.createElement("span");
  info.className = "muted template-meta";
  info.textContent = meta;
  row.append(text, info);
  if (onChoose) row.addEventListener("click", () => chooseTemplate(onChoose));
  return row;
}

function renderTemplateList() {
  const query = $("templateSearch").value.trim().toLocaleLowerCase();
  let rows = [];
  if (template.type === "set") {
    const matches = template.items.filter(
      (set) => !query || [set.name, set.nameEn, set.abbr, set.id].some((value) => (value || "").toLocaleLowerCase().includes(query)),
    );
    rows = matches.slice(0, 80).map((set) =>
      templateRow(
        set.nameEn && set.nameEn !== set.name ? `${set.name} · ${set.nameEn}` : set.name,
        [set.lang.toUpperCase(), set.abbr || set.id, set.official ? `${set.official} cards` : "", set.date ? set.date.slice(0, 4) : ""].filter(Boolean).join(" · "),
        () => makeSetMasterBinder(set),
      ),
    );
  } else if (template.type === "special") {
    // The languages that have this rarity, with how many cards
    const kind = template.special;
    rows = CONFIG.languages
      .filter((language) => kind.cards[language]?.length)
      .map((language) =>
        templateRow(
          LANGUAGE_NAMES[language] || language.toUpperCase(),
          [countLabel(kind.cards[language].length), kind.gaps?.[language]].filter(Boolean).join(" · "),
          () => makeSpecialCollection(kind, language),
        ),
      );
  } else if (template.type === "dex") {
    rows = template.items.map((generation) =>
      templateRow(generation.name, `${generation.region} · #${generation.from}–${generation.to} · ${generation.to - generation.from + 1} Pokémon`, () => makePokedexBinder(generation)),
    );
  } else if (template.type === "illustrator") {
    const entry = template.illustrator;
    if (entry && template.drawn) {
      // Step 2: the language (or all of them), with how many cards in each
      const languages = CONFIG.languages.filter((language) => template.drawn[language]);
      const total = languages.reduce((sum, language) => sum + template.drawn[language].length, 0);
      rows = languages.map((language) =>
        templateRow(LANGUAGE_NAMES[language] || language.toUpperCase(), countLabel(template.drawn[language].length), () =>
          makeIllustratorCollection(entry, [language]),
        ),
      );
      if (languages.length > 1) {
        rows.unshift(templateRow("All languages", `${countLabel(total)} · ${languages.map((language) => language.toUpperCase()).join(" · ")}`, () => makeIllustratorCollection(entry, languages)));
      }
      if (!rows.length) {
        templateStatus(`No cards by ${entry.name} found.`);
        return;
      }
    } else if (!entry) {
      // Step 1: the illustrator
      rows = findIllustrators(query)
        .slice(0, 80)
        .map((entry) => {
          const languages = CONFIG.languages.filter((language) => entry.variants[language]);
          const row = templateRow(entry.name, languages.map((language) => language.toUpperCase()).join(" · "), null);
          row.addEventListener("click", () => chooseTemplateIllustrator(entry));
          return row;
        });
    } else {
      return; // still looking for their cards
    }
  } else if (template.pokemon) {
    // Step 2: the language of all its cards
    const [number, english, japanese] = template.pokemon;
    rows = CONFIG.languages.map((language) =>
      templateRow(LANGUAGE_NAMES[language] || language.toUpperCase(), `${english} cards in ${LANGUAGE_NAMES[language] || language} only`, () =>
        makePokemonMasterSet(number, english, japanese, language),
      ),
    );
  } else {
    const matches = query ? findPokemon(query) : pokemonNames;
    // Step 1: the Pokémon
    rows = matches.slice(0, 60).map((entry) => {
      const [number, english, japanese] = entry;
      const row = templateRow(`#${String(number).padStart(3, "0")} ${english}`, japanese || "", null);
      row.addEventListener("click", () => chooseTemplatePokemon(entry));
      return row;
    });
  }
  $("templateList").replaceChildren(...rows);
  if (!rows.length && !template.busy) templateStatus(query ? "Nothing found." : "");
  else if (!template.busy) templateStatus("");
}

async function chooseTemplate(make) {
  if (template.busy) return;
  template.busy = true;
  $("templateList").querySelectorAll("button").forEach((button) => (button.disabled = true));
  try {
    const binder = await make();
    templateDialog.close();
    if (binder) {
      renderCollection();
      openBinder(binder);
    }
  } catch (error) {
    console.error(error);
    templateStatus(withReason("Couldn't make it.", error));
    $("templateList").querySelectorAll("button").forEach((button) => (button.disabled = false));
  } finally {
    template.busy = false;
  }
}

const newColor = () => DEFAULT_COLORS[binders.length % DEFAULT_COLORS.length];

// Every card of a set, in card number order, in a binder's pockets
async function makeSetMasterBinder(set) {
  templateStatus(`Loading the cards of ${set.name}…`);
  const full = await fetchJson(`${CONFIG.apiBase}/${set.lang}/sets/${encodeURIComponent(set.id)}`);
  const ofSet = (data) =>
    (data.cards || [])
      .map((card) => ({ id: card.id, localId: card.localId, name: card.name, image: card.image, lang: set.lang, setName: data.name || set.name }))
      .sort((a, b) => collator.compare(String(a.localId), String(b.localId)));
  // Its subsets after it (Hidden Fates, then its Shiny Vault)
  const subsets = await Promise.all(
    withSubsets(set.lang, set.id)
      .slice(1)
      .map((id) => fetchJson(`${CONFIG.apiBase}/${set.lang}/sets/${encodeURIComponent(id)}`)),
  );
  const cards = [full, ...subsets].flatMap(ofSet);
  if (!cards.length) throw new Error("This set has no cards yet");
  templateStatus(`Putting ${cards.length} cards into the binder…`);
  const binder = await createBinder({ name: `${full.name || set.name} · ${set.lang.toUpperCase()}`, color: newColor(), icon: "menu_book", kind: "binder", layout: "3x3" });
  await placeInEmptyPockets(binder, cards);
  showToast(`${cards.length} cards: hold one to mark it collected.`);
  return binder;
}

// A pocket for every Pokémon from..to, in Pokédex order
async function makePokedexBinder(generation) {
  await loadPokemonNames().catch(() => {});
  const binder = await createBinder({
    name: generation.from === 1 && generation.to === 1025 ? "National Pokédex" : `Pokédex · ${generation.region}`,
    color: newColor(),
    icon: `pkmn:${generation.from}`,
    kind: "binder",
    layout: "3x3",
  });
  const size = pocketsPerPage(binder);
  const numbers = [];
  for (let number = generation.from; number <= generation.to; number++) numbers.push(number);
  const pages = [];
  for (let start = 0; start < numbers.length; start += size) {
    const page = newPage(size);
    page.wants = Array.from({ length: size }, (_, index) => numbers[start + index] ?? null);
    pages.push(page);
  }
  await saveBinderPages(binder, pages);
  showToast(`${numbers.length} Pokémon: tap a pocket to find a card of it.`);
  return binder;
}

// Every card of one Pokémon (by Pokédex number) in one language
async function makePokemonMasterSet(number, english, japanese, language) {
  const languageName = LANGUAGE_NAMES[language] || language.toUpperCase();
  await loadSets(language);
  templateStatus(`Looking for every ${english} card in ${languageName}…`);
  const urls = [`${CONFIG.apiBase}/${language}/cards?dexId=eq:${number}`];
  // Japanese cards don't all have a Pokédex number: by name too
  if (language === "ja" && japanese) urls.push(`${CONFIG.apiBase}/${language}/cards?name=${encodeURIComponent(japanese)}`);
  const found = new Map();
  for (const url of urls) {
    const list = await fetchList(url).catch(() => []);
    list.forEach((card) => {
      const record = { id: card.id, localId: card.localId, name: card.name, image: card.image, lang: language };
      if (!isPocketCard(record)) found.set(cardKey(record), record);
    });
  }
  if (!found.size) throw new Error(`No ${english} cards in ${languageName}`);
  templateStatus(`Adding ${found.size} cards…`);
  const binder = await createBinder({ name: `${english} master set · ${language.toUpperCase()}`, color: newColor(), icon: `pkmn:${number}`, kind: "collection" });
  await addCards(binder, [...found.values()]);
  showToast(`${found.size} ${english} cards: use + on the ones you have.`);
  return binder;
}

// Every card one illustrator drew, in the chosen languages
async function makeIllustratorCollection(entry, languages) {
  const cards = languages.flatMap((language) => template.drawn?.[language] || []);
  if (!cards.length) throw new Error(`No cards by ${entry.name}`);
  templateStatus(`Adding ${cards.length} cards…`);
  const suffix = languages.length === 1 ? ` · ${languages[0].toUpperCase()}` : "";
  const binder = await createBinder({ name: `${entry.name}${suffix}`, color: newColor(), icon: "palette", kind: "collection" });
  await addCards(binder, cards);
  showToast(`${countLabel(cards.length)} by ${entry.name}: use + on the ones you have.`);
  return binder;
}

$("templateSearch").addEventListener("input", renderTemplateList);
$("templateCancel").addEventListener("click", () => templateDialog.close());

// ---------- A Pokémon as the icon: search by name ----------
// data/pokemon.json (scripts/update-pokemon-names.mjs): [number, English,
// Japanese, German] for every Pokémon; loaded the first time you search.

let pokemonNames = null;
let pokemonNamesRequest = null;
function loadPokemonNames() {
  pokemonNamesRequest ||= fetch("./data/pokemon.json")
    .then((response) => (response.ok ? response.json() : Promise.reject(new Error(`HTTP ${response.status}`))))
    .then((data) => (pokemonNames = data.names || []))
    .catch((error) => {
      pokemonNamesRequest = null; // try again next time
      throw error;
    });
  return pokemonNamesRequest;
}

const POKEMON_RESULTS_MAX = 24;
const foldKana = (text) => text.normalize("NFKC").replace(/[\u3041-\u3096]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0x60));

// Pokémon whose name (any of the 3 languages) starts with or contains what
// was typed, names starting with it first; a number finds that Pokémon
function findPokemon(query) {
  const typed = query.trim();
  if (!typed || !pokemonNames) return [];
  if (/^#?\d{1,4}$/.test(typed)) {
    const id = Number(typed.replace("#", ""));
    return pokemonNames.filter(([number]) => number === id);
  }
  const latin = nameWords(typed).join(" ");
  const kana = foldKana(typed);
  const starts = [];
  const contains = [];
  pokemonNames.forEach((entry) => {
    const [, en, ja, de] = entry;
    const names = [nameWords(en).join(" "), nameWords(de).join(" ")];
    if ((latin && names.some((name) => name.startsWith(latin))) || (ja && ja.startsWith(kana))) starts.push(entry);
    else if ((latin && latin.length >= 3 && names.some((name) => name.includes(latin))) || (ja && kana.length >= 2 && ja.includes(kana))) contains.push(entry);
  });
  return [...starts, ...contains].slice(0, POKEMON_RESULTS_MAX);
}

// Search results: the best matches (up to 3) with all their pictures, one
// per style, ready to tap; more matches below as small chips (tap: its
// pictures too). One Shiny switch for all of them.
const POKEMON_FOCUS_MAX = 3;
let pokemonShiny = false;
let pokemonFocus = null; // a Pokémon tapped among "More": shown first

async function showPokemonResults() {
  const box = $("pokemonIconResults");
  const query = $("pokemonIconSearch").value;
  if (!query.trim()) {
    box.replaceChildren();
    box.hidden = true;
    return;
  }
  box.hidden = false;
  try {
    await loadPokemonNames();
  } catch {
    box.replaceChildren(Object.assign(document.createElement("p"), { className: "muted pokemon-icon-note", textContent: "Could not load the Pokémon list." }));
    return;
  }
  if ($("pokemonIconSearch").value !== query) return; // typed on meanwhile
  let found = findPokemon(query);
  if (!found.length) {
    box.replaceChildren(Object.assign(document.createElement("p"), { className: "muted pokemon-icon-note", textContent: "No Pokémon with that name." }));
    return;
  }
  if (pokemonFocus) {
    const tapped = found.find(([id]) => id === pokemonFocus);
    if (tapped) found = [tapped, ...found.filter((entry) => entry !== tapped)];
  }
  const shown = found.slice(0, POKEMON_FOCUS_MAX);
  const more = found.slice(POKEMON_FOCUS_MAX);

  const shiny = createChip("✦ Shiny", pokemonShiny, () => {
    pokemonShiny = !pokemonShiny;
    // The chosen picture follows
    const chosen = pokemonIconInfo(editor.icon);
    if (chosen) editor.icon = pokemonIconValue({ ...chosen, shiny: pokemonShiny && !POKEMON_STYLES[chosen.style].noShiny });
    showPokemonResults();
  });
  shiny.classList.add("pokemon-shiny");

  const groups = shown.map(([id, en, ja]) => {
    const group = document.createElement("div");
    group.className = "pokemon-group";
    group.appendChild(
      Object.assign(document.createElement("div"), { className: "pokemon-group-name", textContent: `${en}${ja ? ` · ${ja}` : ""}  #${id}` }),
    );
    const row = document.createElement("div");
    row.className = "pokemon-styles";
    Object.entries(POKEMON_STYLES).forEach(([style, { label, noShiny }]) => {
      if (pokemonShiny && noShiny) return; // no shiny pictures in this style
      row.appendChild(pokemonStyleTile(id, style, label));
    });
    group.appendChild(row);
    return group;
  });

  const parts = [shiny, ...groups];
  if (more.length) {
    const list = document.createElement("div");
    list.className = "pokemon-more";
    list.appendChild(Object.assign(document.createElement("div"), { className: "pokemon-group-name", textContent: "More" }));
    more.forEach(([id, en]) => {
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = "pokemon-chip";
      chip.title = `${en} #${id}`;
      chip.append(
        Object.assign(document.createElement("img"), { src: pokemonSprite(id), alt: "", loading: "lazy", draggable: false }),
        Object.assign(document.createElement("span"), { textContent: en }),
      );
      chip.addEventListener("click", () => {
        pokemonFocus = id;
        showPokemonResults();
        // Its pictures (now first) in view, below the pinned cover
        $("pokemonIconSearch").scrollIntoView({ block: "start", behavior: "smooth" });
      });
      list.appendChild(chip);
    });
    parts.push(list);
  }
  box.replaceChildren(...parts);
  refreshEditor();
}

// One picture to choose: this Pokémon in this style (hidden when the style
// has no picture of it)
function pokemonStyleTile(id, style, label) {
  const shinyHere = pokemonShiny && !POKEMON_STYLES[style].noShiny;
  const tile = document.createElement("button");
  tile.type = "button";
  tile.className = `pokemon-tile style-${style}`;
  tile.dataset.value = pokemonIconValue({ id, style, shiny: shinyHere });
  tile.setAttribute("aria-label", `${label}${shinyHere ? ", shiny" : ""}`);
  const image = Object.assign(document.createElement("img"), {
    src: `${POKEMON_SPRITES}/${POKEMON_STYLES[style].path(id, shinyHere)}`,
    alt: "",
    loading: "lazy",
    decoding: "async",
    draggable: false,
  });
  image.onerror = () => (tile.hidden = true);
  // Pixel pictures: a whole number of screen pixels per sprite pixel, so
  // every pixel is the same size (any other size looks uneven)
  if (POKEMON_STYLES[style].pixelated && style === "pixel") {
    const ratio = window.devicePixelRatio || 1;
    const steps = Math.max(1, Math.round((64 * ratio) / 96));
    image.style.width = image.style.height = `${(96 * steps) / ratio}px`;
  }
  tile.append(image, Object.assign(document.createElement("span"), { textContent: label }));
  tile.addEventListener("click", () => {
    editor.icon = tile.dataset.value;
    refreshEditor();
  });
  return tile;
}

let pokemonSearchTimer = null;
$("pokemonIconSearch").addEventListener("input", () => {
  pokemonFocus = null;
  clearTimeout(pokemonSearchTimer);
  pokemonSearchTimer = setTimeout(showPokemonResults, 120);
});
// Enter in the search shouldn't save the form
$("pokemonIconSearch").addEventListener("keydown", (event) => {
  if (event.key === "Enter") event.preventDefault();
});

$("binderForm").addEventListener("submit", async (event) => {
  event.preventDefault();

  const fields = {
    name: binderNameInput.value.trim(),
    color: editor.color,
    icon: editor.icon,
    kind: editor.kind,
    layout: editor.layout,
  };

  if (!fields.name) {
    binderNameInput.focus();
    return;
  }

  const { binder, onSaved } = editor;
  let created = null;

  const ok = await attempt(async () => {
    if (binder) {
      await updateBinder(binder, fields);
    } else {
      created = await createBinder(fields);
    }
  }, "Could not save the binder. Try again.");

  if (!ok) return;

  binderDialog.close();
  if (created && onSaved) await onSaved(created);
  renderCurrentView();
});

deleteBinderButton.addEventListener("click", async () => {
  const { binder } = editor;
  if (!binder) return;

  const count = cardList(binder).length;
  const people = isTomodachi(binder) ? peopleOf(binder).length : 0;
  const inside = [people ? peopleLabel(people) : "", count ? countLabel(count) : ""].filter(Boolean);
  const question = inside.length
    ? `Delete "${binder.name}" and the ${inside.join(" and ")} in it?`
    : `Delete "${binder.name}"?`;

  if (!confirm(question)) return;

  const ok = await attempt(
    () => deleteBinder(binder),
    "Could not delete the binder.",
  );
  if (!ok) return;

  binderDialog.close();
  if (currentView === "binder" || currentView === "tomodachi") {
    showView("collection");
  } else {
    renderCurrentView();
  }
});

// ---------- Person editor (Tomobako) ----------
// A name and a picture. Without a picture the first letter of the name is
// shown instead, on the person's own colour.

const personDialog = $("personDialog");
const personNameInput = $("personName");

const personEditor = {
  group: null, // the Tomobako
  person: null, // null = a new person
  photo: "",
  color: DEFAULT_COLORS[0],
};

function refreshPersonEditor() {
  const preview = { name: personNameInput.value, photo: personEditor.photo, color: personEditor.color };
  $("personPreview").replaceChildren(createPersonAvatar(preview, "large"));
  $("personPhotoRemove").hidden = !personEditor.photo;
  $("personPhotoBadge").textContent = personEditor.photo ? "Change" : "Photo";
}

function openPersonEditor(group, person = null) {
  personEditor.group = group;
  personEditor.person = person;
  personEditor.photo = person?.photo || "";
  // New people get clearly different colours (7 steps apart in the colour list)
  personEditor.color = person?.color || DEFAULT_COLORS[(peopleOf(group).length * 7) % DEFAULT_COLORS.length];

  $("personDialogTitle").textContent = person ? "Edit person" : "New person";
  personNameInput.value = person?.name || "";
  $("deletePerson").hidden = !person;

  refreshPersonEditor();
  personDialog.showModal();
}

personNameInput.addEventListener("input", refreshPersonEditor);
$("personPhotoButton").addEventListener("click", () => $("personPhotoInput").click());
$("personPhotoInput").addEventListener("change", () => {
  const file = $("personPhotoInput").files?.[0];
  $("personPhotoInput").value = ""; // lets the same file be picked again
  if (!file) return;

  // Same crop dialog as the profile picture, saved small inside the person
  openCropper(file, {
    size: PERSON_PHOTO_SIZE,
    onSave: (blob) => {
      const reader = new FileReader();
      reader.onload = () => {
        personEditor.photo = String(reader.result);
        refreshPersonEditor();
      };
      reader.onerror = () => showToast("Could not read that picture.");
      reader.readAsDataURL(blob);
    },
  });
});
$("personPhotoRemove").addEventListener("click", () => {
  personEditor.photo = "";
  refreshPersonEditor();
});
$("cancelPerson").addEventListener("click", () => personDialog.close());

$("personForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const name = personNameInput.value.trim();
  if (!name) {
    personNameInput.focus();
    return;
  }

  const { group, person, photo, color } = personEditor;
  const ok = await attempt(
    () =>
      person
        ? updatePerson(person, { name, photo })
        : createBinder({ kind: "person", name, color, group: group.id, photo }),
    "Could not save the person. Try again.",
  );
  if (!ok) return;

  personDialog.close();
  renderCurrentView();
});

$("deletePerson").addEventListener("click", async () => {
  const { person } = personEditor;
  if (!person) return;

  const count = Object.keys(person.cards).length;
  const question = count
    ? `Remove ${person.name} and the ${countLabel(count)} meant for them?`
    : `Remove ${person.name}?`;
  if (!confirm(question)) return;

  const ok = await attempt(() => deleteBinder(person), "Could not remove the person.");
  if (!ok) return;

  personDialog.close();
  if (currentView === "binder") showView("tomodachi");
  else renderCurrentView();
});

// ---------- Profile ----------

const avatarButton = $("avatarButton");
const avatarInput = $("avatarInput");
const usernameForm = $("usernameForm");
const usernameInput = $("usernameInput");
const signInForm = $("signInForm");
const authMessage = $("authMessage");

function renderAvatar(image, placeholder) {
  const url = profile?.avatar_url;
  image.hidden = !url;
  placeholder.hidden = Boolean(url);
  if (url && image.src !== url) image.src = url;
}

function renderProfile() {
  renderAvatar($("avatarImage"), $("avatarPlaceholder"));
  $("avatarEditBadge").hidden = !user;

  $("profileName").textContent = user
    ? profile?.username || user.email?.split("@")[0] || "Trainer"
    : "Guest";

  $("profileEmail").textContent = user ? user.email || "" : "Not logged in";

  $("signOutButton").hidden = !user;

  // Waiting for approval / not approved
  const note = $("memberNote");
  note.hidden = !user || memberStatus === "approved";
  note.textContent =
    memberStatus === "rejected"
      ? "This account wasn't approved. Your binders stay saved on this device."
      : "Your account is waiting for approval. Until then your binders are saved on this device, and they move into your account once it's approved.";

  // Admins: the sign-ups to approve
  $("openSignups").hidden = !isAdmin;
  if (isAdmin && typeof refreshSignupCount === "function") refreshSignupCount(); // social.js
  recheckAdmin();
}

// Being made an admin (or not any more) shows without logging in again:
// checked when Profile opens, at most every 20 seconds
let adminCheckedAt = 0;
async function recheckAdmin() {
  if (!cloud() || Date.now() - adminCheckedAt < 20000) return;
  adminCheckedAt = Date.now();
  const admin = await loadIsAdmin();
  if (admin === isAdmin) return;
  isAdmin = admin;
  if (currentView === "profile") renderProfile();
  if (currentView === "stores") renderStores(); // stores.js: the admin buttons
}

function renderSettings() {
  renderBrowserChoices();
  if (typeof renderMapRadiusSetting === "function") renderMapRadiusSetting(); // stores.js
  usernameForm.hidden = !user;
  $("passwordForm").hidden = !user;
  $("settingsMessage").hidden = Boolean(user);

  if (user && document.activeElement !== usernameInput) {
    usernameInput.value = profile?.username || "";
  }
}

// Logged out: the log in / sign up screen covers everything
function renderAuthGate() {
  const locked = accountsRequired && !user;
  document.body.classList.toggle("locked", locked);
  $("authGate").hidden = !locked;
  if (!locked) authMode = "login";

  const ready = locked && authChecked && Boolean(sb);
  signInForm.hidden = !ready || authMode !== "login";
  $("resetForm").hidden = !ready || authMode !== "reset";

  if (locked && authChecked && !sb) {
    authMessage.textContent = "Could not load the login. Check your connection and reload traq.";
  }
}

function setAuthMode(mode) {
  authMode = mode;
  setAuthMessage("");
  renderAuthGate();
  (mode === "reset" ? $("resetEmail") : $("emailInput")).focus();
}

// Small profile picture at the top right
function renderHeadAvatar() {
  renderAvatar($("headAvatar"), $("headAvatarIcon"));
}

function setAuthMessage(text) {
  authMessage.textContent = text;
  authMessage.dataset.sticky = text ? "true" : "false";
}

function buildOauthButtons() {
  const holder = $("oauthButtons");
  if (!sb) return;

  CONFIG.oauthProviders.forEach((provider) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "secondary-button";
    button.textContent = `Continue with ${provider[0].toUpperCase()}${provider.slice(1)}`;
    button.addEventListener("click", async () => {
      const { error } = await sb.auth.signInWithOAuth({
        provider,
        options: { redirectTo: appUrl() },
      });
      if (error) setAuthMessage(error.message);
    });
    holder.appendChild(button);
  });
}

const appUrl = () => location.href.split("#")[0].split("?")[0];

async function withBusy(form, action) {
  const buttons = form.querySelectorAll("button");
  buttons.forEach((button) => (button.disabled = true));
  try {
    await action();
  } finally {
    buttons.forEach((button) => (button.disabled = false));
  }
}

signInForm.addEventListener("submit", (event) => {
  event.preventDefault();

  withBusy(signInForm, async () => {
    setAuthMessage("Logging in...");

    const { error } = await sb.auth.signInWithPassword({
      email: $("emailInput").value.trim(),
      password: $("passwordInput").value,
    });

    setAuthMessage(error ? error.message : "");
    if (!error) $("passwordInput").value = "";
  });
});

// ---------- Password ----------

// "Forgot password?" on the login screen: the reset form instead of the login
$("forgotButton").addEventListener("click", () => {
  $("resetEmail").value = $("emailInput").value.trim();
  setAuthMode("reset");
});

$("resetBack").addEventListener("click", () => {
  $("emailInput").value ||= $("resetEmail").value.trim();
  setAuthMode("login");
});

$("resetForm").addEventListener("submit", (event) => {
  event.preventDefault();
  const form = event.currentTarget;

  withBusy(form, async () => {
    const { error } = await sb.auth.resetPasswordForEmail($("resetEmail").value.trim(), {
      redirectTo: appUrl(), // the link opens traq, which then asks for a new password
    });

    setAuthMessage(
      error
        ? withReason("Could not send the email.", error)
        : "Check your email for a link to choose a new password.",
    );
  });
});

$("passwordForm").addEventListener("submit", (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const password = $("newPassword").value;

  if (password !== $("newPassword2").value) {
    showToast("The two passwords are not the same.");
    return;
  }

  withBusy(form, async () => {
    const { error } = await sb.auth.updateUser({ password });

    if (error) {
      showToast(withReason("Could not change the password.", error));
    } else {
      form.reset();
      showToast("Password changed.");
    }
  });
});

$("signUpButton").addEventListener("click", () => {
  if (!signInForm.reportValidity()) return;

  withBusy(signInForm, async () => {
    setAuthMessage("Creating account...");

    const { data, error } = await sb.auth.signUp({
      email: $("emailInput").value.trim(),
      password: $("passwordInput").value,
      options: { emailRedirectTo: appUrl() },
    });

    if (error) {
      setAuthMessage(error.message);
    } else if (!data.session) {
      setAuthMessage(
        "Check your email and tap the link to finish creating your account. New accounts are approved by hand before they can sync.",
      );
    } else {
      setAuthMessage("");
    }
  });
});

// ---------- Real card size ----------
// A Pokémon card is 63 × 88 mm. Browsers don't know how big a screen really
// is (CSS "mm" are only right on a normal desktop monitor), so traq guesses
// the screen's pixels per millimetre and you can set it exactly in Settings.
// --px-per-mm is used by the card details picture.

const SIZE_KEY = "pxPerMmV1";
const CARD_MM = { width: 63, height: 88 };

function guessPxPerMm() {
  const phone = window.matchMedia("(pointer: coarse)").matches && Math.min(screen.width, screen.height) <= 500;
  if (phone) return Math.min(screen.width, screen.height) / 66; // phone screens are ~62–70 mm wide
  const tablet = window.matchMedia("(pointer: coarse)").matches;
  if (tablet) return 5.2;
  return 96 / 25.4; // desktop: CSS millimetres
}

function pxPerMm() {
  const saved = Number(storageGet(SIZE_KEY));
  return saved > 0 ? saved : guessPxPerMm();
}

function applyCardSize() {
  const value = pxPerMm();
  document.documentElement.style.setProperty("--px-per-mm", String(value));
  $("sizeSlider").value = String(value);
}

$("sizeSlider").addEventListener("input", () => {
  storageSet(SIZE_KEY, $("sizeSlider").value);
  applyCardSize();
});

$("sizeReset").addEventListener("click", () => {
  try {
    storageRemove(SIZE_KEY);
  } catch {
    // ignore
  }
  applyCardSize();
});

applyCardSize();

// ---------- Always the newest version ----------
// GitHub Pages lets phones keep index.html for 10 minutes, and an iPhone
// home-screen app usually just resumes the page it had. So the old app.js /
// style.css (named by their ?v= number in index.html) kept running after a
// release. On start and whenever the app comes back to the screen, index.html
// is checked with the server ("no-cache"): unchanged = a tiny "304 Not
// Modified" answer (no download); changed = the new file, which also replaces
// the cached copy. When its ?v= number differs from the running one, the page
// reloads once.

const RUNNING_VERSION = new URL(document.currentScript?.src || location.href).searchParams.get("v") || "";
const UPDATE_TRY_KEY = "updateTriedV1"; // the version a reload was already tried for
let updateCheck = null;

// Not in the middle of something (a dialog, typing, measuring a scan)
const safeToReload = () =>
  !document.querySelector("dialog[open]") &&
  !document.activeElement?.matches?.("input, textarea") &&
  !scan.busy;

function checkForUpdate() {
  if (!RUNNING_VERSION || updateCheck) return;

  updateCheck = fetch(location.pathname, { cache: "no-cache" })
    .then((response) => (response.ok ? response.text() : ""))
    .then((html) => {
      const latest = html.match(/app\.js\?v=([^"'&]+)/)?.[1];
      if (!latest || latest === RUNNING_VERSION) {
        sessionStorage.removeItem(UPDATE_TRY_KEY);
        return;
      }
      // Once per new version, so a slow CDN can't cause a reload loop
      if (sessionStorage.getItem(UPDATE_TRY_KEY) === latest) return;
      if (!safeToReload()) return; // next time the app comes back
      sessionStorage.setItem(UPDATE_TRY_KEY, latest);
      location.reload();
    })
    .catch(() => {}) // offline: keep the version you have
    .finally(() => {
      updateCheck = null;
    });
}

document.addEventListener("visibilitychange", () => {
  if (!document.hidden) checkForUpdate();
});
window.addEventListener("pageshow", (event) => {
  if (event.persisted) checkForUpdate(); // restored from the back/forward cache
});

// ---------- Version (latest commit on GitHub) ----------

const VERSION_KEY = "appVersion";

async function showVersion() {
  const label = $("appVersion");

  // The version this copy of the app is: its file names say it (app.js?v=0.00.055,
  // set by scripts/release.ps1). Other commits in between don't count.
  if (/^\d+\.\d+\.\d+$/.test(RUNNING_VERSION)) {
    label.textContent = `v${RUNNING_VERSION}`;
    return;
  }

  // Without it (e.g. opened from the files directly): the newest release on GitHub
  label.textContent = storageGet(VERSION_KEY) || "…"; // last known, while loading
  try {
    const commits = await fetchJson(
      `https://api.github.com/repos/${CONFIG.githubRepo}/commits?sha=${CONFIG.githubBranch}&per_page=30`,
    );
    // The newest commit named like a version ("v0.00.005")
    const version = commits
      .map((commit) => commit.commit?.message?.split("\n")[0].trim())
      .find((message) => /^v\d+\.\d+\.\d+$/.test(message || ""));

    if (version) {
      label.textContent = version;
      storageSet(VERSION_KEY, version);
    }
  } catch (error) {
    console.error("Could not load the version:", error);
    if (label.textContent === "…") label.textContent = "Unknown";
  }
}

$("signOutButton").addEventListener("click", async () => {
  const { error } = await sb.auth.signOut();
  if (error) showToast(error.message);
});

usernameForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const username = usernameInput.value.trim();

  withBusy(usernameForm, async () => {
    try {
      await saveProfile({ username });
      showToast("Username saved.");
      renderSettings();
    } catch (error) {
      console.error(error);
      // 23505 = unique constraint: someone else has this name
      showToast(
        error.code === "23505"
          ? "That username is taken."
          : withReason("Could not save the username.", error),
      );
    }
  });
});

avatarButton.addEventListener("click", () => {
  if (!user) {
    showToast("Log in to add a profile picture.");
    return;
  }
  avatarInput.click();
});

avatarInput.addEventListener("change", () => {
  const file = avatarInput.files?.[0];
  avatarInput.value = ""; // lets the same file be picked again
  if (file) openCropper(file);
});

async function saveAvatar(blob) {
  avatarButton.classList.add("busy");
  const ok = await attempt(
    () => uploadAvatar(blob),
    "Could not upload the picture.",
  );
  avatarButton.classList.remove("busy");

  if (ok) {
    renderProfile();
    renderHeadAvatar();
  }
}

// ---------- Crop dialog ----------
// The photo sits behind a square window with a round mask. It can be moved
// (drag) and zoomed (pinch, slider, mouse wheel); it always covers the window.

const cropDialog = $("cropDialog");
const cropArea = $("cropArea");
const cropImage = $("cropImage");
const cropZoom = $("cropZoom");

const AVATAR_SIZE = 384; // px of the saved profile picture
const PERSON_PHOTO_SIZE = 192; // px of a person's picture (kept inside the person)

const crop = {
  url: "",
  size: 0, // window size in CSS px
  base: 1, // scale at which the photo just covers the window (zoom 1)
  zoom: 1,
  x: 0, // photo position (top-left) inside the window
  y: 0,
  pointers: new Map(),
  pinch: null, // { distance, zoom } at the start of a pinch
  target: {}, // { size, onSave(blob) }: the profile picture when empty
};

const cropScale = () => crop.base * crop.zoom;

// Keep the photo covering the whole window
function clampCrop() {
  const scale = cropScale();
  const width = cropImage.naturalWidth * scale;
  const height = cropImage.naturalHeight * scale;

  crop.x = Math.min(0, Math.max(crop.size - width, crop.x));
  crop.y = Math.min(0, Math.max(crop.size - height, crop.y));
}

function drawCrop() {
  clampCrop();
  cropImage.style.transform = `translate(${crop.x}px, ${crop.y}px) scale(${cropScale()})`;
  cropZoom.value = String(crop.zoom);
}

// Zoom while keeping the point (px, py) of the window in place
function zoomCropTo(zoom, px = crop.size / 2, py = crop.size / 2) {
  const before = cropScale();
  crop.zoom = Math.min(4, Math.max(1, zoom));
  const ratio = cropScale() / before;

  crop.x = px - (px - crop.x) * ratio;
  crop.y = py - (py - crop.y) * ratio;
  drawCrop();
}

// target: { size, onSave(blob) } for other pictures than the profile picture
function openCropper(file, target = {}) {
  crop.target = target;
  if (crop.url) URL.revokeObjectURL(crop.url);
  crop.url = URL.createObjectURL(file);

  cropImage.onload = () => {
    cropDialog.showModal();

    crop.size = cropArea.clientWidth;
    crop.base =
      crop.size / Math.min(cropImage.naturalWidth, cropImage.naturalHeight);
    crop.zoom = 1;

    // Start centred
    crop.x = (crop.size - cropImage.naturalWidth * crop.base) / 2;
    crop.y = (crop.size - cropImage.naturalHeight * crop.base) / 2;
    drawCrop();
  };

  cropImage.onerror = () => showToast("Could not open that picture.");
  cropImage.src = crop.url;
}

function cropPoint(event) {
  const box = cropArea.getBoundingClientRect();
  return { x: event.clientX - box.left, y: event.clientY - box.top };
}

cropArea.addEventListener("pointerdown", (event) => {
  cropArea.setPointerCapture(event.pointerId);
  crop.pointers.set(event.pointerId, cropPoint(event));
  crop.pinch = null;
});

cropArea.addEventListener("pointermove", (event) => {
  const last = crop.pointers.get(event.pointerId);
  if (!last) return;

  const point = cropPoint(event);
  crop.pointers.set(event.pointerId, point);

  if (crop.pointers.size === 1) {
    crop.x += point.x - last.x;
    crop.y += point.y - last.y;
    drawCrop();
    return;
  }

  // Two fingers: pinch to zoom around the middle of them
  const [a, b] = [...crop.pointers.values()];
  const distance = Math.hypot(a.x - b.x, a.y - b.y);

  if (!crop.pinch) {
    crop.pinch = { distance, zoom: crop.zoom };
    return;
  }

  zoomCropTo(
    crop.pinch.zoom * (distance / crop.pinch.distance),
    (a.x + b.x) / 2,
    (a.y + b.y) / 2,
  );
});

const endCropPointer = (event) => {
  crop.pointers.delete(event.pointerId);
  crop.pinch = null;
};

cropArea.addEventListener("pointerup", endCropPointer);
cropArea.addEventListener("pointercancel", endCropPointer);

cropArea.addEventListener(
  "wheel",
  (event) => {
    event.preventDefault();
    const point = cropPoint(event);
    zoomCropTo(crop.zoom * Math.exp(-event.deltaY / 400), point.x, point.y);
  },
  { passive: false },
);

cropZoom.addEventListener("input", () => zoomCropTo(Number(cropZoom.value)));

$("cropCancel").addEventListener("click", () => cropDialog.close());

cropDialog.addEventListener("close", () => {
  crop.pointers.clear();
  cropImage.removeAttribute("src");
  if (crop.url) URL.revokeObjectURL(crop.url);
  crop.url = "";
});

$("cropSave").addEventListener("click", () => {
  // The part of the photo inside the window, in photo pixels
  const scale = cropScale();
  const { size = AVATAR_SIZE, onSave = saveAvatar } = crop.target;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;

  canvas
    .getContext("2d")
    .drawImage(
      cropImage,
      -crop.x / scale,
      -crop.y / scale,
      crop.size / scale,
      crop.size / scale,
      0,
      0,
      size,
      size,
    );

  canvas.toBlob(
    (blob) => {
      cropDialog.close();
      if (blob) {
        onSave(blob);
      } else {
        showToast("Could not read that picture.");
      }
    },
    "image/jpeg",
    0.85,
  );
});

// ---------- Logging in / out ----------

let authVersion = 0;

async function setUser(newUser) {
  const changed = (newUser?.id || null) !== (user?.id || null);
  user = newUser;
  renderAuthGate();

  if (!changed) {
    renderProfile();
    return;
  }

  const version = ++authVersion;

  memberStatus = null;
  isAdmin = false;

  if (user) {
    try {
      memberStatus = await loadMemberStatus();
    } catch (error) {
      console.error(error);
      memberStatus = "pending"; // can't tell: keep everything on this device
    }
    if (version !== authVersion) return;
  }

  if (user && memberStatus !== "approved") {
    // Waiting for approval (or not approved): like a guest, on this device
    binders = loadLocalBinders();
    try {
      profile = await loadProfile();
    } catch {
      profile = { username: "", avatar_url: "", showcase: [] };
    }
    if (version !== authVersion) return;
  } else if (user) {
    // Guest binders on this device move into the account
    const guest = loadLocalBinders();

    try {
      if (guest.length) {
        await uploadBinders(guest);
        storageSet(BINDERS_KEY, "[]");
      }

      const [loadedBinders, loadedProfile, admin] = await Promise.all([
        loadCloudBinders(),
        loadProfile(),
        loadIsAdmin(),
      ]);

      if (version !== authVersion) return;
      binders = loadedBinders;
      profile = loadedProfile;
      isAdmin = admin;
    } catch (error) {
      console.error(error);
      if (version !== authVersion) return;
      binders = [];
      profile = { username: "", avatar_url: "", showcase: [] };
      showToast("Could not load your account data. Check your connection.");
    }
  } else {
    profile = null;
    binders = loadLocalBinders();
  }

  setAuthMessage("");
  if (typeof resetSocial === "function") resetSocial(); // social.js: friends etc. are loaded again for the new account
  renderHeadAvatar();
  refreshSearchCards();
  renderCurrentView();

  // Filters saved from last time: their cards, now that someone is logged in
  if (user && !searchData.results.length && currentSearchSource().active) runSearch();
}

// Waiting for approval: checked again whenever the app comes back, so an
// approved account switches over without logging in again
async function recheckMemberStatus() {
  if (!sb || !user || memberStatus === "approved") return;
  try {
    const status = await loadMemberStatus();
    if (status === memberStatus) return;
    if (status === "approved") {
      const current = user;
      user = null; // setUser treats it as a new login: moves this device's binders in
      await setUser(current);
      showToast("Your account is approved. Welcome!");
    } else {
      memberStatus = status;
      renderCurrentView();
    }
  } catch (error) {
    console.error(error);
  }
}

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") recheckMemberStatus();
});

// ---------- Scan: take a picture of a card ----------
// The camera fills a frame with a card-shaped outline; the shutter keeps
// what's inside the outline (plus a margin, so the card's edges are in the
// picture). The picture then goes to scans.js, which measures the centering
// and opens the report. Without camera access (or a browser that can't show
// the camera on the page) the phone's own camera app is used.
//
// The camera is switched fully off (no camera-in-use indicator) when you
// leave Scan, take a picture or the app goes to the background. It's only
// asked for when you open Scan or tap a button there (Start camera, Retake),
// never by itself. (Home-screen apps on iPhones ask for access each time.)

let scanVideo = $("scanVideo"); // replaced by a fresh one for each camera start (see freshScanVideo)

// iPhones reuse the old picture size when a video element gets a second camera
// stream: the camera then showed as a narrow box inside a solid frame instead
// of filling it. A new element each time avoids that.
function freshScanVideo() {
  const video = scanVideo.cloneNode(false);
  video.removeAttribute("src");
  video.muted = true;
  video.playsInline = true;
  video.autoplay = true;
  scanVideo.replaceWith(video);
  scanVideo = video;
}
const scan = {
  stream: null,
  torch: false, // flashlight on
  torchSupported: false, // the camera has a flashlight the browser can switch
  starting: null, // the camera request while it runs
  busy: false, // measuring a picture
  shooting: false, // taking the frames of a photo
  waiting: false, // shutter pressed: the photo is taken once the card is found for sure
  target: null, // { reportId, side }: the picture is for an existing report (scans.js)
  identify: false, // opened from Search: which card is it? (identify.js)
};

function setScanState({ live = false, message = "", fallback = false, start = false }) {
  scanVideo.hidden = !live;
  $("scanMessage").textContent = message;
  $("scanMessage").hidden = !message;
  $("scanShutter").hidden = !live || scan.busy;
  $("scanFileButton").hidden = !fallback;
  $("scanStart").hidden = !start;
  $("scanUploadButton").hidden = scan.busy;
  $("scanTorch").hidden = !live || !scan.torchSupported;
  $("scanTorch").setAttribute("aria-pressed", String(scan.torch));
  showLevel();
  if (live && !scan.busy) startLiveOutline();
  else stopLiveOutline();
}

// Flashlight: only where the browser can switch it (most Android phones;
// on iPhones Safari doesn't offer it to websites, so the button stays hidden)
function detectTorch() {
  const track = scan.stream?.getVideoTracks()[0];
  scan.torchSupported = Boolean(track?.getCapabilities?.().torch);
  if (scan.stream) setScanState({ live: true });
}

async function setTorch(on) {
  const track = scan.stream?.getVideoTracks()[0];
  if (!track) return;
  try {
    await track.applyConstraints({ advanced: [{ torch: on }] });
    scan.torch = on;
  } catch (error) {
    console.error("Flashlight:", error);
    if (on) showToast("Could not switch the flashlight.");
  }
  $("scanTorch").setAttribute("aria-pressed", String(scan.torch));
}

// Shows Scan as it is, without asking for the camera
function renderScan() {
  loadOpenCV(); // scans.js: starts downloading the card finder while the card is lined up
  const back = scan.target?.side === "back";
  $("scanTitle").textContent = scan.identify
    ? "Scan a card"
    : back ? "Scan the back" : scan.target ? "Scan the front" : "Scan";
  $("scanNote").textContent = scan.identify
    ? "Line the card up with the outline, in good light without glare, and take a picture (or upload one). traq reads its name and number and shows which card it is."
    : "Line the card up with the outline, straight from above on a dark background, and take a picture (or upload one). traq then measures its centering.";
  $("scanBack").setAttribute("aria-label", scan.identify ? "Back to search" : "Back to your scans");
  if (scan.stream) setScanState({ live: true });
  else if (!scan.starting) setScanState({ message: "The camera is off.", start: true });
}

// ---------- Spirit level ----------
// Taken straight from above, the card isn't stretched into a trapezoid, so
// its borders measure true. The phone's tilt sensor shows how far from flat
// it is: the dot moves to the higher side (like a bubble), green within
// LEVEL_OK degrees. iPhones ask for permission first, which Safari allows only
// right after a tap: opening Scan is one; if that's not enough, a
// "Show level" button asks.

const LEVEL_OK = 0.1; // degrees: level
const LEVEL_CLOSE = 0.5; // degrees: nearly
const LEVEL_DOT_PX_PER_DEGREE = 20; // tenths of a degree show clearly
const LEVEL_DOT_MAX = 24; // px from the middle: the edge of the ring

const level = { on: false, beta: null, gamma: null };

function onDeviceTilt(event) {
  if (event.beta === null || event.gamma === null) return; // no sensor (most computers)
  // Smoothed, so the dot doesn't shake with the hand
  const k = level.beta === null ? 1 : 0.12;
  level.beta = level.beta === null ? event.beta : level.beta + (event.beta - level.beta) * k;
  level.gamma = level.gamma === null ? event.gamma : level.gamma + (event.gamma - level.gamma) * k;
  showLevel();
}

function showLevel() {
  const visible = level.on && level.beta !== null && Boolean(scan.stream) && !scan.busy;
  $("scanLevel").hidden = !visible;
  $("scanLevelText").hidden = !visible;
  if (!visible) {
    $("scanFrame").classList.remove("is-level");
    return;
  }
  // Up (beta: top raised) and right (gamma: right side lowered) on the
  // phone, turned to the screen when it's held sideways
  const angle = ((screen.orientation?.angle ?? window.orientation ?? 0) * Math.PI) / 180;
  const x0 = -level.gamma;
  const y0 = -level.beta;
  const x = x0 * Math.cos(angle) + y0 * Math.sin(angle);
  const y = -x0 * Math.sin(angle) + y0 * Math.cos(angle);
  const tilt = Math.hypot(level.beta, level.gamma);
  const scale = Math.min(LEVEL_DOT_PX_PER_DEGREE, LEVEL_DOT_MAX / Math.max(tilt, 0.001));
  $("scanLevelDot").style.transform = `translate(${(x * scale).toFixed(1)}px, ${(y * scale).toFixed(1)}px)`;
  const state = tilt <= LEVEL_OK ? "level" : tilt <= LEVEL_CLOSE ? "close" : "off";
  $("scanLevel").classList.toggle("is-level", state === "level");
  $("scanLevel").classList.toggle("is-close", state === "close");
  $("scanFrame").classList.toggle("is-level", state === "level");
  $("scanLevelText").classList.toggle("is-level", state === "level");
  // Upside down (screen facing the table) doesn't count as level
  const text = Math.abs(level.beta) > 90 ? "Hold the phone screen up" : state === "level" ? "Level" : `Tilted ${tilt < 10 ? tilt.toFixed(1) : Math.round(tilt)}°`;
  if ($("scanLevelText").textContent !== text) $("scanLevelText").textContent = text;
}

// Starts the level; call it straight from a tap (iPhones ask for permission)
function startLevel() {
  if (level.on || !("DeviceOrientationEvent" in window)) return;
  const listen = () => {
    level.on = true;
    $("scanLevelAsk").hidden = true;
    window.addEventListener("deviceorientation", onDeviceTilt);
  };
  if (typeof DeviceOrientationEvent.requestPermission !== "function") return listen();
  DeviceOrientationEvent.requestPermission()
    .then((answer) => {
      if (answer === "granted") listen();
      else $("scanLevelAsk").hidden = true; // said no: don't keep asking
    })
    .catch(() => {
      // Not right after a tap: a button to ask with
      if (currentView === "scan") $("scanLevelAsk").hidden = false;
    });
}

function stopLevel() {
  level.on = false;
  level.beta = null;
  level.gamma = null;
  window.removeEventListener("deviceorientation", onDeviceTilt);
  $("scanLevelAsk").hidden = true;
  showLevel();
}

$("scanLevelAsk").addEventListener("click", startLevel);

// Switches the camera on (asks for access if needed)
async function startScan() {
  startLevel(); // first, while it's still part of the tap that opened Scan
  if (scan.stream) {
    setScanState({ live: true });
    return;
  }
  if (!navigator.mediaDevices?.getUserMedia) {
    setScanState({ message: "This browser can't show the camera here. Take a photo instead.", fallback: true });
    return;
  }
  if (scan.starting) return;

  setScanState({ message: "Starting the camera…" });
  scan.starting = navigator.mediaDevices.getUserMedia({
    video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1080 } },
    audio: false,
  });

  try {
    const stream = await scan.starting;
    // Left Scan (or picked a picture another way) while the camera was starting
    if (currentView !== "scan" || document.hidden || scan.busy) {
      stream.getTracks().forEach((track) => track.stop());
      return;
    }
    scan.stream = stream;
    freshScanVideo();
    scanVideo.srcObject = stream;
    await scanVideo.play().catch(() => {});
    setScanState({ live: true });
    // Some phones tell about the flashlight only once the picture runs
    detectTorch();
    setTimeout(detectTorch, 600);
  } catch (error) {
    console.error("Camera:", error);
    const denied = error?.name === "NotAllowedError";
    setScanState({
      message: denied
        ? "traq isn't allowed to use the camera. Tap Start camera to be asked again, or take a photo instead."
        : "Could not start the camera. Try again, or take a photo instead.",
      fallback: true,
      start: true,
    });
  } finally {
    scan.starting = null;
  }
}

// Camera fully off (the next start asks for it again)
function stopCamera() {
  scan.stream?.getTracks().forEach((track) => track.stop()); // also turns the flashlight off
  scan.stream = null;
  scan.torch = false;
  scanVideo.srcObject = null;
  stopLevel();
  stopLiveOutline();
}

// A picture (camera or upload): camera off, measure it, open the report.
// fromCamera: taken with the outline, so the card is about where it was.
async function useScanPicture(blob, fromCamera = false) {
  if (scan.busy) return;
  scan.busy = true;
  stopCamera();
  const identify = scan.identify;
  setScanState({ message: identify ? "Finding the card…" : "Measuring the centering…" });
  try {
    if (identify) await handleIdentifyImage(blob, fromCamera); // identify.js
    else {
      await handleScanImage(blob, scan.target, fromCamera); // scans.js
      scan.target = null;
    }
  } catch (error) {
    console.error("Scan:", error);
    showToast(withReason(identify ? "Could not recognise that card." : "Could not measure that picture.", error));
    renderScan();
  } finally {
    scan.busy = false;
  }
}

// How much picture to keep around the outline, so the card's own edges
// (where its centering is measured from) are in it even if it sits a bit off
const SCAN_MARGIN = 0.15;

// The part of the camera picture that shows in the stage (the video covers
// it: object-fit: cover), in video pixels, and how to go from one to the other
function visibleVideo() {
  const { videoWidth, videoHeight } = scanVideo;
  const stage = $("scanStage").getBoundingClientRect();
  const scale = Math.max(stage.width / videoWidth, stage.height / videoHeight);
  const offsetX = (stage.width - videoWidth * scale) / 2;
  const offsetY = (stage.height - videoHeight * scale) / 2;
  // A stage rectangle (screen px) in video pixels, kept inside the video
  const toVideo = (left, top, right, bottom) => {
    const sx = Math.max(0, (left - stage.left - offsetX) / scale);
    const sy = Math.max(0, (top - stage.top - offsetY) / scale);
    return {
      sx,
      sy,
      sw: Math.min(videoWidth - sx, (right - left) / scale),
      sh: Math.min(videoHeight - sy, (bottom - top) / scale),
    };
  };
  return { stage, toVideo };
}

// ---------- Live outline ----------
// While the camera runs, the card is looked for in the picture a few times a
// second (OpenCV, see openCvOutline in scans.js) and its outline drawn over
// it: white while it moves, green once it holds still on the card. So you
// see before taking the photo whether its corners are found.

const LIVE_SIZE = 480; // px, longer side of the picture looked at
const LIVE_PAUSE_MS = 100; // between two looks
const LIVE_STEADY = 0.012; // corners moving less than this (share of the stage's width): holding still
const LIVE_LOCK = 3; // looks in a row holding still: green
const LIVE_MISSES = 3; // looks without the card before the outline goes
const LIVE_SHOOT = 4; // looks in a row holding still before a waiting shutter takes the photo
const liveOutline = { on: false, timer: 0, corners: null, steady: 0, misses: 0 };

function startLiveOutline() {
  if (liveOutline.on) return;
  liveOutline.on = true;
  liveOutline.corners = null;
  liveOutline.steady = liveOutline.misses = 0;
  liveOutline.timer = setTimeout(liveOutlineTick, LIVE_PAUSE_MS);
}

function stopLiveOutline() {
  setShutterWaiting(false);
  liveOutline.on = false;
  clearTimeout(liveOutline.timer);
  liveOutline.corners = null;
  $("scanOutline").toggleAttribute("hidden", true);
}

function liveOutlineTick() {
  if (!liveOutline.on) return;
  try {
    findLiveOutline();
  } catch (error) {
    console.error("Live outline:", error);
  }
  liveOutline.timer = setTimeout(liveOutlineTick, LIVE_PAUSE_MS);
}

function findLiveOutline() {
  if (!window.cv?.Mat || !scanVideo.videoWidth || scanVideo.hidden) return;
  const { stage, toVideo } = visibleVideo();
  const { sx, sy, sw, sh } = toVideo(stage.left, stage.top, stage.right, stage.bottom);
  const k = Math.min(1, LIVE_SIZE / Math.max(sw, sh));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(sw * k);
  canvas.height = Math.round(sh * k);
  canvas.getContext("2d").drawImage(scanVideo, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);

  const outline = openCvOutline(canvas); // scans.js
  const found = outline && outlineCorners(canvas, outline);
  if (!found) {
    liveOutline.steady = 0;
    if (++liveOutline.misses >= LIVE_MISSES) {
      liveOutline.corners = null;
      $("scanOutline").toggleAttribute("hidden", true);
    }
    return;
  }
  // In stage pixels (the canvas shows exactly the stage)
  const corners = found.map(([x, y]) => [(x / canvas.width) * stage.width, (y / canvas.height) * stage.height]);
  const before = liveOutline.corners;
  const moved = before ? Math.max(...corners.map(([x, y], i) => Math.hypot(x - before[i][0], y - before[i][1]))) : Infinity;
  liveOutline.steady = moved < LIVE_STEADY * stage.width ? liveOutline.steady + 1 : 0;
  liveOutline.misses = 0;
  liveOutline.corners = corners;

  const svg = $("scanOutline");
  svg.setAttribute("viewBox", `0 0 ${stage.width} ${stage.height}`);
  svg.querySelector("polygon").setAttribute("points", corners.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" "));
  svg.classList.toggle("is-locked", liveOutline.steady >= LIVE_LOCK - 1);
  svg.toggleAttribute("hidden", false);
  // Shutter pressed and waiting: now the card is found for sure
  if (scan.waiting && liveOutline.steady >= LIVE_SHOOT - 1) {
    setShutterWaiting(false);
    takeScanPhoto();
  }
}

// ---------- Shutter ----------
// Pressed while the card is found for sure (green, holding still): the
// photo is taken right away. Otherwise it waits until it is, and takes it
// then; pressed again while waiting: taken right away anyway.

function setShutterWaiting(on) {
  scan.waiting = on;
  $("scanShutter").classList.toggle("is-waiting", on);
  $("scanWait").hidden = !on;
}

function pressShutter() {
  if (scan.shooting) return;
  const sure = liveOutline.corners && liveOutline.steady >= LIVE_SHOOT - 1;
  // Without the live outline (OpenCV not loaded): as before
  if (scan.waiting || sure || !liveOutline.on || !window.cv?.Mat) {
    setShutterWaiting(false);
    takeScanPhoto();
    return;
  }
  navigator.vibrate?.(10);
  setShutterWaiting(true);
}

// ---------- Taking the photo ----------
// A few frames in a row; the sharpest is kept (a shaky hand blurs some)

const SHOT_FRAMES = 4;
const SHOT_GAP_MS = 70;

// How sharp a frame is: how strongly neighbouring pixels differ (Laplacian),
// on a smaller grey copy of its middle
function frameSharpness(canvas) {
  const size = 360;
  const k = Math.min(1, size / Math.max(canvas.width, canvas.height));
  const w = Math.max(8, Math.round(canvas.width * k));
  const h = Math.max(8, Math.round(canvas.height * k));
  const small = document.createElement("canvas");
  small.width = w;
  small.height = h;
  const context = small.getContext("2d", { willReadFrequently: true });
  context.drawImage(canvas, 0, 0, w, h);
  const data = context.getImageData(0, 0, w, h).data;
  const grey = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) grey[i] = data[i * 4] * 0.3 + data[i * 4 + 1] * 0.59 + data[i * 4 + 2] * 0.11;
  let sum = 0;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const lap = 4 * grey[i] - grey[i - 1] - grey[i + 1] - grey[i - w] - grey[i + w];
      sum += lap * lap;
    }
  }
  return sum / ((w - 2) * (h - 2));
}

// Keeps the card plus a margin around it: around the card where the live
// outline found it, else around the outline you line it up with. Never more
// than the picture you see (the stage's edges cut it). Where the card is in
// the kept picture goes along with it (cameraAim: shares of its width and
// height), for when it can't be found in the photo itself.
let cameraAim = null;
// The camera's whole frame of that photo, and where the kept picture is in
// it ({ blob, crop }): Crop in the report can then go past the kept picture
let cameraWhole = null;

async function takeScanPhoto() {
  if (!scanVideo.videoWidth || !scanVideo.videoHeight || scan.shooting) return;
  scan.shooting = true;
  const found = liveOutline.corners; // stage pixels
  stopLiveOutline();

  const { stage, toVideo } = visibleVideo();
  let card;
  if (found) {
    const xs = found.map(([x]) => stage.left + x);
    const ys = found.map(([, y]) => stage.top + y);
    card = { left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys) };
  } else {
    card = $("scanFrame").getBoundingClientRect();
  }
  const marginX = (card.right - card.left) * SCAN_MARGIN;
  const marginY = (card.bottom - card.top) * SCAN_MARGIN;
  const keep = {
    left: Math.max(card.left - marginX, stage.left),
    top: Math.max(card.top - marginY, stage.top),
    right: Math.min(card.right + marginX, stage.right),
    bottom: Math.min(card.bottom + marginY, stage.bottom),
  };
  const { sx, sy, sw, sh } = toVideo(keep.left, keep.top, keep.right, keep.bottom);
  const across = keep.right - keep.left;
  const down = keep.bottom - keep.top;
  cameraAim = {
    oL: (card.left - keep.left) / across,
    oR: (card.right - keep.left) / across,
    oT: (card.top - keep.top) / down,
    oB: (card.bottom - keep.top) / down,
  };

  navigator.vibrate?.(20);
  $("scanStage").classList.add("flash");
  setTimeout(() => $("scanStage").classList.remove("flash"), 250);

  let best = null;
  const vw = scanVideo.videoWidth;
  const vh = scanVideo.videoHeight;
  try {
    for (let shot = 0; shot < SHOT_FRAMES; shot++) {
      if (shot) await new Promise((resolve) => setTimeout(resolve, SHOT_GAP_MS));
      if (!scanVideo.videoWidth) break;
      // The camera's whole frame (kept for Crop), the card cut from it
      const whole = document.createElement("canvas");
      whole.width = vw;
      whole.height = vh;
      whole.getContext("2d").drawImage(scanVideo, 0, 0, vw, vh);
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(sw);
      canvas.height = Math.round(sh);
      canvas.getContext("2d").drawImage(whole, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
      const sharpness = frameSharpness(canvas);
      if (!best || sharpness > best.sharpness) best = { canvas, whole, sharpness };
    }
  } finally {
    scan.shooting = false;
  }
  if (!best) return;

  const toJpeg = (canvas) => new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.92));
  const [blob, wholeBlob] = await Promise.all([toJpeg(best.canvas), toJpeg(best.whole)]);
  if (!blob) {
    showToast("Could not take the picture.");
    return;
  }
  // Where the kept picture is in the whole frame (shares of it)
  cameraWhole = wholeBlob && { blob: wholeBlob, crop: { l: sx / vw, t: sy / vh, r: (sx + sw) / vw, b: (sy + sh) / vh } };
  useScanPicture(blob, true);
}

$("scanShutter").addEventListener("click", pressShutter);
$("scanFileButton").addEventListener("click", () => $("scanFile").click());
$("scanTorch").addEventListener("click", () => setTorch(!scan.torch));
// A picture you already have (photo library or files)
$("scanUploadButton").addEventListener("click", () => $("scanUpload").click());
$("scanUpload").addEventListener("change", () => {
  const file = $("scanUpload").files?.[0];
  $("scanUpload").value = "";
  if (file) useScanPicture(file);
});
$("scanFile").addEventListener("change", () => {
  const file = $("scanFile").files?.[0];
  $("scanFile").value = "";
  if (file) useScanPicture(file);
});

$("scanStart").addEventListener("click", startScan);

// Scans page: the Scan button opens the camera. Back: to the report the
// picture was for, or to the scans
$("openScan").addEventListener("click", () => {
  scan.target = null;
  scan.identify = false;
  showView("scan");
});
$("scanBack").addEventListener("click", () => {
  const toReport = Boolean(scan.target);
  const toSearch = scan.identify;
  scan.target = null;
  showView(toSearch ? "home" : toReport ? "scanReport" : "grades");
  scan.identify = false;
});

// The camera goes off while the app is in the background. Coming back shows
// "Start camera" instead of asking for access by itself.
document.addEventListener("visibilitychange", () => {
  if (currentView !== "scan") return;
  if (document.hidden) stopCamera();
  else renderScan();
});

// ---------- Left- or right-handed (Settings) ----------
// Where things go so they're under your thumb: the side buttons on Scan
// (flashlight, upload) and the order of the pill menu. Saved on this device.
//   Right-handed pill menu: Scans · Community · Home · Collection · Profile
//   (Home in the middle). Left-handed: the same, mirrored. The Scan button
//   on the Scans page sits on the thumb's side too (CSS: .left-handed).

const TAB_ORDER = ["grades", "social", "home", "collection", "profile"];

function orderTabs() {
  const order = hand === "left" ? [...TAB_ORDER].reverse() : TAB_ORDER;
  order.forEach((name) => tabBar.appendChild(tabBar.querySelector(`.tab[data-view="${name}"]`)));
  moveTabHighlight();
}

// The highlight capsule slides to the active tab's position
function moveTabHighlight() {
  const active = tabBar.querySelector(`.tab[data-view="${tabBar.dataset.active}"]`);
  const index = active ? [...tabBar.querySelectorAll(".tab")].indexOf(active) : 0;
  tabBar.style.setProperty("--tab-index", String(Math.max(0, index)));
}

const HAND_KEY = "handV1";
let hand = storageGet(HAND_KEY) === "left" ? "left" : "right";

function applyHand() {
  document.body.classList.toggle("left-handed", hand === "left");
  orderTabs();
  $("handChoices").replaceChildren(
    ...[
      ["right", "Right-handed"],
      ["left", "Left-handed"],
    ].map(([value, label]) =>
      createChip(label, hand === value, () => {
        hand = value;
        storageSet(HAND_KEY, value);
        applyHand();
      }),
    ),
  );
}

// ---------- Version history (tap Version on the Profile page) ----------
// data/changelog.json: [{ version, date, changes: [...] }], newest first.
// scripts/release.ps1 adds each new version to it.

let changelogRequest = null;

function createVersionEntry(entry, latest) {
  const item = document.createElement("div");
  item.className = "version-entry";

  const head = document.createElement("div");
  head.className = "version-head";

  const name = document.createElement("span");
  name.className = "version-name";
  name.textContent = entry.version === "unreleased" ? "Coming next" : entry.version;
  head.appendChild(name);

  if (latest) {
    const badge = document.createElement("span");
    badge.className = "version-latest";
    badge.textContent = "Latest";
    head.appendChild(badge);
  }

  const date = document.createElement("span");
  date.className = "muted version-date";
  date.textContent = entry.date
    ? new Date(`${entry.date}T12:00:00`).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })
    : "";
  head.appendChild(date);

  const changes = document.createElement("ul");
  changes.className = "version-changes";
  (entry.changes?.length ? entry.changes : ["Small fixes"]).forEach((text) => {
    const line = document.createElement("li");
    line.textContent = text;
    changes.appendChild(line);
  });

  item.append(head, changes);
  return item;
}

function renderVersionHistory() {
  changelogRequest ||= fetch("./data/changelog.json", { cache: "no-cache" })
    .then((response) => (response.ok ? response.json() : Promise.reject(new Error(`HTTP ${response.status}`))))
    .then((entries) => {
      const firstReleased = entries.findIndex((entry) => entry.version !== "unreleased");
      $("versionList").replaceChildren(
        ...entries.map((entry, index) => createVersionEntry(entry, index === firstReleased)),
      );
    })
    .catch((error) => {
      console.error("Could not load the version history:", error);
      $("versionList").textContent = "Could not load the version history.";
      changelogRequest = null; // try again next time
    });
}

$("openVersions").addEventListener("click", () => {
  renderVersionHistory();
  $("versionDialog").showModal();
  $("versionList").scrollTop = 0;
});
$("versionClose").addEventListener("click", () => $("versionDialog").close());

// ---------- Tabs / views ----------

const scrollPositions = {
  home: 0,
  collection: 0,
  tomodachi: 0,
  binder: 0,
  scan: 0,
  grades: 0,
  scanReport: 0,
  social: 0,
  socialSettings: 0,
  addFriend: 0,
  friend: 0,
  friendBinder: 0,
  stores: 0,
  extras: 0,
  coin: 0,
  profile: 0,
  settings: 0,
};
let currentView = "home";
let lastMainView = "home"; // where Profile's back button returns to
const tabLastView = { home: "home", collection: "collection", grades: "grades", social: "social", profile: "profile" };

function renderCurrentView() {
  if (currentView === "collection") renderCollection();
  if (currentView === "tomodachi") renderTomodachi();
  if (currentView === "binder") renderBinder();
  if (currentView === "scan") renderScan();
  if (currentView === "grades") renderScans(); // scans.js
  if (currentView === "scanReport") renderScanReport(); // scans.js
  if (currentView === "social") renderSocial(); // social.js
  if (currentView === "socialSettings") renderSocialSettings(); // social.js
  if (currentView === "addFriend") renderAddFriend(); // social.js
  if (currentView === "friend") renderFriendProfile(); // social.js
  if (currentView === "friendBinder") renderFriendBinder(); // social.js
  if (currentView === "stores") {
    renderStores(); // stores.js
    nearMeByDefault(); // stores.js: Near me on once location is allowed
  }
  if (currentView === "extras") renderExtras(); // extras.js
  if (currentView === "coin") renderCoin(); // extras.js
  if (currentView === "profile") renderProfile();
  if (currentView === "settings") renderSettings();
}

// ---------- Logo bar ----------
// Every page has the logo and name at the top (index.html: #appBrand); Home
// has its own, big before a search. Changing pages slides and scales the
// logo and name from where they were to where they are on the new page.

const BRAND_PARTS = [".brand-logo", ".brand-title"];

// The logo and name shown right now: Home's own, or the bar
const shownBrand = () => (currentView === "home" ? homeView.querySelector(".brand") : $("appBrand"));

function brandRects() {
  return BRAND_PARTS.map((selector) => {
    const rect = shownBrand()?.querySelector(selector)?.getBoundingClientRect();
    return rect?.width ? rect : null;
  });
}

function slideBrand(before) {
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  BRAND_PARTS.forEach((selector, index) => {
    const from = before[index];
    const part = shownBrand()?.querySelector(selector);
    const to = part?.getBoundingClientRect();
    if (!from || !to?.width || !part.animate) return;
    const dx = from.left - to.left;
    const dy = from.top - to.top;
    const scale = from.width / to.width;
    if (Math.abs(dx) < 1 && Math.abs(dy) < 1 && Math.abs(scale - 1) < 0.01) return;
    part.classList.add("brand-moving");
    part
      .animate(
        [{ transform: `translate(${dx}px, ${dy}px) scale(${scale})` }, { transform: "none" }],
        { duration: 380, easing: "cubic-bezier(0.3, 0.9, 0.3, 1)" },
      )
      .finished.catch(() => {})
      .finally(() => part.classList.remove("brand-moving"));
  });
}

// The camera is opened from Scans (centering) or from Search (which card is it?)
const tabFor = (name) => (name === "scan" && scan.identify ? "home" : tabOfView[name]);

function showView(name) {
  if (name === currentView) return;
  const brandBefore = brandRects();

  if (selection.place) setSelecting(null); // selecting is per page
  binderSelection = null; // so is selecting collections
  if (currentView === "scan") stopCamera(); // the camera is only on while you're on Scan

  scrollPositions[currentView] = window.scrollY;
  if (tabOfView[currentView] !== "profile") lastMainView = currentView;
  currentView = name;
  // Scanning a card from Search: Home stays highlighted, and its tab still opens Search
  if (name === "scan" && scan.identify) tabLastView.home = "home";
  else tabLastView[tabOfView[name]] = name; // remembered per tab
  document.body.dataset.view = name; // CSS hides the top-right picture on Profile

  Object.entries(views).forEach(([key, view]) => {
    view.hidden = key !== name;
  });

  const tabName = tabFor(name);
  tabBar.dataset.active = tabName;
  moveTabHighlight(); // slides the highlight under the active tab

  tabs.forEach((tab) => {
    const active = tab.dataset.view === tabName;

    tab.classList.toggle("active", active);

    if (active) {
      tab.setAttribute("aria-current", "page");
    } else {
      tab.removeAttribute("aria-current");
    }
  });

  renderCurrentView();
  if (name === "scan") startScan(); // opening Scan is what switches the camera on

  window.scrollTo(0, scrollPositions[name] || 0);
  slideBrand(brandBefore);
}

// ---------- Card details ----------

// Search results get an "Add to collection" button in the details too (handy
// with 4 or 5 per row, or Card only, where the card has no buttons)
let detailCard = null;

// scanResult: the card was recognised from a photo (identify.js): how sure, Retake, other guesses
async function openCardDetails(card, { canAdd = false, scanResult = null } = {}) {
  detailCard = card;
  $("detailAdd").hidden = !canAdd;
  renderScanResult(scanResult); // identify.js
  cardDialog.scrollTop = 0;
  $("detailCardmarket").href = cardmarketSearchUrl(card); // until the card's own page is known
  if (!cardDialog.open) cardDialog.showModal();
  cardDetails.textContent = "Loading card details...";

  // Promo cards TCGdex doesn't have: show what we know (name, set, number, picture)
  if (card.extra) {
    renderCardDetails({ ...card, set: { name: card.setName } }, card);
    return;
  }

  try {
    // Set names / extra Japanese pictures may not be loaded yet
    const [fullCard] = await Promise.all([
      fetchJson(`${CONFIG.apiBase}/${card.lang}/cards/${encodeURIComponent(card.id)}`),
      loadSets(card.lang),
    ]);
    // The card's own Cardmarket page (German sellers, the card's language)
    cardmarketUrl(card, fullCard).then((url) => {
      if (detailCard === card) $("detailCardmarket").href = url;
    });

    renderCardDetails(fullCard, card);
  } catch (error) {
    console.error(error);
    cardDetails.textContent = "Could not load the complete card details.";
  }
}

// ---------- Pull rates ----------
// data/pull-rates.json: per set ("en/sv01", "ja/SV6"), 1 in N packs for each
// rarity, else the typical odds of its era (Japanese sets). One card's odds:
// N × the cards in the set with that rarity (they share it), which is also how
// many packs you'd open on average to pull it. "*": any card of the set
// (e.g. Trainer Gallery).
let pullRatesRequest = null;
const loadPullRates = () =>
  (pullRatesRequest ||= fetch("./data/pull-rates.json")
    .then((response) => (response.ok ? response.json() : null))
    .catch(() => null));

const rarityCounts = new Map(); // "<lang>|<set id>|<rarity>" -> Promise(count)
function rarityCount(lang, setId, rarity) {
  const key = `${lang}|${setId}|${rarity}`;
  if (!rarityCounts.has(key)) {
    const request = fetchList(
      `${CONFIG.apiBase}/${lang}/cards?set.id=eq:${encodeURIComponent(setId)}` +
        (rarity === "*" ? "" : `&rarity=eq:${encodeURIComponent(rarity)}`),
    ).then((list) => list.length);
    request.catch(() => rarityCounts.delete(key)); // try again next time
    rarityCounts.set(key, request);
  }
  return rarityCounts.get(key);
}

// The odds for a set: { rates, basis, note } or null
function setRates(data, lang, setId) {
  const own = data?.sets?.[`${lang}/${setId}`];
  if (own) return { rates: own, basis: own.basis || "measured" };
  if (data?.excluded?.[lang]?.includes(setId)) return null;
  const era = (data?.eras || []).find((item) => item.lang === lang && new RegExp(item.match).test(setId));
  return era ? { rates: era.rates, basis: "era", note: era.note } : null;
}

// { rarityPacks, cards, packs, label, basis, note } or null (no numbers for this set / rarity)
async function pullRateOf(fullCard, lang) {
  const setId = fullCard.set?.id;
  if (!fullCard.rarity || fullCard.rarity === "None" || !setId) return null;
  const found = setRates(await loadPullRates(), lang, setId);
  if (!found) return null;
  const all = found.rates["*"];
  const rarityPacks = all || found.rates[fullCard.rarity];
  if (!rarityPacks) return null;
  const rarity = all ? "*" : fullCard.rarity;
  const cards = Math.max(1, await rarityCount(lang, setId, rarity));
  return {
    rarityPacks,
    cards,
    packs: rarityPacks * cards,
    label: all ? fullCard.set?.name || "This subset" : fullCard.rarity,
    basis: found.basis,
    note: found.note,
  };
}

function formatAttack(attack) {
  const cost = attack.cost?.length ? `[${attack.cost.join(", ")}]` : "";

  const head = [cost, attack.name, attack.damage]
    .filter((part) => part !== undefined && part !== null && part !== "")
    .join(" ");

  return attack.effect ? `${head}: ${attack.effect}` : head;
}

function renderCardDetails(fullCard, indexCard) {
  cardDetails.replaceChildren();

  const source = imageUrl({ ...fullCard, lang: indexCard.lang }, "high");

  if (/^https?:\/\//i.test(source)) {
    const image = document.createElement("img");
    image.className = "detail-image";
    image.src = source;
    image.alt = fullCard.name || indexCard.name || "Pokémon card";
    image.onerror = () => image.remove();
    cardDetails.appendChild(image);
  }

  const title = document.createElement("h2");
  title.textContent = fullCard.name || indexCard.name;
  cardDetails.appendChild(title);

  // Not English: the official English name under the title
  const english = englishNameOf(indexCard);
  if (english && english !== title.textContent) {
    const subtitle = document.createElement("p");
    subtitle.className = "detail-name-en";
    subtitle.textContent = english;
    cardDetails.appendChild(subtitle);
  }

  const official = fullCard.set?.cardCount?.official;
  let rarityRow = null;

  const fields = [
    ["Language", LANGUAGE_NAMES[indexCard.lang] || indexCard.lang?.toUpperCase()],
    ["Set", setLabel(setInfoOf(indexCard)) || fullCard.set?.name],
    [
      "Card number",
      fullCard.localId
        ? `${fullCard.localId}${official ? ` / ${official}` : ""}`
        : "",
    ],
    ["Rarity", fullCard.rarity],
    ["Category", fullCard.category],
    ["Stage", fullCard.stage],
    ["HP", fullCard.hp],
    ["Types", fullCard.types],
    ["Illustrator", fullCard.illustrator],
    [
      "Abilities",
      (fullCard.abilities || []).map(
        (ability) =>
          `${ability.name}${ability.effect ? `: ${ability.effect}` : ""}`,
      ),
    ],
    ["Attacks", (fullCard.attacks || []).map(formatAttack)],
    [
      "Weakness",
      (fullCard.weaknesses || []).map((weakness) =>
        `${weakness.type} ${weakness.value || ""}`.trim(),
      ),
    ],
    ["Retreat", fullCard.retreat],
    [
      "Versions",
      [
        ...variantList(fullCard.variants).map((variant) => VARIANT_NAMES[variant]),
        ...(fullCard.variants?.firstEdition ? ["1st edition"] : []),
      ],
    ],
    ["Effect", fullCard.effect],
    ["Description", fullCard.description],
  ];

  fields.forEach(([label, value]) => {
    if (value === undefined || value === null || value === "") return;
    if (Array.isArray(value) && value.length === 0) return;

    const row = document.createElement("div");
    row.className = "detail-row";

    const strong = document.createElement("strong");
    strong.textContent = label;

    const content = document.createElement("span");
    content.style.whiteSpace = "pre-line";
    content.textContent = Array.isArray(value)
      ? value.join(["Types", "Weakness", "Versions"].includes(label) ? ", " : "\n")
      : String(value);

    row.append(strong, content);
    cardDetails.appendChild(row);
    if (label === "Rarity") rarityRow = row;
  });

  // Pull rate (when known), right under Rarity
  pullRateOf(fullCard, indexCard.lang)
    .then((rate) => {
      if (!rate || detailCard !== indexCard || !rarityRow?.isConnected) return;
      const row = document.createElement("div");
      row.className = "detail-row";
      const strong = Object.assign(document.createElement("strong"), { textContent: "Pull rate" });
      const content = document.createElement("span");
      content.style.whiteSpace = "pre-line";
      const n = (value) => Math.round(value).toLocaleString();
      content.textContent =
        `≈ 1 in ${n(rate.packs)} packs for this card
` +
        (rate.cards > 1
          ? `${rate.label}: 1 in ${n(rate.rarityPacks)} packs, shared by ${rate.cards} cards`
          : `${rate.label}: 1 in ${n(rate.rarityPacks)} packs`) +
        (rate.basis === "era"
          ? `
Rough estimate: typical odds of a ${rate.note || "pack of this era"}, no data for this set yet`
          : `
Estimate from pack openings (${indexCard.lang === "ja" ? "Japanese" : "English"} packs)`);
      row.append(strong, content);
      rarityRow.after(row);
    })
    .catch((error) => console.error("Pull rate:", error));
}

// ---------- Events ----------

// Wait for a pause in typing before calling the API
let searchTimer;

searchInput.addEventListener("input", () => {
  $("searchClear").hidden = !searchInput.value;
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => runSearch(), 300);
});

// × : empty the search right away (back to the start, or to the chosen set)
$("searchClear").addEventListener("click", () => {
  searchInput.value = "";
  $("searchClear").hidden = true;
  clearTimeout(searchTimer);
  runSearch();
});

// Enter searches right away; with results the keyboard goes away to show
// them (without any, it stays to change the search)
searchInput.addEventListener("keydown", async (event) => {
  if (event.key !== "Enter") return;
  clearTimeout(searchTimer);
  const typed = searchInput.value;
  await runSearch();
  const found = searchData.shownList.length > 0 || cardGrid.children.length > 0;
  if (found && searchInput.value === typed && document.activeElement === searchInput) searchInput.blur();
});

loadMoreButton.addEventListener("click", showMoreSearchResults);

$("searchFilter").addEventListener("click", () => openFilters("search"));
$("binderFilter").addEventListener("click", () => {
  if (openBinderId) openFilters(openBinderId);
});

// "By set": the open collection's cards grouped by set, with dividers.
// Tap: oldest set first -> newest set first -> off
$("binderGroup").addEventListener("click", () => {
  if (!openBinderId) return;
  const filters = filtersFor(openBinderId);
  filters.groupBySet = nextGrouping(filters.groupBySet);
  saveFilters();
  renderBinderCards();
});

// A tab opens the page you were last on in it (e.g. the open binder).
// Tapping the tab you're already in goes back to its main page.
tabs.forEach((tab) => {
  tab.addEventListener("click", () => {
    const name = tab.dataset.view;
    showView(tabFor(currentView) === name ? name : tabLastView[name]);
  });
});

// Card details slide back down before closing (style.css: #cardDialog.closing)
function closeCardDialog() {
  if (!cardDialog.open || cardDialog.classList.contains("closing")) return;
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    cardDialog.close();
    return;
  }
  cardDialog.classList.add("closing");
  let done = false;
  const finish = (event) => {
    if (done || (event && event.target !== cardDialog)) return; // not a child's animation
    done = true;
    cardDialog.removeEventListener("animationend", finish);
    cardDialog.classList.remove("closing");
    cardDialog.close();
  };
  cardDialog.addEventListener("animationend", finish);
  setTimeout(finish, 260); // in case the animation doesn't run
}

$("closeDialog").addEventListener("click", closeCardDialog);

// Pulling the card details down from the top closes them, like Close: a
// finger that pulls down while they're scrolled to the top drags the sheet
// along (the page doesn't scroll or bounce meanwhile); let go far enough down
// and it slides away, otherwise it springs back. A mouse wheel / trackpad
// scrolling up after a pause at the top closes them too.
{
  const PULL_TO_CLOSE = 110; // px dragged down
  const atTop = () => cardDialog.scrollTop <= 0;
  let startY = 0;
  let pullFrom = null; // finger position where the drag began (at the top)
  let pulled = 0;
  let frame = 0;

  const setStyles = (styles) => Object.assign(cardDialog.style, styles);
  const clearStyles = () => setStyles({ transform: "", opacity: "", transition: "" });
  const draw = () => {
    frame = 0;
    // 1:1 up to the threshold, then a little resistance
    const shown = pulled <= PULL_TO_CLOSE ? pulled : PULL_TO_CLOSE + (pulled - PULL_TO_CLOSE) * 0.4;
    setStyles({ transition: "none", transform: `translateY(${shown}px)`, opacity: String(1 - Math.min(shown / 600, 0.35)) });
  };

  cardDialog.addEventListener(
    "touchstart",
    (event) => {
      if (cardDialog.classList.contains("closing")) return;
      startY = event.touches[0].clientY;
      pullFrom = null;
      pulled = 0;
    },
    { passive: true },
  );
  // Not passive: while dragging the sheet, the page itself must not scroll
  cardDialog.addEventListener(
    "touchmove",
    (event) => {
      if (event.touches.length !== 1 || cardDialog.classList.contains("closing")) return;
      const y = event.touches[0].clientY;
      if (pullFrom === null) {
        if (!atTop() || y <= startY) return; // scrolling the card text
        pullFrom = y;
      }
      pulled = Math.max(0, y - pullFrom);
      if (event.cancelable) event.preventDefault();
      if (!frame) frame = requestAnimationFrame(draw);
    },
    { passive: false },
  );

  const springBack = () => {
    setStyles({ transition: "transform 0.28s cubic-bezier(0.2, 1.1, 0.4, 1), opacity 0.28s", transform: "", opacity: "" });
    setTimeout(() => {
      if (!pullFrom) cardDialog.style.transition = "";
    }, 300);
  };

  const endPull = () => {
    cancelAnimationFrame(frame);
    frame = 0;
    if (pullFrom === null) return;
    const close = pulled >= PULL_TO_CLOSE;
    pullFrom = null;
    pulled = 0;
    if (!close) {
      springBack();
      return;
    }
    // Slide on down from where the finger left it, then close
    cardDialog.classList.add("pull-closing");
    setStyles({ transition: "transform 0.22s ease-in, opacity 0.22s ease-in", transform: "translateY(100vh)", opacity: "0" });
    let done = false;
    const finish = (event) => {
      if (done || (event && event.target !== cardDialog)) return;
      done = true;
      cardDialog.removeEventListener("transitionend", finish);
      cardDialog.close();
      cardDialog.classList.remove("pull-closing");
      clearStyles();
    };
    cardDialog.addEventListener("transitionend", finish);
    setTimeout(finish, 280);
  };
  cardDialog.addEventListener("touchend", endPull);
  cardDialog.addEventListener("touchcancel", endPull);

  // Wheel: only a new scroll that starts at the top counts, so scrolling
  // back up through the card text doesn't close it on arrival
  let wheelTotal = 0;
  let lastWheel = 0;
  let wheelArmed = false;
  cardDialog.addEventListener(
    "wheel",
    (event) => {
      const now = Date.now();
      if (now - lastWheel > 250) {
        wheelArmed = atTop();
        wheelTotal = 0;
      }
      lastWheel = now;
      if (!wheelArmed || event.deltaY >= 0) {
        wheelTotal = 0;
        return;
      }
      wheelTotal -= event.deltaY;
      if (wheelTotal > 220) {
        wheelArmed = false;
        closeCardDialog();
      }
    },
    { passive: true },
  );
  cardDialog.addEventListener("close", () => {
    pullFrom = null;
    pulled = 0;
    if (!cardDialog.classList.contains("pull-closing")) clearStyles();
  });
}
// Esc / the phone's back gesture: the same slide down
cardDialog.addEventListener("cancel", (event) => {
  event.preventDefault();
  closeCardDialog();
});
$("detailCardmarket").addEventListener("click", openCardmarket);
$("detailAdd").addEventListener("click", () => {
  if (detailCard) openPicker(detailCard);
});

// + New, grouped by type: collections (lists), binders (pages with pockets)
// and Tomobako (people, each with the cards meant for them); under each
// type the empty one first, then the ones that come filled in
$("newBinder").addEventListener("click", () => {
  openCardMenu($("newBinder"), [
    { heading: "Collection" },
    { label: "New collection", icon: "format_list_bulleted", action: () => openBinderEditor(null, null, "collection") },
    { label: "Pokémon master set", icon: "kid_star", action: () => openTemplate("pokemon") },
    { label: "Illustrator", icon: "palette", action: () => openTemplate("illustrator") },
    { label: "Special rarities", icon: "hotel_class", submenu: specialRarityMenu },
    { heading: "Binder" },
    { label: "New binder", icon: "menu_book", action: () => openBinderEditor(null, null, "binder") },
    { label: "Master set", icon: "collections_bookmark", action: () => openTemplate("set") },
    { label: "Pokédex", icon: "traq:ball", action: () => openTemplate("dex") },
    { heading: "Tomobako" },
    { label: "New Tomobako", icon: "group", action: () => openBinderEditor(null, null, "tomodachi") },
  ]);
});
// A person's cards go back to their Tomobako
$("binderBack").addEventListener("click", () =>
  showView(isPerson(currentBinder()) && currentTomodachi() ? "tomodachi" : "collection"),
);
$("editBinder").addEventListener("click", () => {
  const binder = currentBinder();
  if (!binder) return;
  if (isPerson(binder)) {
    const group = binders.find((item) => item.id === binder.group);
    if (group) openPersonEditor(group, binder);
  } else {
    openBinderEditor(binder);
  }
});
$("tomodachiBack").addEventListener("click", () => showView("collection"));
$("editTomodachi").addEventListener("click", () => {
  const group = currentTomodachi();
  if (group) openBinderEditor(group);
});
$("addPerson").addEventListener("click", () => {
  const group = currentTomodachi();
  if (group) openPersonEditor(group);
});
$("cancelBinder").addEventListener("click", () => binderDialog.close());

$("pickerDone").addEventListener("click", () => pickerDialog.close());
$("pickerNew").addEventListener("click", () => {
  // New binder from the picker: the card(s) go straight into it
  openBinderEditor(null, async (binder) => {
    if (pickerCards) {
      await addSelectionTo(binder);
      return;
    }
    await attempt(() => addCard(binder, pickerCard), "Could not add the card.");
    renderPicker();
  });
});
pickerDialog.addEventListener("close", refreshSearchCards);

$("profileButton").addEventListener("click", () => showView("profile"));
$("profileBack").addEventListener("click", () => showView(lastMainView));
$("openSettings").addEventListener("click", () => showView("settings"));
$("settingsBack").addEventListener("click", () => showView("profile"));

// ---------- Bottom bars stay at the bottom ----------
// 1. When the visible area reaches further down than the layout (Safari's
//    toolbars changing), the bottom bars are moved down by the difference
//    (--viewport-fix).
// 2. A home-screen app on an iPhone, opened from scratch, sometimes gets a
//    window one status bar too short; the pill menu then sat too high until
//    the first scroll. Moving it down by the missing height (tried before)
//    pushed it past the window's edge, where iOS cut it off. Instead the page
//    is scrolled by 1 pixel and back, which makes iOS fix the window size.
//    Worst case the pill sits a little high, but always fully visible.

const screenHeightNow = () =>
  window.matchMedia("(orientation: portrait)").matches
    ? Math.max(screen.width, screen.height)
    : Math.min(screen.width, screen.height);

function fixBottomBars() {
  const visual = window.visualViewport;
  const visualGap = visual ? visual.height + visual.offsetTop - window.innerHeight : 0;

  // Only downwards (the keyboard shrinks the visible area: bars stay behind
  // it), and never more than a status bar's worth
  const difference = Math.min(80, Math.max(0, Math.round(visualGap)));
  document.documentElement.style.setProperty("--viewport-fix", `${difference}px`);
}

// The window is shorter than the screen (home-screen iPhone app): nudge iOS
const viewportMeta = document.querySelector('meta[name="viewport"]');

function nudgeWindowSize() {
  if (!runsAsHomeScreenApp() || !isApple()) return;
  if (screenHeightNow() - window.innerHeight < 10) return; // already right
  if (document.querySelector("dialog[open]")) return;
  // 1. A changed viewport setting makes iOS lay the page out again
  if (viewportMeta) {
    const setting = viewportMeta.content;
    viewportMeta.content = `${setting}, maximum-scale=1`;
    requestAnimationFrame(() => (viewportMeta.content = setting));
  }
  // 2. So does a page that briefly changes height, and a 1-pixel scroll
  const root = document.documentElement;
  root.style.minHeight = "calc(100% + 1px)";
  const y = window.scrollY;
  window.scrollTo(0, y + 1);
  requestAnimationFrame(() => {
    window.scrollTo(0, y);
    root.style.minHeight = "";
  });
}

[100, 400, 900, 1800, 3000].forEach((delay) => setTimeout(nudgeWindowSize, delay));
window.addEventListener("pageshow", () => setTimeout(nudgeWindowSize, 150));
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) setTimeout(nudgeWindowSize, 150);
});

["load", "pageshow", "resize", "orientationchange", "focus", "scroll"].forEach((type) =>
  window.addEventListener(type, () => requestAnimationFrame(fixBottomBars), { passive: true }),
);
document.addEventListener("visibilitychange", () => requestAnimationFrame(fixBottomBars));
window.visualViewport?.addEventListener("resize", fixBottomBars);
window.visualViewport?.addEventListener("scroll", fixBottomBars);
// Once more shortly after start, when Safari has finished laying out
[0, 250, 1000, 2500].forEach((delay) => setTimeout(fixBottomBars, delay));

// ---------- Start ----------

buildChoices();
buildOauthButtons();
applyHand();
showVersion();
checkForUpdate();
binders = loadLocalBinders();
renderHeadAvatar();
updateFilterBadges();
document.body.dataset.view = currentView;

// Filters saved from last time: show their cards right away (when logged in
// is required: once logged in, see setUser)
if (!accountsRequired && currentSearchSource().active) runSearch();

if (!sb) {
  authChecked = true;
  renderAuthGate();
} else {
  // Fires once at start (saved session or none) and on every log in / out.
  // Supabase calls must not run inside this callback, hence the setTimeout.
  sb.auth.onAuthStateChange((event, session) => {
    setTimeout(async () => {
      authChecked = true;
      // Logged in: the account's settings first (may start the page again)
      if (session?.user && session.user.id !== user?.id && event !== "PASSWORD_RECOVERY") {
        user = session.user;
        let restarting = false;
        try {
          restarting = await loadSettings();
        } catch (error) {
          console.error("Could not load the settings:", error); // keep this device's
        }
        if (restarting) return;
        user = null; // setUser below treats it as the new login it is
      }
      if (!session?.user) settingsSynced = false;
      await setUser(session?.user || null);
      renderAuthGate(); // also when nothing changed (no saved session)

      // Opened from a "reset password" email: ask for the new password
      if (event === "PASSWORD_RECOVERY") {
        showView("settings");
        $("newPassword").focus();
        showToast("Choose a new password.");
      }
    }, 0);
  });
}
