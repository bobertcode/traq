// traq: Pokémon card tracker, powered by the free TCGdex API (https://tcgdex.dev).
// Home = search (Japanese and English cards together), Collection = your binders,
// Profile = account (Supabase), avatar, username and settings.

const CONFIG = {
  apiBase: "https://api.tcgdex.net/v2",
  languages: ["ja", "en"], // searched together; each card shows a JA / EN badge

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

const BINDER_COLORS = [
  "#2563eb",
  "#7c3aed",
  "#db2777",
  "#dc2626",
  "#ea580c",
  "#ca8a04",
  "#16a34a",
  "#0891b2",
  "#4b5563",
];
const BINDER_ICONS = [
  "📘",
  "⭐",
  "🔥",
  "💧",
  "⚡",
  "🌿",
  "🐉",
  "👻",
  "🏆",
  "💎",
  "❤️",
  "📦",
];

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
let profile = null; // { username, avatar_url }

const cloud = () => Boolean(sb && user);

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

  return {
    id: card.id,
    localId: card.localId,
    name: card.name,
    image: card.image,
    lang: card.lang,
    setName: card.setName,
    ...(Array.isArray(types) ? { types } : {}),
    owned,
  };
}

const inAnyBinder = (card) =>
  binders.some((binder) => binder.cards[cardKey(card)]);

const ownedCount = (binder) =>
  Object.values(binder.cards).filter((card) => card.owned).length;

function loadLocalBinders() {
  try {
    const data = JSON.parse(storageGet(BINDERS_KEY) || "null");
    if (Array.isArray(data)) return data;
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
          name: "My cards",
          color: BINDER_COLORS[0],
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

async function loadCloudBinders() {
  const rows = await run(
    sb
      .from("binders")
      .select(
        "id, name, color, icon, created_at, binder_cards(card_key, card, added_at)",
      )
      .order("created_at"),
  );

  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    color: row.color,
    icon: row.icon,
    createdAt: row.created_at,
    cards: Object.fromEntries(
      (row.binder_cards || [])
        .sort((a, b) => a.added_at.localeCompare(b.added_at))
        .map((item) => [item.card_key, item.card]),
    ),
  }));
}

