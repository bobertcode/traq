// Pokémon Card Tracker, powered by the free TCGdex API (https://tcgdex.dev).
// Home = search, Collection = the cards you own.

const CONFIG = {
  apiBase: "https://api.tcgdex.net/v2",
  language: "ja", // "ja" = Japanese, "en" = English
};

const PAGE_SIZE = 60;
const OWNED_KEY = "ownedCardsV2";

// ---------- Storage (localStorage can throw in private mode) ----------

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

// ---------- Owned cards ----------
// Stored as small records (key: "<language>/<card id>") so the
// collection works without any API call.

function loadOwned() {
  try {
    const data = JSON.parse(storageGet(OWNED_KEY) || "{}");
    return data && typeof data === "object" && !Array.isArray(data) ? data : {};
  } catch {
    return {};
  }
}

let owned = loadOwned();

const ownedKey = (card) => `${card.lang}/${card.id}`;

function toggleOwned(card) {
  const key = ownedKey(card);

  if (owned[key]) {
    delete owned[key];
  } else {
    owned[key] = {
      id: card.id,
      localId: card.localId,
      name: card.name,
      image: card.image,
      lang: card.lang,
      setName: card.setName,
    };
  }

  storageSet(OWNED_KEY, JSON.stringify(owned));
}

// ---------- DOM ----------

const homeView = document.getElementById("homeView");
const collectionView = document.getElementById("collectionView");
const tabs = document.querySelectorAll(".tab");

const searchInput = document.getElementById("searchInput");
const cardGrid = document.getElementById("cardGrid");
const statusLine = document.getElementById("status");
const loadMoreButton = document.getElementById("loadMore");

const collectionGrid = document.getElementById("collectionGrid");
const collectionCount = document.getElementById("collectionCount");
const collectionMessage = document.getElementById("collectionMessage");

const cardDialog = document.getElementById("cardDialog");
const cardDetails = document.getElementById("cardDetails");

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

function createCard(card, { collection = false } = {}) {
  const element = document.createElement("article");
  element.className = "card";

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

  const number = card.localId ? `#${card.localId}` : "";
  const meta = document.createElement("div");
  meta.className = "card-meta";
  meta.textContent = (card.setName ? [card.setName, number] : [number, card.id])
    .filter(Boolean)
    .join(" · ");

  const actions = document.createElement("div");
  actions.className = "card-actions";

  const detailsButton = document.createElement("button");
  detailsButton.textContent = "Details";
  detailsButton.addEventListener("click", () => openCardDetails(card));

  const ownedButton = document.createElement("button");

  const refreshOwnedButton = () => {
    const isOwned = Boolean(owned[ownedKey(card)]);

    ownedButton.textContent = collection
      ? "Remove"
      : isOwned
        ? "Owned ✓"
        : "Add +";
    ownedButton.className = isOwned && !collection ? "owned" : "";
  };

  refreshOwnedButton();

  ownedButton.addEventListener("click", () => {
    toggleOwned(card);

    if (collection) {
      element.remove();
      updateCollectionInfo();
    } else {
      refreshOwnedButton();
    }
  });

  actions.append(detailsButton, ownedButton);
  content.append(title, meta, actions);
  element.appendChild(content);

  return element;
}

// ---------- Home: search ----------

const state = {
  query: "",
  page: 1,
  count: 0,
  hasMore: false,
  requestId: 0, // used to ignore outdated responses
};

async function runSearch({ reset = true } = {}) {
  const requestId = ++state.requestId;
  const query = reset ? searchInput.value.trim() : state.query;

  if (reset) {
    state.query = query;
    state.page = 1;
    state.count = 0;
    state.hasMore = false;
    cardGrid.replaceChildren();
  }

  // No query: back to the plain search bar in the middle
  homeView.classList.toggle("idle", !query);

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

  try {
    const url =
      `${CONFIG.apiBase}/${CONFIG.language}/cards` +
      `?name=${encodeURIComponent(query)}` +
      `&pagination:page=${state.page}&pagination:itemsPerPage=${PAGE_SIZE}`;

    const results = await fetchJson(url);

    if (requestId !== state.requestId) return;

    results.forEach((card) => {
      cardGrid.appendChild(createCard({ ...card, lang: CONFIG.language }));
    });

    state.count += results.length;

    // The API sends no total: a full page means there may be more
    state.hasMore = results.length === PAGE_SIZE;

    statusLine.textContent = state.count ? "" : "No cards found.";
  } catch (error) {
    if (requestId !== state.requestId) return;

    console.error(error);

    if (!reset) state.page -= 1; // "Load more" retries the same page

    statusLine.textContent = reset
      ? "Could not reach TCGdex. Check your connection."
      : "Could not load more cards. Try again.";
  } finally {
    if (requestId === state.requestId) {
      loadMoreButton.disabled = false;
      loadMoreButton.textContent = "Load more";
      loadMoreButton.hidden = !state.hasMore;
    }
  }
}

// ---------- Collection ----------

function updateCollectionInfo() {
  const count = Object.keys(owned).length;

  collectionCount.textContent = count
    ? `${count.toLocaleString()} ${count === 1 ? "card" : "cards"}`
    : "";

  collectionMessage.textContent = count
    ? ""
    : "Your collection is empty. Add cards from Home.";
}

function renderCollection() {
  collectionGrid.replaceChildren();

  // Newest first
  Object.values(owned)
    .reverse()
    .forEach((card) => {
      collectionGrid.appendChild(createCard(card, { collection: true }));
    });

  updateCollectionInfo();
}

// ---------- Tabs ----------

const scrollPositions = { home: 0, collection: 0 };
let currentView = "home";

function showView(name) {
  if (name === currentView) return;

  scrollPositions[currentView] = window.scrollY;
  currentView = name;

  homeView.hidden = name !== "home";
  collectionView.hidden = name !== "collection";

  tabs.forEach((tab) => {
    const active = tab.dataset.view === name;

    tab.classList.toggle("active", active);

    if (active) {
      tab.setAttribute("aria-current", "page");
    } else {
      tab.removeAttribute("aria-current");
    }
  });

  if (name === "collection") renderCollection();

  window.scrollTo(0, scrollPositions[name]);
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
  state.page += 1;
  runSearch({ reset: false });
});

tabs.forEach((tab) => {
  tab.addEventListener("click", () => showView(tab.dataset.view));
});

document.getElementById("closeDialog").addEventListener("click", () => {
  cardDialog.close();
});
