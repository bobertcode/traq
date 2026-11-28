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

const PAGE_SIZE = 30; // cards per language, per request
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
function cardRecord(card, owned = false) {
  return {
    id: card.id,
    localId: card.localId,
    name: card.name,
    image: card.image,
    lang: card.lang,
    setName: card.setName,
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

// Collected or not (stored inside the card record, so no database change needed)
async function setCardOwned(binder, key, owned) {
  const record = { ...binder.cards[key], owned };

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

  const number = card.localId ? `#${card.localId}` : "";
  const meta = document.createElement("div");
  meta.className = "card-meta";
  meta.textContent = (card.setName ? [card.setName, number] : [number, card.id])
    .filter(Boolean)
    .join(" · ");

  const actions = document.createElement("div");
  actions.className = "card-actions";

  const ownedButton = document.createElement("button");

  const refreshOwnedButton = () => {
    if (binder) {
      ownedButton.textContent = "Remove";
      ownedButton.className = "";
      // Not collected yet: shown in grey
      element.classList.toggle("missing", !binder.cards[cardKey(card)]?.owned);
      return;
    }

    const added = inAnyBinder(card);
    ownedButton.textContent = added ? "In binder ✓" : "Add +";
    ownedButton.className = added ? "owned" : "";
  };

  refreshOwnedButton();
  element.refreshOwned = refreshOwnedButton; // called after binders change

  ownedButton.addEventListener("click", async () => {
    if (!binder) {
      openPicker(card);
      return;
    }

    ownedButton.disabled = true;

    const ok = await attempt(
      () => removeCard(binder, cardKey(card)),
      "Could not remove the card. Try again.",
    );

    if (ok) {
      element.remove();
      updateBinderInfo();
    } else {
      ownedButton.disabled = false;
    }
  });

  actions.append(ownedButton);
  content.append(title, meta, actions);
  element.appendChild(content);

  addCardGestures(element, {
    onTap: () => openCardDetails(card),
    // Tap and hold inside a binder: collected <-> not collected
    onHold: binder
      ? async () => {
          const key = cardKey(card);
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
        }
      : null,
  });

  return element;
}

// Tap = onTap, tap and hold (half a second) = onHold. Buttons on the card
// keep working normally; moving the finger (scrolling) cancels both.
const HOLD_MS = 500;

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

// ---------- Home: search ----------

const state = {
  query: "",
  count: 0,
  requestId: 0, // used to ignore outdated responses
  languages: {}, // per language: { page, more }
};

function resetLanguages() {
  state.languages = Object.fromEntries(
    CONFIG.languages.map((language) => [language, { page: 1, more: true }]),
  );
}

resetLanguages();

const hasMore = () => Object.values(state.languages).some((item) => item.more);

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

async function fetchPage(language, query) {
  const { page } = state.languages[language];

  const results = await fetchJson(
    `${CONFIG.apiBase}/${language}/cards` +
      `?name=${encodeURIComponent(query)}` +
      `&pagination:page=${page}&pagination:itemsPerPage=${PAGE_SIZE}`,
  );

  if (!Array.isArray(results)) throw new Error("Unexpected response");

  return results;
}

async function runSearch({ reset = true } = {}) {
  const requestId = ++state.requestId;
  const query = reset ? searchInput.value.trim() : state.query;

  if (reset) {
    state.query = query;
    state.count = 0;
    resetLanguages();
    cardGrid.replaceChildren();
  }

  // No query: back to the logo and plain search bar in the middle
  setIdle(!query);

  if (!query) {
    statusLine.textContent = "";
    loadMoreButton.hidden = true;
    return;
  }

  if (reset) {
    statusLine.textContent = "Searching...";
    loadMoreButton.hidden = true;
  } else {
    statusLine.textContent = "";
    loadMoreButton.disabled = true;
    loadMoreButton.textContent = "Loading...";
  }

  // Only languages that may still have more results
  const active = CONFIG.languages.filter(
    (language) => state.languages[language].more,
  );

  try {
    const settled = await Promise.allSettled(
      active.map((language) => fetchPage(language, query)),
    );

    if (requestId !== state.requestId) return;

    let failed = 0;

    settled.forEach((result, index) => {
      const language = active[index];

      if (result.status === "rejected") {
        failed += 1;
        console.error(result.reason);
        return; // page stays the same, so "Load more" retries it
      }

      result.value.forEach((card) => {
        cardGrid.appendChild(createCard({ ...card, lang: language }));
      });

      state.count += result.value.length;

      // The API sends no total: a full page means there may be more
      state.languages[language].page += 1;
      state.languages[language].more = result.value.length === PAGE_SIZE;
    });

    if (!state.count) {
      statusLine.textContent = failed
        ? "Could not reach TCGdex. Check your connection."
        : "No cards found.";
    } else {
      statusLine.textContent = failed
        ? "Some results could not be loaded."
        : "";
    }
  } finally {
    if (requestId === state.requestId) {
      loadMoreButton.disabled = false;
      loadMoreButton.textContent = "Load more";
      loadMoreButton.hidden = !(state.count > 0 && hasMore());
    }
  }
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
  binderCount.textContent = collectedLabel(binder);
  binderMessage.textContent = count
    ? "Tap a card for details. Tap and hold to mark it collected."
    : "This binder is empty. Add cards from Home.";
}

function renderBinder() {
  const binder = currentBinder();

  if (!binder) {
    showView("collection");
    return;
  }

  binderTitle.textContent = binder.name;
  binderHeadCover.replaceChildren(createCover(binder, "small"));
  binderCards.replaceChildren();

  // Newest first
  Object.values(binder.cards)
    .reverse()
    .forEach((card) => binderCards.appendChild(createCard(card, { binder })));

  updateBinderInfo();
}

// ---------- Binder picker ("Add +" on a card) ----------

const pickerDialog = $("pickerDialog");
const pickerList = $("pickerList");
let pickerCard = null;

function openPicker(card) {
  pickerCard = card;
  $("pickerCardName").textContent = card.name || "";
  renderPicker();
  pickerDialog.showModal();
}

function renderPicker() {
  pickerList.replaceChildren();

  if (!binders.length) {
    const empty = document.createElement("p");
    empty.className = "muted";
    empty.textContent = "No binders yet. Make one to put this card in.";
    pickerList.appendChild(empty);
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
  $("settingsMessage").hidden = Boolean(user);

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
      ? value.join(label === "Types" || label === "Weakness" ? ", " : "\n")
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

loadMoreButton.addEventListener("click", () => {
  runSearch({ reset: false });
});

tabs.forEach((tab) => {
  tab.addEventListener("click", () => showView(tab.dataset.view));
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
  // New binder from the picker: the card goes straight into it
  openBinderEditor(null, async (binder) => {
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
document.body.dataset.view = currentView;

if (sb) {
  // Fires once at start (saved session or none) and on every log in / out.
  // Supabase calls must not run inside this callback, hence the setTimeout.
  sb.auth.onAuthStateChange((_event, session) => {
    setTimeout(() => setUser(session?.user || null), 0);
  });
}