// Moves guest binders into the account (upsert, so a retry can't duplicate)
async function uploadBinders(list) {
  await run(
    sb.from("binders").upsert(
      list.map((binder) => ({
        id: binder.id,
        user_id: user.id,
        name: binder.name,
        color: binder.color,
        icon: binder.icon,
        created_at: binder.createdAt,
      })),
    ),
  );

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

async function createBinder({ name, color, icon }) {
  const binder = {
    id: uuid(),
    name,
    color,
    icon,
    createdAt: new Date().toISOString(),
    cards: {},
  };

  if (cloud()) {
    await run(
      sb.from("binders").insert({
        id: binder.id,
        user_id: user.id,
        name,
        color,
        icon,
        created_at: binder.createdAt,
      }),
    );
  }

  binders.push(binder);
  saveLocal();
  return binder;
}

async function updateBinder(binder, { name, color, icon }) {
  if (cloud()) {
    await run(
      sb.from("binders").update({ name, color, icon }).eq("id", binder.id),
    );
  }

  Object.assign(binder, { name, color, icon });
  saveLocal();
}

async function deleteBinder(binder) {
  // binder_cards rows go with it (on delete cascade)
  if (cloud()) await run(sb.from("binders").delete().eq("id", binder.id));

  binders = binders.filter((item) => item !== binder);
  saveLocal();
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
const setCardOwned = (binder, key, owned) => updateCardRecord(binder, key, { owned });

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

// ---------- Profile data ----------

async function loadProfile() {
  const data = await run(
    sb
      .from("profiles")
      .select("username, avatar_url")
      .eq("id", user.id)
      .maybeSingle(),
  );

  return data || { username: "", avatar_url: "" };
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
  binder: $("binderView"),
  profile: $("profileView"),
  settings: $("settingsView"),
};

// Which tab is highlighted for each view
const tabOfView = {
  home: "home",
  collection: "collection",
  binder: "collection",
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
function imageUrl(card, quality) {
  return card.image ? `${card.image}/${quality}.webp` : "";
}

// ---------- Card element ----------

// binder: when set, the card is shown inside that binder (button = Remove)
function createCard(card, { binder = null } = {}) {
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

  if (card.lang) {
    const tag = document.createElement("span");
    tag.className = "lang-tag";
    tag.textContent = card.lang.toUpperCase();
    element.appendChild(tag);
  }

  const content = document.createElement("div");
  content.className = "card-content";

  const title = document.createElement("div");
  title.className = "card-title";
  title.textContent = card.name || "Unknown card";

  // Line 1: set. Line 2: "20/189 · Holo" (the version is known for binder cards)
  const meta = document.createElement("div");
  meta.className = "card-meta";

  const setLine = document.createElement("span");
  setLine.textContent = setNameOf(card);

  const numberLine = document.createElement("span");
  const refreshNumberLine = () => {
    const record = binder?.cards[cardKey(card)] || card;
    const variant = variantOf(record);
    numberLine.textContent = [numberLabel(card), variant && VARIANT_NAMES[variant]]
      .filter(Boolean)
      .join(" · ");
  };
  refreshNumberLine();

  meta.append(setLine, numberLine);

  const actions = document.createElement("div");
  actions.className = "card-actions";

  const key = cardKey(card);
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
    if (ok) {
      updateBinderInfo();
      showToast(owned ? `Collected ${card.name || "card"} ✓` : "Marked as not collected");
    }
  };

  if (binder) {
    // In a binder: [Details] [⋯] — the ⋯ menu has collect / remove
    const detailsButton = document.createElement("button");
    detailsButton.textContent = "Details";
    detailsButton.addEventListener("click", () => openCardDetails(card));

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
                  if (ok) refreshNumberLine();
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
        {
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
      ]);
    });

    actions.append(detailsButton, moreButton);
    element.classList.add("in-binder");
  } else {
    ownedButton.addEventListener("click", () => openPicker(card));
    actions.append(ownedButton);

    // Search results can be selected (tick in the corner)
    const tick = document.createElement("span");
    tick.className = "select-tick";
    tick.setAttribute("aria-hidden", "true");
    element.appendChild(tick);

    element.refreshSelected = () =>
      element.classList.toggle("selected", selection.cards.has(key));
    element.refreshSelected();
  }

  content.append(title, meta, actions);
  element.appendChild(content);

  addCardGestures(element, {
    // While selecting, a tap selects / unselects instead of opening details
    onTap: () => (!binder && selection.active ? toggleSelected(card) : openCardDetails(card)),
    // Hold: in a binder = collected <-> not collected; in search = start selecting
    onHold: binder ? toggleCollected : () => startSelecting(card),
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
// divider line when empty) — shown next to the anchor button
function openCardMenu(anchor, items) {
  closeCardMenu();

  items.forEach(({ label, action, danger, heading }) => {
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
    item.textContent = label;
    item.addEventListener("click", () => {
      closeCardMenu();
      action();
    });
    cardMenu.appendChild(item);
  });

  cardMenu.hidden = false;

  // Below the button, right edges lined up; above it if there's no room
  const box = anchor.getBoundingClientRect();
  const menu = cardMenu.getBoundingClientRect();
  const below = box.bottom + 6 + menu.height < window.innerHeight - 90;

  cardMenu.style.top = `${below ? box.bottom + 6 : box.top - 6 - menu.height}px`;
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

// Coloured square with the binder's icon
function createCover(binder, size = "") {
  const cover = document.createElement("div");
  cover.className = `binder-cover ${size}`.trim();
  cover.style.setProperty("--binder-color", binder.color || BINDER_COLORS[0]);
  cover.textContent = binder.icon || BINDER_ICONS[0];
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

const setMaps = {}; // language -> Map(set id -> { name, order })
const setRequests = {};

function loadSets(language) {
  setRequests[language] ||= fetchJson(`${CONFIG.apiBase}/${language}/sets`)
    .then((list) => {
      // The list is oldest first, so the index is the release order
      setMaps[language] = new Map(
        list.map((set, index) => [
          set.id,
          { name: set.name, order: index, official: set.cardCount?.official },
        ]),
      );
    })
    .catch((error) => {
      console.error("Could not load sets:", error);
      delete setRequests[language]; // try again next time
    });

  return setRequests[language];
}

function setIdOf(card) {
  const id = card.id || "";
  const suffix = card.localId ? `-${card.localId}` : "";
  if (suffix && id.endsWith(suffix)) return id.slice(0, -suffix.length);
  return id.slice(0, id.lastIndexOf("-")) || id;
}

const setNameOf = (card) =>
  card.setName || setMaps[card.lang]?.get(setIdOf(card))?.name || "";

const setOrderOf = (card) =>
  setMaps[card.lang]?.get(setIdOf(card))?.order ?? Number.MAX_SAFE_INTEGER;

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
  collected: "all", // all | yes | no (binders only)
});

let allFilters = (() => {
  try {
    const data = JSON.parse(storageGet(FILTERS_KEY) || "{}");
    return data && typeof data === "object" ? data : {};
  } catch {
    return {};
  }
})();

// place: "search" or a binder id
function filtersFor(place) {
  allFilters[place] = { ...emptyFilters(), ...allFilters[place] };
  return allFilters[place];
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
    compare: (a, b) =>
      setOrderOf(a) - setOrderOf(b) || collator.compare(setNameOf(a), setNameOf(b)),
  },
  number: { label: "Card number", compare: (a, b) => collator.compare(a.localId || "", b.localId || "") },
  type: { label: "Type", compare: (a, b) => typeRank(a) - typeRank(b) },
  lang: { label: "Language", compare: (a, b) => collator.compare(a.lang || "", b.lang || "") },
  added: { label: "Date added", binderOnly: true, compare: (a, b) => a._index - b._index },
  collected: {
    label: "Collected",
    binderOnly: true,
    compare: (a, b) => Number(Boolean(b.owned)) - Number(Boolean(a.owned)), // collected first
  },
};

const needsTypes = (filters) =>
  filters.types.length > 0 || filters.sort.some((level) => level.field === "type");

const activeFilterCount = (filters) =>
  filters.sort.length +
  [filters.types, filters.langs, filters.sets].filter((list) => list.length).length +
  (filters.collected !== "all" ? 1 : 0);

// cards: in their default order. Returns the cards to show, in order.
function applyFilters(cards, filters) {
  const shown = cards.filter((card) => {
    if (filters.langs.length && !filters.langs.includes(card.lang)) return false;
    if (filters.sets.length && !filters.sets.includes(`${card.lang}/${setIdOf(card)}`)) {
      return false;
    }

    if (filters.types.length) {
      const types = typesOf(card) || [];
      const matches = types.length
        ? types.some((type) => filters.types.includes(type))
        : filters.types.includes("none");
      if (!matches) return false;
    }

    if (filters.collected === "yes" && !card.owned) return false;
    if (filters.collected === "no" && card.owned) return false;

    return true;
  });

  if (!filters.sort.length) return shown;

  // Sort level 1, then level 2 for ties, and so on; then the default order
  const order = new Map(shown.map((card, index) => [card, index]));

  return shown.sort((a, b) => {
    for (const { field, dir } of filters.sort) {
      const result = SORT_FIELDS[field]?.compare(a, b) || 0;
      if (result) return dir === "desc" ? -result : result;
    }
    return order.get(a) - order.get(b);
  });
}

// ---------- Sort & filter dialog ----------

const filterDialog = $("filterDialog");
let filterPlace = "search"; // which list the dialog is changing

// The cards of the list the dialog is for (to offer their sets)
const filterSource = () =>
  filterPlace === "search"
    ? searchData.results
    : Object.values(binders.find((binder) => binder.id === filterPlace)?.cards || {});

function openFilters(place) {
  filterPlace = place;
  renderFilterDialog();
  filterDialog.showModal();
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
  const inBinder = filterPlace !== "search";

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

  // Languages
  $("langChips").replaceChildren(
    ...CONFIG.languages.map((language) =>
      createChip(language.toUpperCase(), filters.langs.includes(language), () => {
        toggleInList(filters.langs, language);
        filtersChanged();
      }),
    ),
  );

  // Sets found in this list, newest first
  const sets = new Map();
  filterSource().forEach((card) => {
    const value = `${card.lang}/${setIdOf(card)}`;
    if (!sets.has(value)) sets.set(value, card);
  });

  const setChips = [...sets.entries()]
    .sort(([, a], [, b]) => setOrderOf(b) - setOrderOf(a))
    .map(([value, card]) =>
      createChip(
        `${setNameOf(card) || setIdOf(card)} · ${card.lang.toUpperCase()}`,
        filters.sets.includes(value),
        () => {
          toggleInList(filters.sets, value);
          filtersChanged();
        },
      ),
    );

  $("setChips").replaceChildren(
    ...(setChips.length ? setChips : [Object.assign(document.createElement("span"), {
      className: "muted",
      textContent: "No cards yet.",
    })]),
  );
}

function filtersChanged() {
  saveFilters();
  renderFilterDialog();
  updateFilterBadges();

  if (filterPlace === "search") {
    showSearchResults();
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
  if (openBinderId) set($("binderFilter"), activeFilterCount(filtersFor(openBinderId)));
}

$("addSort").addEventListener("click", () => {
  const filters = filtersFor(filterPlace);
  const inBinder = filterPlace !== "search";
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
  query: "",
  requestId: 0, // used to ignore outdated responses
  results: [], // every card found, in the default order
  shownList: [], // results after filters and sorting
  shown: 0, // how many of shownList are on screen
  failed: 0, // languages that could not be loaded
  types: new Map(), // "<language>/<id>" -> types, for this search
  typesLoaded: false,
};

// Logo big + centred before a search, small at the top after it
function setIdle(idle) {
  if (homeView.classList.contains("idle") === idle) return;

  const apply = () => homeView.classList.toggle("idle", idle);

  const reduceMotion = window.matchMedia(
    "(prefers-reduced-motion: reduce)",
  ).matches;

  if (document.startViewTransition && !reduceMotion) {
    document.startViewTransition(apply);
  } else {
    apply();
  }
}

async function fetchCards(language, query, type = "") {
  const results = await fetchJson(
    `${CONFIG.apiBase}/${language}/cards?name=${encodeURIComponent(query)}` +
      (type ? `&types=${encodeURIComponent(type)}` : ""),
  );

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

async function runSearch() {
  const requestId = ++searchData.requestId;
  const query = searchInput.value.trim();

  // A new search starts without the set filter (sets differ per search)
  // and without selected cards
  if (query !== searchData.query) {
    filtersFor("search").sets = [];
    saveFilters();
    updateFilterBadges();
    if (selection.active) setSelecting(false);
  }

  searchData.query = query;
  searchData.results = [];
  searchData.types = new Map();
  searchData.typesLoaded = false;
  cardGrid.replaceChildren();
  loadMoreButton.hidden = true;

  // No query: back to the logo and plain search bar in the middle
  setIdle(!query);

  if (!query) {
    statusLine.textContent = "";
    return;
  }

  statusLine.textContent = "Searching...";

  const languages = CONFIG.languages;
  const [settled] = await Promise.all([
    Promise.allSettled(languages.map((language) => fetchCards(language, query))),
    Promise.all(languages.map(loadSets)), // set names, for the cards and sorting
  ]);

  if (requestId !== searchData.requestId) return;

  searchData.failed = 0;

  const lists = settled.map((result, index) => {
    if (result.status === "rejected") {
      searchData.failed += 1;
      console.error(result.reason);
      return [];
    }

    const language = languages[index];
    return result.value.map((card) => {
      const full = { ...card, lang: language };
      full.setName = setNameOf(full);
      return full;
    });
  });

  searchData.results = interleave(lists);
  await showSearchResults();
}

// Types of every result: one search per type and language (only when needed)
async function loadSearchTypes() {
  const { query, requestId } = searchData;
  const jobs = CONFIG.languages.flatMap((language) =>
    TYPE_ORDER.map((type) => ({ language, type })),
  );

  const settled = await Promise.allSettled(
    jobs.map(({ language, type }) => fetchCards(language, query, type)),
  );

  if (requestId !== searchData.requestId) return false;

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

  // Cards found by no type search are trainers / energy
  searchData.results.forEach((card) => {
    const key = cardKey(card);
    if (!types.has(key)) types.set(key, []);
  });

  searchData.types = types;
  searchData.typesLoaded = true;
  return true;
}

// Applies the filters and shows the first cards (after a search or a change)
async function showSearchResults() {
  if (!searchData.query) return;

  const filters = filtersFor("search");
  const { requestId } = searchData;

  if (needsTypes(filters) && !searchData.typesLoaded && searchData.results.length) {
    statusLine.textContent = "Loading types...";
    cardGrid.replaceChildren();
    loadMoreButton.hidden = true;
    if (!(await loadSearchTypes())) return;
  }

  if (requestId !== searchData.requestId) return;

  searchData.shownList = applyFilters(searchData.results, filters);
  searchData.shown = 0;
  cardGrid.replaceChildren();
  showMoreSearchResults();

  const total = searchData.results.length;
  const shown = searchData.shownList.length;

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

  if (selection.active) refreshSelection();
}

// ---------- Collection: binder list ----------

const binderGrid = $("binderGrid");
const collectionMessage = $("collectionMessage");

const countLabel = (count) =>
  `${count.toLocaleString()} ${count === 1 ? "card" : "cards"}`;

// e.g. "3 / 10 collected", or "No cards yet"
function collectedLabel(binder) {
  const total = Object.keys(binder.cards).length;
  return total
    ? `${ownedCount(binder).toLocaleString()} / ${total.toLocaleString()} collected`
    : "No cards yet";
}

function renderCollection() {
  binderGrid.replaceChildren();

  binders.forEach((binder) => {
    const tile = document.createElement("button");
    tile.type = "button";
    tile.className = "binder-tile";

    const name = document.createElement("div");
    name.className = "binder-name";
    name.textContent = binder.name;

    const count = document.createElement("div");
    count.className = "muted binder-count";
    count.textContent = collectedLabel(binder);

    tile.append(createCover(binder), name, count);
    tile.addEventListener("click", () => openBinder(binder));
    binderGrid.appendChild(tile);
  });

  collectionMessage.textContent = binders.length
    ? ""
    : "No binders yet. Make one to start organising your cards.";
}

// ---------- One binder ----------

let openBinderId = null;

const currentBinder = () =>
  binders.find((binder) => binder.id === openBinderId);

const binderCards = $("binderCards");
const binderTitle = $("binderTitle");
const binderCount = $("binderCount");
const binderMessage = $("binderMessage");
const binderHeadCover = $("binderHeadCover");

function openBinder(binder) {
  openBinderId = binder.id;
  scrollPositions.binder = 0;
  showView("binder");
}

function updateBinderInfo() {
  const binder = currentBinder();
  if (!binder) return;

  const count = Object.keys(binder.cards).length;
  const shown = binderCards.children.length;

  binderCount.textContent = collectedLabel(binder);
  binderMessage.textContent = !count
    ? "This binder is empty. Add cards from Home."
    : shown < count
      ? `Showing ${shown} of ${countLabel(count)}.`
      : "Hold a card to mark it collected.";
}

function renderBinder() {
  const binder = currentBinder();

  if (!binder) {
    showView("collection");
    return;
  }

  binderTitle.textContent = binder.name;
  binderHeadCover.replaceChildren(createCover(binder, "small"));
  updateFilterBadges();
  renderBinderCards();

  // Set list (names, "20/189") on first visit: show the numbers once loaded.
  // Then look up types and versions of cards that don't have them yet.
  const setsMissing = CONFIG.languages.some((language) => !setMaps[language]);

  Promise.all(CONFIG.languages.map(loadSets)).then(() => {
    if (setsMissing && currentView === "binder" && openBinderId === binder.id) {
      renderBinderCards();
    }
    enrichBinder(binder);
  });
}

function renderBinderCards() {
  const binder = currentBinder();
  if (!binder) return;

  // Default order: newest first. _index = order added, for "Date added"
  const cards = Object.values(binder.cards)
    .map((card, index) => ({ ...card, _index: index }))
    .reverse();

  binderCards.replaceChildren(
    ...applyFilters(cards, filtersFor(binder.id)).map((card) =>
      createCard(card, { binder }),
    ),
  );

  updateBinderInfo();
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
      (!Array.isArray(card.types) || !Array.isArray(card.variants)) &&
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
        setName: full.set?.name || card.setName || "",
      });
      changed = true;
    } catch (error) {
      console.error("Could not look up card:", error);
    } finally {
      enriching.delete(id);
    }
  });

  if (changed && currentView === "binder" && openBinderId === binder.id) {
    renderBinderCards();
  }
}

// ---------- View: cards per row, card only ----------
// One setting for search and binders, saved on this device.

const LAYOUT_KEY = "layoutV1";

let layout = (() => {
  try {
    return { columns: 2, minimal: false, ...JSON.parse(storageGet(LAYOUT_KEY) || "{}") };
  } catch {
    return { columns: 2, minimal: false };
  }
})();

function applyLayout() {
  document.body.classList.toggle("cols-3", layout.columns === 3);
  document.body.classList.toggle("minimal", layout.minimal);
}

function setLayout(change) {
  layout = { ...layout, ...change };
  storageSet(LAYOUT_KEY, JSON.stringify(layout));
  applyLayout();
}

const tick = (on) => (on ? " ✓" : "");

function openViewMenu(anchor) {
  openCardMenu(anchor, [
    { heading: "Cards per row" },
    { label: `2 per row${tick(layout.columns === 2)}`, action: () => setLayout({ columns: 2 }) },
    { label: `3 per row${tick(layout.columns === 3)}`, action: () => setLayout({ columns: 3 }) },
    { heading: "Show" },
    { label: `Full cards${tick(!layout.minimal)}`, action: () => setLayout({ minimal: false }) },
    { label: `Card only${tick(layout.minimal)}`, action: () => setLayout({ minimal: true }) },
  ]);
}

document.querySelectorAll(".view-button").forEach((button) => {
  button.addEventListener("click", () => openViewMenu(button));
});

applyLayout();

// ---------- Selecting several search results ----------
// Hold a card (or tap Select) to start; tap cards to tick them; then
// "Add to binder" puts them all in one binder.

const selection = { active: false, cards: new Map() }; // key -> card
const selectionBar = $("selectionBar");

function setSelecting(active) {
  selection.active = active;
  if (!active) selection.cards.clear();
  document.body.classList.toggle("selecting", active);
  selectionBar.hidden = !active;
  $("selectButton").classList.toggle("active", active);
  refreshSelection();
}

function startSelecting(card) {
  if (!selection.active) setSelecting(true);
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
  cardGrid.querySelectorAll(".card").forEach((card) => card.refreshSelected?.());

  const count = selection.cards.size;
  $("selectionCount").textContent = count ? `${count} selected` : "Tap cards to select";
  $("selectionAdd").disabled = !count;

  const all = searchData.shownList.length > 0 &&
    searchData.shownList.every((card) => selection.cards.has(cardKey(card)));
  $("selectionAll").textContent = all ? "Select none" : "Select all";
}

$("selectButton").addEventListener("click", () => setSelecting(!selection.active));
$("selectionCancel").addEventListener("click", () => setSelecting(false));

// All results that pass the filters (also the ones not loaded on screen yet)
$("selectionAll").addEventListener("click", () => {
  const all = searchData.shownList.every((card) => selection.cards.has(cardKey(card)));
  if (all) selection.cards.clear();
  else searchData.shownList.forEach((card) => selection.cards.set(cardKey(card), card));
  refreshSelection();
});

$("selectionAdd").addEventListener("click", () => openPicker([...selection.cards.values()]));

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
    : "Add to binder";
  $("pickerCardName").textContent = many ? "Choose a binder." : cardOrCards.name || "";
  $("pickerDone").textContent = many ? "Cancel" : "Done";

  renderPicker();
  pickerDialog.showModal();
}

// Several cards: add them all to this binder, then stop selecting
async function addSelectionTo(binder) {
  let added = 0;
  const ok = await attempt(async () => {
    added = await addCards(binder, pickerCards);
  }, "Could not add the cards. Try again.");

  if (!ok) return;

  const skipped = pickerCards.length - added;
  showToast(
    `Added ${countLabel(added)} to ${binder.name}` +
      (skipped ? ` (${skipped} already in it)` : "") +
      ".",
  );

  pickerDialog.close();
  setSelecting(false);
}

function renderPicker() {
  pickerList.replaceChildren();

  if (!binders.length) {
    const empty = document.createElement("p");
    empty.className = "muted";
    empty.textContent = pickerCards
      ? "No binders yet. Make one to put these cards in."
      : "No binders yet. Make one to put this card in.";
    pickerList.appendChild(empty);
    return;
  }

  if (pickerCards) {
    binders.forEach((binder) => {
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

  binders.forEach((binder) => {
    const inBinder = Boolean(binder.cards[key]);

    const item = document.createElement("button");
    item.type = "button";
    item.className = "picker-item";
    item.setAttribute("aria-pressed", String(inBinder));

    const name = document.createElement("span");
    name.className = "picker-name";
    name.textContent = binder.name;

    const check = document.createElement("span");
    check.className = "picker-check";
    check.textContent = inBinder ? "✓" : "+";

    item.append(createCover(binder, "small"), name, check);

    item.addEventListener("click", async () => {
      item.disabled = true;

      await attempt(
        () =>
          inBinder ? removeCard(binder, key) : addCard(binder, pickerCard),
        "Could not update the binder. Try again.",
      );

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
  color: BINDER_COLORS[0],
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
    button.textContent = icon;
    button.setAttribute("aria-label", `Icon ${icon}`);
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

  binderPreview.replaceChildren(createCover(editor));
}

// onSaved(binder) runs after a new binder is created
function openBinderEditor(binder = null, onSaved = null) {
  editor.binder = binder;
  editor.onSaved = onSaved;
  editor.color =
    binder?.color || BINDER_COLORS[binders.length % BINDER_COLORS.length];
  editor.icon = binder?.icon || BINDER_ICONS[0];

  $("binderDialogTitle").textContent = binder ? "Edit binder" : "New binder";
  binderNameInput.value = binder?.name || "";
  deleteBinderButton.hidden = !binder;

  refreshEditor();
  binderDialog.showModal();
}

$("binderForm").addEventListener("submit", async (event) => {
  event.preventDefault();

  const fields = {
    name: binderNameInput.value.trim(),
    color: editor.color,
    icon: editor.icon,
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

  const count = Object.keys(binder.cards).length;
  const question = count
    ? `Delete "${binder.name}" and the ${countLabel(count)} in it?`
    : `Delete "${binder.name}"?`;

  if (!confirm(question)) return;

  const ok = await attempt(
    () => deleteBinder(binder),
    "Could not delete the binder.",
  );
  if (!ok) return;

  binderDialog.close();
  if (currentView === "binder") {
    showView("collection");
  } else {
    renderCurrentView();
  }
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

  signInForm.hidden = Boolean(user) || !sb;
  $("signOutButton").hidden = !user;

  if (!sb) {
    authMessage.textContent =
      "Accounts aren't set up yet. Your binders are saved on this device.";
  } else if (authMessage.dataset.sticky !== "true") {
    authMessage.textContent = "";
  }
}

function renderSettings() {
  usernameForm.hidden = !user;
  $("passwordForm").hidden = !user;
  $("settingsMessage").hidden = Boolean(user);
  $("resetForm").hidden = Boolean(user) || !sb;

  if (user && document.activeElement !== usernameInput) {
    usernameInput.value = profile?.username || "";
  }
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

// "Forgot password?" on the login form: open the reset form in Settings
$("forgotButton").addEventListener("click", () => {
  $("resetEmail").value = $("emailInput").value.trim();
  showView("settings");
  $("resetEmail").focus();
});

$("resetForm").addEventListener("submit", (event) => {
  event.preventDefault();
  const form = event.currentTarget;

  withBusy(form, async () => {
    const { error } = await sb.auth.resetPasswordForEmail($("resetEmail").value.trim(), {
      redirectTo: appUrl(), // the link opens traq, which then asks for a new password
    });

    showToast(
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
        "Check your email and tap the link to finish creating your account.",
      );
    } else {
      setAuthMessage("");
    }
  });
});

// ---------- Version (latest commit on GitHub) ----------

const VERSION_KEY = "appVersion";

async function showVersion() {
  const label = $("appVersion");
  label.textContent = storageGet(VERSION_KEY) || "…"; // last known, while loading

  try {
    const commit = await fetchJson(
      `https://api.github.com/repos/${CONFIG.githubRepo}/commits/${CONFIG.githubBranch}`,
    );

    // First line of the commit message, e.g. "v0.00.005"; short commit id if empty
    const version =
      commit.commit?.message?.split("\n")[0].trim() || commit.sha?.slice(0, 7);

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

const AVATAR_SIZE = 384; // px of the saved picture

const crop = {
  url: "",
  size: 0, // window size in CSS px
  base: 1, // scale at which the photo just covers the window (zoom 1)
  zoom: 1,
  x: 0, // photo position (top-left) inside the window
  y: 0,
  pointers: new Map(),
  pinch: null, // { distance, zoom } at the start of a pinch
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

function openCropper(file) {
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
  const canvas = document.createElement("canvas");
  canvas.width = AVATAR_SIZE;
  canvas.height = AVATAR_SIZE;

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
      AVATAR_SIZE,
      AVATAR_SIZE,
    );

  canvas.toBlob(
    (blob) => {
      cropDialog.close();
      if (blob) {
        saveAvatar(blob);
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

  if (!changed) {
    renderProfile();
    return;
  }

  const version = ++authVersion;

  if (user) {
    // Guest binders on this device move into the account
    const guest = loadLocalBinders();

    try {
      if (guest.length) {
        await uploadBinders(guest);
        storageSet(BINDERS_KEY, "[]");
      }

      const [loadedBinders, loadedProfile] = await Promise.all([
        loadCloudBinders(),
        loadProfile(),
      ]);

      if (version !== authVersion) return;
      binders = loadedBinders;
      profile = loadedProfile;
    } catch (error) {
      console.error(error);
      if (version !== authVersion) return;
      binders = [];
      profile = { username: "", avatar_url: "" };
      showToast("Could not load your account data. Check your connection.");
    }
  } else {
    profile = null;
    binders = loadLocalBinders();
  }

  setAuthMessage("");
  renderHeadAvatar();
  refreshSearchCards();
  renderCurrentView();
}

// ---------- Tabs / views ----------

const scrollPositions = {
  home: 0,
  collection: 0,
  binder: 0,
  profile: 0,
  settings: 0,
};
let currentView = "home";
let lastMainView = "home"; // where Profile's back button returns to
const tabLastView = { home: "home", collection: "collection", profile: "profile" };

function renderCurrentView() {
  if (currentView === "collection") renderCollection();
  if (currentView === "binder") renderBinder();
  if (currentView === "profile") renderProfile();
  if (currentView === "settings") renderSettings();
}

function showView(name) {
  if (name === currentView) return;

  scrollPositions[currentView] = window.scrollY;
  if (tabOfView[currentView] !== "profile") lastMainView = currentView;
  currentView = name;
  tabLastView[tabOfView[name]] = name; // remembered per tab
  document.body.dataset.view = name; // CSS hides the top-right picture on Profile

  Object.entries(views).forEach(([key, view]) => {
    view.hidden = key !== name;
  });

  const tabName = tabOfView[name];
  tabBar.dataset.active = tabName; // slides the highlight under the active tab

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

  window.scrollTo(0, scrollPositions[name] || 0);
}

// ---------- Card details ----------

async function openCardDetails(card) {
  cardDialog.showModal();
  cardDetails.textContent = "Loading card details...";

  try {
    const fullCard = await fetchJson(
      `${CONFIG.apiBase}/${card.lang}/cards/${encodeURIComponent(card.id)}`,
    );

    renderCardDetails(fullCard, card);
  } catch (error) {
    console.error(error);
    cardDetails.textContent = "Could not load the complete card details.";
  }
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

  const source = imageUrl(fullCard, "high");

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

  const official = fullCard.set?.cardCount?.official;

  const fields = [
    ["Set", fullCard.set?.name],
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
  });
}

// ---------- Events ----------

// Wait for a pause in typing before calling the API
let searchTimer;

searchInput.addEventListener("input", () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => runSearch(), 300);
});

// Enter searches right away
searchInput.addEventListener("keydown", (event) => {
  if (event.key === "Enter") {
    clearTimeout(searchTimer);
    runSearch();
  }
});

loadMoreButton.addEventListener("click", showMoreSearchResults);

$("searchFilter").addEventListener("click", () => openFilters("search"));
$("binderFilter").addEventListener("click", () => {
  if (openBinderId) openFilters(openBinderId);
});

// A tab opens the page you were last on in it (e.g. the open binder).
// Tapping the tab you're already in goes back to its main page.
tabs.forEach((tab) => {
  tab.addEventListener("click", () => {
    const name = tab.dataset.view;
    showView(tabOfView[currentView] === name ? name : tabLastView[name]);
  });
});

$("closeDialog").addEventListener("click", () => cardDialog.close());

$("newBinder").addEventListener("click", () => openBinderEditor());
$("binderBack").addEventListener("click", () => showView("collection"));
$("editBinder").addEventListener("click", () => {
  const binder = currentBinder();
  if (binder) openBinderEditor(binder);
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

// ---------- Start ----------

buildChoices();
buildOauthButtons();
showVersion();
binders = loadLocalBinders();
renderHeadAvatar();
updateFilterBadges();
document.body.dataset.view = currentView;

if (sb) {
  // Fires once at start (saved session or none) and on every log in / out.
  // Supabase calls must not run inside this callback, hence the setTimeout.
  sb.auth.onAuthStateChange((event, session) => {
    setTimeout(async () => {
      await setUser(session?.user || null);

      // Opened from a "reset password" email: ask for the new password
      if (event === "PASSWORD_RECOVERY") {
        showView("settings");
        $("newPassword").focus();
        showToast("Choose a new password.");
      }
    }, 0);
  });
}
