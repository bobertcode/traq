// traq stores: Home → Stores. Online shops (a website) and shops to visit
// (a city, an address, a Google Maps link), each as a card. Shops to visit
// can be sorted by distance (Near me) and filtered by city (Filter). Everyone
// can star favourites, show only those, sort (favourites first, name, newest)
// and copy a shop's link.
// Everyone sees them, also without an account; admins add, change and delete
// them in edit mode (supabase/schema.sql, Stores decides who may).
// A Google Maps link fills in the shop's name, address and position: full
// links hold them, short share links (maps.app.goo.gl/…) are followed first by
// supabase/functions/resolve-maps-link. The position comes from the link when
// it holds one, otherwise from OpenStreetMap (Nominatim, free, no key).
// Loaded after app.js, scans.js and social.js (uses their helpers).

const stores = {
  // [{ id, kind: "online" | "local", name, url, city, address, maps_url, note, lat, lng, created_at }]
  list: [],
  loadedAt: 0,
  loading: null,
  unavailable: false, // the Stores part of the database isn't set up yet
  error: null,
  editing: null, // the shop open in the editor (null: a new one)
  kind: "online", // kind chosen in the editor
  place: null, // position in the editor: { lat, lng, source: "saved" | "link" | "osm", label }
  editMode: false, // admins: edit buttons on the cards, + Add shop
  position: null, // where you are: { lat, lng } (only after tapping Near me)
  near: false, // Near me: shops to visit closest first (on by default once location is allowed)
  local: [], // the shops to visit shown before the city filter (for the Cities list)
  locating: false,
  favorites: new Set(), // ids of your favourite shops
  favoritesFor: null, // whose favourites are loaded: a user id or "guest"
  favoritesInCloud: false, // saved in the database (logged in) or on this device
};

const STORE_CITIES_KEY = "storeCitiesV2"; // the cities chosen in Filter
const STORE_SHOW_KEY = "storeShowV1"; // "all" | "favorites"
const STORE_SORT_KEY = "storeSortV1"; // "favorites" | "name" | "newest"
const STORE_FAVORITES_KEY = "storeFavoritesV1"; // favourites on this device (not logged in)
// Cities chosen in Filter (keys, lower case); none: all cities
let storeCityPicks = (() => {
  try {
    return new Set(JSON.parse(storageGet(STORE_CITIES_KEY) || "[]"));
  } catch {
    return new Set();
  }
})();
const saveCityPicks = () => storageSet(STORE_CITIES_KEY, JSON.stringify([...storeCityPicks]));
let storeShow = storageGet(STORE_SHOW_KEY) === "favorites" ? "favorites" : "all";
let storeSort = ["name", "newest"].includes(storageGet(STORE_SORT_KEY)) ? storageGet(STORE_SORT_KEY) : "favorites";

// ---------- Home: Search / Stores / Extras switch ----------

document.querySelectorAll("[data-switch-view]").forEach((button) => {
  button.addEventListener("click", () => showView(button.dataset.switchView));
});

// ---------- Loading ----------

async function loadStores(force = false) {
  if (!sb) return;
  if (!force && stores.loadedAt && Date.now() - stores.loadedAt < 60000) return;
  stores.loading ||= (async () => {
    const { data, error } = await sb
      .from("stores")
      .select("id, kind, name, url, city, address, maps_url, note, lat, lng, created_at")
      .order("name");
    if (error) {
      if (notSetUp(error)) {
        stores.unavailable = true;
        stores.list = [];
        return;
      }
      throw error;
    }
    stores.unavailable = false;
    stores.list = data || [];
    stores.loadedAt = Date.now();
  })().finally(() => {
    stores.loading = null;
  });
  return stores.loading;
}

// ---------- Helpers ----------

// "shop.example.com/de" → "https://shop.example.com/de"; null when it isn't a web address
function cleanUrl(text) {
  const value = (text || "").trim();
  if (!value) return "";
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(value) ? value : `https://${value}`);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    if (!url.hostname.includes(".")) return null;
    return url.href;
  } catch {
    return null;
  }
}

// Only http(s) links are ever put into a page
const safeHref = (text) => cleanUrl(text) || null;

const domainOf = (url) => {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
};

// The shop's own Maps link, or a Maps search for its name and address
function mapsLink(store) {
  const own = store.maps_url && safeHref(store.maps_url);
  if (own) return own;
  const query = [store.name, store.address, store.city].filter(Boolean).join(", ");
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
}

// The website's icon, through Google's icon service (the shop's own
// favicon.ico is often missing or tiny)
const faviconOf = (url) => `https://www.google.com/s2/favicons?sz=128&domain_url=${encodeURIComponent(url)}`;

// The same colour for the same name every time
function storeHue(name) {
  let hash = 0;
  for (const char of name) hash = (hash * 31 + char.codePointAt(0)) | 0;
  return Math.abs(hash) % 360;
}

const cityKey = (city) => (city || "").trim().toLocaleLowerCase();
const hasPosition = (store) => typeof store.lat === "number" && typeof store.lng === "number";

// Cities with shops, most shops first: [{ key, name, count }]
function storeCities(list = stores.list) {
  const cities = new Map();
  list
    .filter((store) => store.kind === "local" && store.city)
    .forEach((store) => {
      const key = cityKey(store.city);
      const entry = cities.get(key) || { key, name: store.city.trim(), count: 0 };
      entry.count += 1;
      cities.set(key, entry);
    });
  return [...cities.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

// ---------- Distance ----------

// Straight-line distance in km (not the way by road)
function distanceKm(a, b) {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h)); // Earth's diameter × …
}

// 350 m · 2.4 km · 24 km
function distanceText(km) {
  if (km < 1) return `${Math.max(10, Math.round((km * 1000) / 10) * 10)} m`;
  if (km < 10) return `${km.toLocaleString(undefined, { maximumFractionDigits: 1 })} km`;
  return `${Math.round(km).toLocaleString()} km`;
}

const storeDistance = (store) => (stores.position && hasPosition(store) ? distanceKm(stores.position, store) : null);

// Asks the phone where you are (it asks you for permission the first time)
function locateMe() {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) {
      reject(new Error("This browser can't share your location."));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (result) => resolve({ lat: result.coords.latitude, lng: result.coords.longitude }),
      (error) =>
        reject(
          new Error(
            error.code === error.PERMISSION_DENIED
              ? "Location access is off for traq. Allow it in your phone's settings to see what's near you."
              : "Couldn't find where you are. Try again in a moment.",
          ),
        ),
      { enableHighAccuracy: false, timeout: 15000, maximumAge: 5 * 60 * 1000 },
    );
  });
}

function pickSort(sort) {
  storeSort = sort;
  storageSet(STORE_SORT_KEY, sort);
  renderStores();
}

// Near me: asks where you are, then shows the shops to visit closest first.
// Once you've allowed your location it's on by default (each time Stores
// opens), unless you switched it off: that choice is kept.
const STORE_NEAR_KEY = "storeNearV1"; // "on" | "off"

async function toggleNearMe() {
  if (stores.near) {
    stores.near = false;
    storageSet(STORE_NEAR_KEY, "off");
    renderStores();
    return;
  }
  await turnOnNearMe();
}

async function turnOnNearMe({ quiet = false } = {}) {
  if (stores.locating) return;
  stores.locating = true;
  renderStores();
  try {
    stores.position = await locateMe();
    stores.near = true;
    storageSet(STORE_NEAR_KEY, "on");
  } catch (error) {
    if (!quiet) showToast(error.message);
  } finally {
    stores.locating = false;
    renderStores();
  }
}

// Opening Stores: Near me on when location is allowed (without asking again)
async function nearMeByDefault() {
  if (stores.near || stores.locating || storageGet(STORE_NEAR_KEY) === "off") return;
  let allowed = storageGet(STORE_NEAR_KEY) === "on";
  try {
    const status = await navigator.permissions?.query({ name: "geolocation" });
    if (status) allowed = status.state === "granted";
  } catch {
    // no Permissions API: go by what was chosen before
  }
  if (allowed && currentView === "stores") turnOnNearMe({ quiet: true });
}

// ---------- Favourites ----------
// Logged in (approved): the store_favorites table, so they follow you to other
// devices. Otherwise (or before the table is set up): saved on this device.

function localFavorites() {
  try {
    return new Set(JSON.parse(storageGet(STORE_FAVORITES_KEY) || "[]"));
  } catch {
    return new Set();
  }
}

async function loadFavorites() {
  const owner = cloud() ? user.id : "guest";
  if (stores.favoritesFor === owner) return;
  if (owner !== "guest") {
    const { data, error } = await sb.from("store_favorites").select("store_id");
    if (!error) {
      stores.favorites = new Set((data || []).map((row) => row.store_id));
      stores.favoritesInCloud = true;
      stores.favoritesFor = owner;
      return;
    }
    if (!notSetUp(error)) console.error(error);
  }
  stores.favorites = localFavorites();
  stores.favoritesInCloud = false;
  stores.favoritesFor = owner;
}

async function toggleFavorite(store) {
  const adding = !stores.favorites.has(store.id);
  const apply = (on) => {
    if (on) stores.favorites.add(store.id);
    else stores.favorites.delete(store.id);
  };
  apply(adding);
  renderStores();
  if (!stores.favoritesInCloud) {
    storageSet(STORE_FAVORITES_KEY, JSON.stringify([...stores.favorites]));
    return;
  }
  const ok = await attempt(async () => {
    const { error } = adding
      ? await sb.from("store_favorites").insert({ store_id: store.id })
      : await sb.from("store_favorites").delete().eq("store_id", store.id);
    if (error) throw error;
  }, "Could not save that favourite.");
  if (!ok) {
    apply(!adding);
    renderStores();
  }
}

// ---------- Sharing: copies the shop's link ----------

const storeShareLink = (store) => (store.kind === "online" ? safeHref(store.url) : (store.maps_url && safeHref(store.maps_url)) || mapsLink(store));

async function copyStoreLink(store) {
  const link = storeShareLink(store);
  if (!link) return;
  try {
    await navigator.clipboard.writeText(link);
  } catch {
    // Older browsers: copy through a hidden text field
    const field = Object.assign(document.createElement("textarea"), { value: link, readOnly: true });
    field.style.cssText = "position:fixed;opacity:0;";
    document.body.append(field);
    field.select();
    document.execCommand("copy");
    field.remove();
  }
  showToast("Link copied");
}

// ---------- Opening a shop in the maps app ----------

// A clipboard (copies the shop's link)
const SHARE_ICON =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2" /><rect x="9" y="3" width="6" height="4" rx="1" /></svg>';

// A star (favourite)
const STAR_ICON =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 3.5 2.6 5.3 5.8.8-4.2 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.2-4.1 5.8-.8z" /></svg>';

// A folded map
const MAP_ICON =
  '<svg class="store-go-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 4 3.5 6v14L9 18l6 2 5.5-2V4L15 6 9 4z" /><path d="M9 4v14M15 6v14" /></svg>';

// Phones open a maps app instead of a browser:
//  - iPhone: the app chosen in Settings → Open shops in (app.js: mapsApp).
//    iOS ignores its default navigation app for links from web apps.
//  - Android: a geo: link, which opens the default maps app.
// Computers keep the Google Maps link in a new tab.
function appleMapsUrl(store) {
  const params = new URLSearchParams({ q: store.name });
  if (hasPosition(store)) params.set("ll", `${store.lat},${store.lng}`);
  else params.set("address", [store.address, store.city].filter(Boolean).join(", "));
  return `https://maps.apple.com/?${params}`;
}

function geoUrl(store) {
  if (hasPosition(store)) return `geo:${store.lat},${store.lng}?q=${store.lat},${store.lng}(${encodeURIComponent(store.name)})`;
  return `geo:0,0?q=${encodeURIComponent([store.name, store.address, store.city].filter(Boolean).join(", "))}`;
}

// The Google Maps app, searching for the shop by name and address near its position
function googleMapsAppUrl(store) {
  const params = new URLSearchParams({ q: [store.name, store.address, store.city].filter(Boolean).join(", ") });
  if (hasPosition(store)) params.set("center", `${store.lat},${store.lng}`);
  return `comgooglemaps://?${params}`;
}

function openInMapsApp(event, store) {
  if (isApple()) {
    event.preventDefault();
    if (mapsApp !== "google") {
      window.location.href = appleMapsUrl(store);
      return;
    }
    // Google Maps not installed: nothing happens, so Apple Maps opens after a moment
    const fallback = setTimeout(() => {
      if (document.visibilityState === "visible") window.location.href = appleMapsUrl(store);
    }, 1500);
    document.addEventListener("visibilitychange", () => clearTimeout(fallback), { once: true });
    window.location.href = googleMapsAppUrl(store);
  } else if (/Android/i.test(navigator.userAgent)) {
    event.preventDefault();
    window.location.href = geoUrl(store);
  }
  // else: the Google Maps link opens in a new tab
}

// ---------- Cards ----------

function createStoreCard(store) {
  const card = el("article", `store-card ${store.kind}`);
  const href = store.kind === "online" ? safeHref(store.url) : mapsLink(store);
  const goLabel = store.kind === "online" ? `${store.name}, open the website` : `${store.name}, open in Maps`;

  // Top: icon, name, address… (a tap opens the shop like the button below)
  const link = el(href ? "a" : "div", "store-link");
  if (href) {
    link.href = href;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.setAttribute("aria-label", goLabel);
  }

  // Behind everything: the shop's icon (or letter) big, faint and cut off by the card's edges
  const letter = (store.name.trim()[0] || "?").toLocaleUpperCase();
  const mark = el("div", "store-watermark", letter);
  mark.setAttribute("aria-hidden", "true");
  mark.style.setProperty("--store-hue", String(storeHue(store.name)));
  card.append(mark);

  const top = el("div", "store-top");
  const badge = el("div", "store-badge", letter);
  badge.style.setProperty("--store-hue", String(storeHue(store.name)));
  badge.setAttribute("aria-hidden", "true");

  // The website's icon, else the first letter
  const site = store.url && safeHref(store.url);
  if (site) {
    const image = el("img");
    image.alt = "";
    image.referrerPolicy = "no-referrer";
    image.onload = () => {
      // Google's stand-in globe for sites without an icon is 16 pixels: keep the letter then
      if (image.naturalWidth <= 16) return;
      badge.textContent = "";
      badge.classList.add("icon");
      badge.append(image);
      mark.textContent = "";
      mark.classList.add("icon");
      mark.append(image.cloneNode());
    };
    image.src = faviconOf(site);
  }

  const text = el("div", "store-text");
  text.append(el("div", "store-name", store.name));
  if (store.kind === "online") {
    text.append(el("div", "store-meta", href ? domainOf(href) : ""));
  } else {
    text.append(el("div", "store-meta", [store.address, store.city].filter(Boolean).join(" · ")));
    const km = storeDistance(store);
    if (km !== null) text.append(el("div", "store-distance", `${distanceText(km)} away`));
  }
  top.append(badge, text);
  link.append(top);
  if (store.note) link.append(el("p", "store-note", store.note));
  card.append(link);

  // Bottom row, on the right: copy the link, Open in Maps / Visit website
  const actions = el("div", "store-actions");
  const share = el("button", "store-share");
  share.type = "button";
  share.innerHTML = SHARE_ICON;
  share.setAttribute("aria-label", `Copy the link to ${store.name}`);
  share.addEventListener("click", () => copyStoreLink(store));
  actions.append(share);
  if (href) {
    const go = el("a", "store-go");
    go.href = href;
    go.target = "_blank";
    go.rel = "noopener noreferrer";
    go.setAttribute("aria-label", goLabel);
    if (store.kind === "online") {
      go.textContent = "Visit website ↗";
    } else {
      go.innerHTML = MAP_ICON;
      go.append(document.createTextNode("Open in Maps"));
    }
    actions.append(go);
  }
  card.append(actions);

  // Links open in the browser / maps app, not inside traq; in edit mode a tap edits
  card.querySelectorAll("a").forEach((anchor) =>
    anchor.addEventListener("click", (event) => {
      if (stores.editMode && isAdmin) {
        event.preventDefault();
        openStoreEditor(store);
        return;
      }
      if (store.kind === "online") openOutside(event); // app.js
      else openInMapsApp(event, store);
    }),
  );

  // Top right: the star, or in edit mode the edit button
  if (isAdmin && stores.editMode) {
    const edit = el("button", "store-corner store-edit");
    edit.type = "button";
    edit.setAttribute("aria-label", `Edit ${store.name}`);
    edit.innerHTML =
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16v4z" /><path d="m13.5 6.5 4 4" /></svg>';
    edit.addEventListener("click", () => openStoreEditor(store));
    card.append(edit);
  } else {
    const favorite = stores.favorites.has(store.id);
    const star = el("button", `store-corner store-star${favorite ? " on" : ""}`);
    star.type = "button";
    star.innerHTML = STAR_ICON;
    star.setAttribute("aria-label", favorite ? `Remove ${store.name} from favourites` : `Add ${store.name} to favourites`);
    star.setAttribute("aria-pressed", String(favorite));
    star.addEventListener("click", () => toggleFavorite(store));
    card.append(star);
  }
  return card;
}

// Favourites first / name / newest; Near me: nearest first (shops without a position last)
function sortStores(list, nearest = false) {
  const byName = (a, b) => a.name.localeCompare(b.name);
  const fav = (store) => (stores.favorites.has(store.id) ? 0 : 1);
  const compare = {
    favorites: (a, b) => fav(a) - fav(b) || byName(a, b),
    name: byName,
    newest: (a, b) => String(b.created_at || "").localeCompare(String(a.created_at || "")) || byName(a, b),
    nearest: (a, b) => (storeDistance(a) ?? Infinity) - (storeDistance(b) ?? Infinity) || byName(a, b),
  }[nearest ? "nearest" : storeSort] || byName;
  return [...list].sort(compare);
}

// All / Favourites and the sort menu
function renderStoreToolbar() {
  $("storeShow").replaceChildren(
    createChip("All", storeShow === "all", () => {
      storeShow = "all";
      storageSet(STORE_SHOW_KEY, "all");
      renderStores();
    }),
    createChip(`★ Favourites · ${stores.list.filter((store) => stores.favorites.has(store.id)).length}`, storeShow === "favorites", () => {
      storeShow = "favorites";
      storageSet(STORE_SHOW_KEY, "favorites");
      renderStores();
    }),
  );
  $("storeSort").value = storeSort;
}

// ---------- The Stores page ----------

async function renderStores() {
  if (currentView !== "stores") return;
  if (!isAdmin) stores.editMode = false;
  const editing = stores.editMode;
  $("editStores").hidden = !isAdmin;
  $("editStores").textContent = editing ? "Done" : "Edit";
  $("editStores").classList.toggle("primary-pill", editing);
  $("editStores").setAttribute("aria-pressed", String(editing));
  $("storesView").classList.toggle("editing", editing);
  $("addStore").hidden = !editing;
  const message = $("storesMessage");

  if (!sb) {
    showStoresMessage("Stores aren't set up in this copy of traq.");
    return;
  }

  if (!stores.loadedAt && !stores.unavailable) showStoresMessage("Loading shops…");
  try {
    await loadStores();
    stores.error = null;
  } catch (error) {
    console.error(error);
    stores.error = error;
  }
  if (currentView !== "stores") return;

  if (stores.error && !stores.list.length) {
    showStoresMessage(withReason("Couldn't load the shops. Check your connection and try again.", stores.error));
    return;
  }
  if (stores.unavailable) {
    showStoresMessage(
      isAdmin
        ? "Stores needs a database update first: run supabase/schema.sql in Supabase (SQL Editor)."
        : "No shops yet.",
    );
    return;
  }

  try {
    await loadFavorites();
  } catch (error) {
    console.error(error);
  }
  if (currentView !== "stores") return;

  if (!stores.list.length) {
    $("storesToolbar").hidden = true;
    const hint = editing ? "Tap + Add shop to add the first one." : "Tap Edit to add the first one.";
    showStoresMessage(isAdmin ? `No shops yet. ${hint}` : "No shops yet.");
    return;
  }

  $("storesToolbar").hidden = false;
  renderStoreToolbar();

  const visible = storeShow === "favorites" ? stores.list.filter((store) => stores.favorites.has(store.id)) : stores.list;
  const online = sortStores(visible.filter((store) => store.kind === "online"));
  const local = visible.filter((store) => store.kind === "local");

  if (!online.length && !local.length) {
    showStoresMessage("No favourites yet. Tap the star on a shop to add it here.");
    return;
  }
  message.hidden = true;
  $("storePages").hidden = false;
  const favoritesOnly = storeShow === "favorites";

  // Online shops
  $("onlineStoresCount").textContent = String(online.length);
  $("onlineStoresEmpty").hidden = online.length > 0;
  $("onlineStoresEmpty").textContent = favoritesOnly ? "No favourite online shops yet." : "No online shops yet.";
  $("onlineStores").replaceChildren(...online.map(createStoreCard));

  // Shops to visit: Near me and the cities chosen in Filter
  $("localStoresCount").textContent = String(local.length);
  $("localStoresEmpty").hidden = local.length > 0;
  $("localStoresEmpty").textContent = favoritesOnly ? "No favourite shops to visit yet." : "No shops to visit yet.";
  stores.local = local;
  const cities = storeCities(local);
  // Chosen cities without (favourite) shops right now don't filter anything
  const picks = cities.filter((city) => storeCityPicks.has(city.key));

  const anyPosition = local.some(hasPosition);
  if (!anyPosition) stores.near = false;
  $("storeNear").hidden = !anyPosition;
  $("storeMapOpen").hidden = !stores.list.some((store) => store.kind === "local" && hasPosition(store));
  $("storeNear").setAttribute("aria-pressed", String(stores.near));
  $("storeNearLabel").textContent = stores.locating ? "Finding you…" : "Near me";

  $("storeFilter").hidden = !local.length;
  $("storeFilter").setAttribute("aria-pressed", String(picks.length > 0));
  $("storeFilterLabel").textContent = !picks.length ? "Filter" : picks.length === 1 ? picks[0].name : `${picks.length} cities`;

  const shown = picks.length ? local.filter((store) => picks.some((city) => city.key === cityKey(store.city))) : local;
  $("localStores").replaceChildren(...sortStores(shown, stores.near && Boolean(stores.position)).map(createStoreCard));
  markStorePage();
  if (cityDialog.open) renderCityList();
}

// ---------- Filter: cities ----------

const cityDialog = $("cityDialog");
const foldText = (text) => (text || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase();

function renderCityList() {
  const query = foldText($("citySearch").value.trim());
  const cities = storeCities(stores.local).filter((city) => !query || foldText(city.name).includes(query));
  if (!cities.length) {
    $("cityList").replaceChildren(el("p", "muted social-note", query ? "No city with shops matches that." : "No cities yet."));
    return;
  }
  $("cityList").replaceChildren(
    ...cities.map((city) => {
      const picked = storeCityPicks.has(city.key);
      const row = el("button", "picker-item city-row");
      row.type = "button";
      row.setAttribute("aria-pressed", String(picked));
      row.append(
        el("span", "picker-name", city.name),
        el("span", "muted city-count", `${city.count} ${city.count === 1 ? "shop" : "shops"}`),
        el("span", "picker-check", picked ? "✓" : ""),
      );
      row.addEventListener("click", () => {
        if (storeCityPicks.has(city.key)) storeCityPicks.delete(city.key);
        else storeCityPicks.add(city.key);
        saveCityPicks();
        renderStores(); // also redraws this list
      });
      return row;
    }),
  );
}

$("storeFilter").addEventListener("click", () => {
  $("citySearch").value = "";
  renderCityList();
  cityDialog.showModal();
});
$("citySearch").addEventListener("input", renderCityList);
$("cityClear").addEventListener("click", () => {
  storeCityPicks.clear();
  saveCityPicks();
  renderStores();
  cityDialog.close();
});
$("cityDone").addEventListener("click", () => cityDialog.close());
$("storeNear").addEventListener("click", toggleNearMe);

// ---------- Map: shops to visit near you ----------
// A map (Leaflet + OpenStreetMap tiles, loaded the first time it opens) with
// where you are, a circle and a pin for each shop inside it. How far the
// circle reaches starts at Settings → Map distance (10 km unless changed);
// the slider in the map changes it for that look only, pins coming and going.

const STORE_MAP_RADIUS_KEY = "storeMapRadiusV1"; // km (app.js: SYNCED_SETTINGS)
const STORE_MAP_RADIUS_MIN = 1;
const STORE_MAP_RADIUS_MAX = 40;
const STORE_MAP_RADIUS_DEFAULT = 10;
const clampRadius = (km) => Math.min(STORE_MAP_RADIUS_MAX, Math.max(STORE_MAP_RADIUS_MIN, Math.round(km) || STORE_MAP_RADIUS_DEFAULT));
const defaultMapRadius = () => {
  const saved = Number(storageGet(STORE_MAP_RADIUS_KEY));
  return saved ? clampRadius(saved) : STORE_MAP_RADIUS_DEFAULT;
};
const storeMapDialog = $("storeMapDialog");
let leafletLoading = null;
let storeMap = null; // { map, layer, circle, markers: Map(store id → marker) }
let storeMapRadius = STORE_MAP_RADIUS_DEFAULT; // km, while the map is open

function loadLeaflet() {
  if (window.L) return Promise.resolve();
  leafletLoading ||= new Promise((resolve, reject) => {
    const css = Object.assign(document.createElement("link"), {
      rel: "stylesheet",
      href: "https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.css",
    });
    const script = Object.assign(document.createElement("script"), {
      src: "https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.js",
    });
    // Both the script and its styles (tiles are placed by the styles)
    const loaded = (node) =>
      new Promise((done, fail) => {
        node.onload = done;
        node.onerror = fail;
      });
    document.head.append(css, script);
    Promise.all([loaded(css), loaded(script)]).then(
      () => resolve(),
      () => {
        leafletLoading = null;
        css.remove();
        script.remove();
        reject(new Error("Couldn't load the map. Check your connection and try again."));
      },
    );
  });
  return leafletLoading;
}

const storePin = () =>
  L.divIcon({ className: "store-pin", html: "<span></span>", iconSize: [28, 28], iconAnchor: [14, 28], popupAnchor: [0, -26] });

function storePopup(store, km) {
  const box = el("div", "store-popup");
  box.append(el("strong", "", store.name));
  const where = [store.address, store.city].filter(Boolean).join(", ");
  if (where) box.append(el("div", "", where));
  box.append(el("div", "store-popup-distance", `${distanceText(km)} away`));
  const link = el("a", "store-popup-link", "Open in maps ↗");
  link.href = mapsLink(store);
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.addEventListener("click", (event) => openInMapsApp(event, store));
  box.append(link);
  return box;
}

// Pins for the shops inside the circle: new ones pop in, ones outside go
function drawStoreMap({ fit = true } = {}) {
  const position = stores.position;
  if (!storeMap || !position) return;
  const { map, layer, circle, markers } = storeMap;
  const km = storeMapRadius;
  $("storeMapRadius").value = String(km);
  $("storeMapRadiusValue").textContent = `${km} km`;
  circle.setRadius(km * 1000);

  const nearby = stores.list
    .filter((store) => store.kind === "local" && hasPosition(store))
    .map((store) => ({ store, km: distanceKm(position, store) }))
    .filter((item) => item.km <= km);
  const inside = new Set(nearby.map((item) => item.store.id));
  markers.forEach((marker, id) => {
    if (inside.has(id)) return;
    layer.removeLayer(marker);
    markers.delete(id);
  });
  nearby.forEach(({ store, km: away }) => {
    if (markers.has(store.id)) return;
    const marker = L.marker([store.lat, store.lng], { icon: storePin(), title: store.name })
      .bindPopup(() => storePopup(store, away))
      .addTo(layer);
    markers.set(store.id, marker);
  });

  $("storeMapInfo").textContent = nearby.length
    ? `${nearby.length} ${nearby.length === 1 ? "shop" : "shops"} within ${km} km`
    : `No shops within ${km} km of you yet.`;
  if (fit) map.fitBounds(L.latLng(position.lat, position.lng).toBounds(km * 2000), { padding: [8, 8] });
}

async function openStoreMap() {
  const info = $("storeMapInfo");
  info.textContent = stores.position ? "Loading the map…" : "Finding you…";
  storeMapRadius = defaultMapRadius();
  $("storeMapRadius").value = String(storeMapRadius);
  $("storeMapRadiusValue").textContent = `${storeMapRadius} km`;
  storeMapDialog.showModal();
  let position;
  try {
    [position] = await Promise.all([stores.position ? stores.position : locateMe(), loadLeaflet()]);
  } catch (error) {
    info.textContent = error.message;
    return;
  }
  stores.position = position;
  if (!storeMapDialog.open) return;

  if (!storeMap) {
    const map = L.map($("storeMap"), { zoomControl: true, attributionControl: true });
    // OpenStreetMap's own map (free, no key); style.css turns it dark
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
    }).addTo(map);
    storeMap = { map, layer: L.layerGroup().addTo(map), circle: null, markers: new Map() };
  }
  const { map, layer } = storeMap;
  layer.clearLayers();
  storeMap.markers.clear();

  // The map needs a view before anything can be drawn on it
  const here = [position.lat, position.lng];
  map.fitBounds(L.latLng(here).toBounds(storeMapRadius * 2000), { padding: [8, 8] });
  storeMap.circle = L.circle(here, {
    radius: storeMapRadius * 1000,
    color: "#f87171",
    weight: 1.5,
    fillColor: "#f87171",
    fillOpacity: 0.06,
    interactive: false,
  }).addTo(layer);
  L.circleMarker(here, { radius: 8, color: "white", weight: 3, fillColor: "#3b82f6", fillOpacity: 1 })
    .bindTooltip("You are here")
    .addTo(layer);
  drawStoreMap({ fit: false });

  // The dialog has its size now: let the map measure itself, then show the circle
  requestAnimationFrame(() => {
    map.invalidateSize();
    drawStoreMap();
  });
}

// The slider in the map: pins follow as it moves, the view settles when let go
$("storeMapRadius").addEventListener("input", (event) => {
  storeMapRadius = clampRadius(Number(event.target.value));
  drawStoreMap({ fit: false });
});
$("storeMapRadius").addEventListener("change", () => drawStoreMap());

// Settings → Map distance: where the map's circle starts
function renderMapRadiusSetting() {
  const km = defaultMapRadius();
  $("mapRadiusSetting").value = String(km);
  $("mapRadiusSettingValue").textContent = `${km} km`;
}
$("mapRadiusSetting").addEventListener("input", (event) => {
  const km = clampRadius(Number(event.target.value));
  storageSet(STORE_MAP_RADIUS_KEY, String(km));
  $("mapRadiusSettingValue").textContent = `${km} km`;
});
renderMapRadiusSetting();

$("storeMapOpen").addEventListener("click", openStoreMap);
$("storeMapClose").addEventListener("click", () => storeMapDialog.close());

// ---------- Swiping between the two pages ----------

const storePages = $("storePages");

// The page you're on (the other one is dimmed where it peeks in)
function markStorePage() {
  const pages = [...storePages.children];
  const step = pages[1] ? pages[1].offsetLeft - pages[0].offsetLeft : 0;
  const index = step && storePages.scrollWidth > storePages.clientWidth + 1 ? Math.round(storePages.scrollLeft / step) : -1;
  pages.forEach((page, i) => page.classList.toggle("away", index !== -1 && i !== index));
}

storePages.addEventListener("scroll", markStorePage, { passive: true });
window.addEventListener("resize", markStorePage);

// Tapping the peeking page (or the jump button in a heading) moves there
function showStorePage(index) {
  const page = storePages.children[index];
  if (!page) return;
  storePages.scrollTo({
    left: index === 0 ? 0 : storePages.scrollWidth,
    behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
  });
}

document.querySelectorAll(".store-page-jump").forEach((button) =>
  button.addEventListener("click", () => showStorePage(Number(button.dataset.page))),
);

// A tap on the dimmed, peeking page brings it in instead of opening a shop
storePages.addEventListener(
  "click",
  (event) => {
    const page = event.target.closest(".store-page.away");
    if (!page) return;
    event.preventDefault();
    event.stopPropagation();
    showStorePage([...storePages.children].indexOf(page));
  },
  true,
);

function showStoresMessage(text) {
  $("storesMessage").textContent = text;
  $("storesMessage").hidden = false;
  $("storePages").hidden = true;
}

// ---------- Finding a shop's position ----------

// Full Google Maps links hold the position: "!3d52.52!4d13.40" is the place
// itself, "@52.52,13.40" the middle of the map, "?q=52.52,13.40" a pin.
function positionFromLink(link) {
  if (!link) return null;
  let text = link;
  try {
    text = decodeURIComponent(link);
  } catch {}
  const match =
    text.match(/!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/) ||
    text.match(/@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/) ||
    text.match(/[?&](?:q|query|ll|center|destination)=(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)/);
  if (!match) return null;
  const lat = Number(match[1]);
  const lng = Number(match[2]);
  return Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat, lng } : null;
}

// Short share links only redirect to the full Maps address
function isShortMapsLink(link) {
  try {
    const url = new URL(link);
    return url.hostname === "maps.app.goo.gl" || url.hostname === "g.co" || (url.hostname === "goo.gl" && url.pathname.startsWith("/maps"));
  } catch {
    return false;
  }
}

// The full address a short link leads to (supabase/functions/resolve-maps-link)
async function resolveShortLink(link) {
  const { data, error } = await sb.functions.invoke("resolve-maps-link", { body: { url: link } });
  if (error) {
    let reason = error.message;
    try {
      reason = (await error.context?.json())?.error || reason;
    } catch {}
    const failure = new Error(reason);
    // Not deployed yet (or no connection to it)
    failure.unreachable = ["FunctionsFetchError", "FunctionsRelayError"].includes(error.name) || error.context?.status === 404;
    throw failure;
  }
  return data.url;
}

// What a full Maps link says about the shop: { position, name, street, postcode, city }.
// Share links look like "maps.google.com?q=Kofuku.de - Anime Geschäft, Tauentzienstraße 8, 10789 Berlin",
// shop pages like ".../maps/place/Kofuku.de/@52.50,13.33,17z/...!3d52.50!4d13.33".
function readMapsLink(link) {
  const info = { position: positionFromLink(link) };
  let url;
  try {
    url = new URL(link);
  } catch {
    return info;
  }
  const placeName = url.pathname.match(/\/maps\/place\/([^/@]+)/);
  const query = url.searchParams.get("q") || url.searchParams.get("query") || "";
  if (query && !/^-?\d+(\.\d+)?,\s*-?\d+(\.\d+)?$/.test(query)) {
    const parts = query.split(",").map((part) => part.trim()).filter(Boolean);
    // "10789 Berlin": the part with the postcode is the city, the one before it the street
    let cityAt = -1;
    for (let i = parts.length - 1; i > 0; i--) {
      if (/(^|\s)\d{4,5}(\s|$)/.test(parts[i])) {
        cityAt = i;
        break;
      }
    }
    if (cityAt === -1 && parts.length >= 3) cityAt = parts.length - 1;
    if (cityAt > 0) {
      const postcode = parts[cityAt].match(/\d{4,5}/)?.[0] || "";
      info.city = parts[cityAt]
        .replace(/\d{4,5}/, "")
        .trim()
        .replace(/^(Bezirk|Stadtbezirk|Ortsteil|Stadtteil)\s+/i, ""); // Google: "10318 Bezirk Lichtenberg"
      info.postcode = postcode;
      info.street = cityAt >= 2 ? parts[cityAt - 1] : "";
      info.name = parts.slice(0, Math.max(1, cityAt - 1)).join(", ");
    } else {
      info.name = parts[0];
    }
  }
  if (placeName) info.name = decodeURIComponent(placeName[1].replace(/\+/g, " "));
  // "Kofuku.de - Anime Geschäft - Berlin" → "Kofuku.de - Anime Geschäft" (the city shows on its own)
  if (info.name && info.city && info.name.toLocaleLowerCase().endsWith(` - ${info.city.toLocaleLowerCase()}`)) {
    info.name = info.name.slice(0, -(info.city.length + 3)).trim();
  }
  return info;
}

// OpenStreetMap's search (Nominatim). Its rules: at most one request a second,
// so requests wait for each other.
let nominatimQueue = Promise.resolve();
let nominatimLast = 0;

function nominatim(path, params) {
  const request = nominatimQueue.then(async () => {
    const wait = nominatimLast + 1100 - Date.now();
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    nominatimLast = Date.now();
    const query = new URLSearchParams({ format: "jsonv2", addressdetails: "1", extratags: "1", ...params });
    const response = await fetch(`https://nominatim.openstreetmap.org/${path}?${query}`, {
      headers: { "Accept-Language": navigator.language || "en" },
    });
    if (!response.ok) throw new Error(`OpenStreetMap answered ${response.status}`);
    return response.json();
  });
  nominatimQueue = request.catch(() => {});
  return request;
}

// "Hauptstraße 12" and "Berlin" from an OpenStreetMap address
function readOsmAddress(address = {}) {
  const street = [address.road || address.pedestrian || address.footway, address.house_number].filter(Boolean).join(" ");
  const city = address.city || address.town || address.village || address.municipality || "";
  return { street, city };
}

// A website recorded in OpenStreetMap for a place
const osmWebsite = (tags = {}) => cleanUrl(tags.website || tags["contact:website"] || tags.url || "") || "";

// ---------- Finding a shop's website ----------

// "Kofuku.de - Anime Geschäft" → "kofuku.de"
const nameKey = (name) => (name || "").toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

function namesMatch(a, b) {
  const x = nameKey(a);
  const y = nameKey(b);
  if (!x || !y) return false;
  if (x.includes(y) || y.includes(x)) return true;
  const first = (text) => text.split(" ").find((word) => word.length >= 5);
  return Boolean(first(x)) && first(x) === first(y);
}

// Overpass (OpenStreetMap's data, free). The servers are sometimes full, so a
// second one is asked when the first doesn't answer within 6 seconds.
const OVERPASS_SERVERS = ["https://overpass-api.de/api/interpreter", "https://maps.mail.ru/osm/tools/overpass/api/interpreter"];

async function overpass(query) {
  for (const server of OVERPASS_SERVERS) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6000);
    try {
      const response = await fetch(server, { method: "POST", body: new URLSearchParams({ data: query }), signal: controller.signal });
      if (response.ok) return await response.json();
    } catch (error) {
      console.error(error);
    } finally {
      clearTimeout(timer);
    }
  }
  return null;
}

// Places near the shop with a website and a matching name (shops, cafés…,
// not districts or bus stops, whose names would match "… Berlin")
async function websiteNearby(name, position) {
  const data = await overpass(
    `[out:json][timeout:8];nw(around:80,${position.lat},${position.lng})[name][~"^(website|contact:website|url)$"~"."];out tags 40;`,
  );
  const match = (data?.elements || []).find(
    (element) =>
      !["boundary", "place", "public_transport", "highway", "railway"].some((key) => element.tags?.[key]) &&
      namesMatch(element.tags?.name, name),
  );
  return match ? osmWebsite(match.tags) : "";
}

// A web address in the name itself: "Kofuku.de - Sammelkarten…" → https://kofuku.de/
function websiteInName(name) {
  const match = (name || "").match(/\b([a-z0-9][a-z0-9-]*(?:\.[a-z0-9-]+)*\.(?:de|com|net|org|eu|shop|store|at|ch|nl|fr|it|es|co\.uk|uk|io|jp))\b/i);
  return match ? cleanUrl(match[1].toLowerCase()) || "" : "";
}

// { lat, lng, source: "link" | "osm", street, city, name?, website? } or null
async function findStorePosition({ name, address, postcode, city, position }) {
  city = districtless(city);
  if (position) {
    let found = {};
    try {
      const place = await nominatim("reverse", { lat: position.lat, lon: position.lng, zoom: "18" });
      const isPlace = ["shop", "amenity", "leisure", "tourism", "craft", "office"].includes(place.category) && place.name;
      found = {
        ...readOsmAddress(place.address),
        name: isPlace ? place.name : "",
        website: isPlace && (!name || namesMatch(place.name, name)) ? osmWebsite(place.extratags) : "",
      };
    } catch (error) {
      console.error(error); // the position is enough
    }
    return { ...position, source: "link", ...found };
  }

  // The shop by name first (OpenStreetMap knows many shops), then just the address
  const place = [postcode, city].filter(Boolean).join(" ");
  const queries = [
    [name, address, place],
    [address, place],
    [name, place],
  ]
    .filter((parts) => parts[0] && parts[parts.length - 1])
    .map((parts) => parts.filter(Boolean).join(", "));
  const fromNominatim = (hit) => {
    const website = namesMatch(hit.name, name) ? osmWebsite(hit.extratags) : "";
    return { lat: Number(hit.lat), lng: Number(hit.lon), source: "osm", ...readOsmAddress(hit.address), website };
  };
  for (const q of [...new Set(queries)]) {
    const hit = (await nominatim("search", { q, limit: "1" }))?.[0];
    if (hit) return fromNominatim(hit);
  }

  // OpenStreetMap is strict about how an address is written: try it tidied up
  // ("Hauptstr. 12a, 2. OG" → "Hauptstraße 12"), then field by field
  const tidy = tidyAddress(address);
  const zip = postcode || tidy.postcode;
  if (tidy.street) {
    const tidied = [tidy.street, [zip, city].filter(Boolean).join(" ")].filter(Boolean).join(", ");
    if (city && !queries.includes(tidied)) {
      const hit = (await nominatim("search", { q: tidied, limit: "1" }))?.[0];
      if (hit) return fromNominatim(hit);
    }
    if (city || zip) {
      const params = { street: tidy.street, limit: "1" };
      if (city) params.city = city;
      if (zip) params.postalcode = zip;
      const hit = (await nominatim("search", params))?.[0];
      if (hit) return fromNominatim(hit);
    }
  }

  // Last try: Photon (also OpenStreetMap, free, no key), which forgives
  // typos and odd spellings; only a hit in the right city counts
  for (const q of [[tidy.street || address, zip, city], [name, city]].map((parts) => parts.filter(Boolean).join(", "))) {
    if (!q || !(city || zip)) continue;
    try {
      const hit = await photon(q, city, zip);
      if (hit) return hit;
    } catch (error) {
      console.error(error);
    }
  }
  return null;
}

// "Bezirk Lichtenberg" → "Lichtenberg" (how Google names Berlin's districts)
const districtless = (city = "") => city.trim().replace(/^(Bezirk|Stadtbezirk|Ortsteil|Stadtteil)\s+/i, "");

// "Hauptstr. 12a-14, 2. OG, 10115 Berlin" → { street: "Hauptstraße 12", postcode: "10115" }
function tidyAddress(text = "") {
  const parts = text.split(",").map((part) => part.trim()).filter(Boolean);
  const postcode = (text.match(/\b\d{4,5}\b(?=\s+\p{L})/u) || [""])[0];
  // The part with the street: a word and a house number
  const streetPart = parts.find((part) => /\p{L}.*\d/u.test(part) && !/^\d{4,5}\s/.test(part)) || parts[0] || "";
  const street = streetPart
    .replace(/(str)\.(?=\s|\d|$)/i, "$1aße")
    .replace(/(\d+)\s*[a-z]?(\s*[-–/]\s*\d+\s*[a-z]?)?\s*$/i, "$1")
    .replace(/\s+/g, " ")
    .trim();
  return { street: /\d/.test(street) ? street : "", postcode };
}

// Photon geocoder (photon.komoot.io): { lat, lng, source: "osm", street, city } or null.
// Only a hit in the city (or with the postcode) counts.
async function photon(q, city, postcode = "") {
  const response = await fetch(`https://photon.komoot.io/api/?${new URLSearchParams({ q, limit: "3" })}`);
  if (!response.ok) throw new Error(`Photon answered ${response.status}`);
  const data = await response.json();
  const want = foldText(city);
  const hit = (data?.features || []).find((feature) => {
    const p = feature.properties || {};
    if (postcode && p.postcode === postcode) return true;
    return [p.city, p.town, p.village, p.locality, p.district, p.county, p.state]
      .filter(Boolean)
      .some((place) => foldText(place).includes(want) || want.includes(foldText(place)));
  });
  if (!hit) return null;
  const p = hit.properties || {};
  const [lng, lat] = hit.geometry.coordinates;
  return {
    lat,
    lng,
    source: "osm",
    street: [p.street, p.housenumber].filter(Boolean).join(" "),
    city: p.city || p.town || p.village || "",
    website: "",
  };
}

// ---------- Online shops: name from the website ----------

// "www.kofuku.de" → "Kofuku", "shop.example.co.uk" → "Example"
function nameFromDomain(url) {
  try {
    const parts = new URL(url).hostname.replace(/^www\./, "").split(".");
    if (parts.length < 2) return "";
    const short = parts.length > 2 && parts[parts.length - 2].length <= 3; // co.uk, com.au…
    const base = parts[parts.length - (short ? 3 : 2)] || parts[0];
    return base.charAt(0).toLocaleUpperCase() + base.slice(1);
  } catch {
    return "";
  }
}

// The shop's own name and description, read from its page by
// supabase/functions/site-info (browsers can't read other sites themselves)
async function fetchSiteInfo(url) {
  const { data, error } = await sb.functions.invoke("site-info", { body: { url } });
  if (error) {
    let reason = error.message;
    try {
      reason = (await error.context?.json())?.error || reason;
    } catch {}
    const failure = new Error(reason);
    failure.unreachable = ["FunctionsFetchError", "FunctionsRelayError"].includes(error.name) || error.context?.status === 404;
    throw failure;
  }
  return data;
}

function showSiteInfo(text) {
  $("storeSiteInfo").textContent = text;
  $("storeSiteInfo").hidden = stores.kind !== "online" || !text;
}

let siteLookupId = 0;

async function lookUpSite() {
  const url = cleanUrl($("storeUrl").value);
  if (!url) {
    showSiteInfo(url === null ? "That doesn't look like a web address." : "Paste the shop's website first.");
    return;
  }
  const id = ++siteLookupId;
  const fill = (field, value) => {
    const input = $(field);
    if (!value || (input.value.trim() && input.value !== input.dataset.auto)) return;
    input.value = value;
    input.dataset.auto = value;
  };
  $("storeSiteLookup").disabled = true;
  showSiteInfo("Reading the website…");
  let info = null;
  let problem = "";
  try {
    info = await fetchSiteInfo(url);
  } catch (error) {
    console.error(error);
    problem = error.unreachable
      ? "Reading websites needs a one-time setup (supabase/functions/site-info), so the name comes from the web address."
      : `Couldn't read the website (${error.message}), so the name comes from the web address.`;
  }
  if (id !== siteLookupId) return;
  $("storeSiteLookup").disabled = false;
  fill("storeName", info?.name || nameFromDomain(url));
  fill("storeNote", info?.description);
  showSiteInfo(problem || (info?.name ? `Found: ${info.name}. Change anything you like.` : "The website has no name in it, so it comes from the web address."));
}

$("storeSiteLookup").addEventListener("click", lookUpSite);
// A pasted website fills in the rest right away (online shops)
$("storeUrl").addEventListener("change", () => {
  if (stores.kind === "online" && cleanUrl($("storeUrl").value)) lookUpSite();
});

// ---------- Admins: adding and editing shops ----------

const storeDialog = $("storeDialog");
let lookupId = 0;

function setStoreKind(kind) {
  stores.kind = kind;
  $("storeKind").replaceChildren(
    createChip("Online shop", kind === "online", () => setStoreKind("online")),
    createChip("Shop to visit", kind === "local", () => setStoreKind("local")),
  );
  $("storeLocalFields").hidden = kind !== "local";
  $("storeLinkFields").hidden = kind !== "local";
  $("storeUrlLabel").textContent = kind === "online" ? "Website" : "Website (optional)";
  // Online shops: the website comes first (Fill in gets the name). Shops to visit: after the name.
  const site = $("storeSiteFields");
  if (kind === "online") $("storeLinkFields").before(site);
  else $("storeName").closest(".field").after(site);
  $("storeSiteLookupRow").hidden = kind !== "online";
  $("storeSiteInfo").hidden = kind !== "online" || !$("storeSiteInfo").textContent;
}

// The Coordinates field: "52.4802, 13.5212", "52.4802 13.5212" or a link with them.
// null when empty, false when it can't be read.
function readCoords(text) {
  const value = (text || "").trim();
  if (!value) return null;
  const pair = value.match(/^(-?\d+(?:[.,]\d+)?)\s*[,; ]\s*(-?\d+(?:[.,]\d+)?)$/);
  const position = pair
    ? { lat: Number(pair[1].replace(",", ".")), lng: Number(pair[2].replace(",", ".")) }
    : positionFromLink(value);
  if (!position || Math.abs(position.lat) > 90 || Math.abs(position.lng) > 180) return false;
  return position;
}
const coordsText = (place) => `${place.lat.toFixed(6)}, ${place.lng.toFixed(6)}`;

// Under the Find location button: whether the shop's position is known
function showPlaceInfo(text) {
  const place = stores.place;
  const from = { saved: "", link: " (from the Maps link)", osm: " (OpenStreetMap)", typed: " (your coordinates)" };
  $("storePlaceInfo").textContent =
    text ??
    (place
      ? `📍 Position found${from[place.source] || ""}, so the distance shows on the card.`
      : "Paste the shop's Google Maps link and tap Find location: the name, website, city, address and position are filled in.");
}

function openStoreEditor(store = null) {
  if (!isAdmin) return;
  stores.editing = store;
  $("storeDialogTitle").textContent = store ? "Edit shop" : "New shop";
  $("storeName").value = store?.name || "";
  $("storeUrl").value = store?.url || "";
  // A new shop to visit starts in the city you're looking at
  const onlyCity = storeCityPicks.size === 1 ? [...storeCityPicks][0] : "";
  const currentCity = storeCities().find((city) => city.key === onlyCity)?.name || "";
  $("storeCity").value = store ? store.city || "" : currentCity;
  $("storeAddress").value = store?.address || "";
  $("storeMaps").value = store?.maps_url || "";
  $("storeNote").value = store?.note || "";
  // Filled in by Find location (replaced by the next lookup, unless you changed it)
  AUTO_FIELDS.forEach((id) => delete $(id).dataset.auto);
  if (!store && currentCity) $("storeCity").dataset.auto = currentCity;
  lookupId += 1; // a lookup still running belongs to the shop opened before
  siteLookupId += 1;
  $("storeSiteLookup").disabled = false;
  showSiteInfo(store ? "" : "Paste the shop's website and tap Fill in: the name and a note are filled in.");
  $("storeLookup").disabled = false;
  stores.place = store && hasPosition(store) ? { lat: store.lat, lng: store.lng, source: "saved" } : null;
  $("storeCoords").value = stores.place ? coordsText(stores.place) : "";
  showPlaceInfo();
  $("deleteStore").hidden = !store;
  $("storeError").hidden = true;
  $("storeCityList").replaceChildren(...storeCities().map((city) => Object.assign(document.createElement("option"), { value: city.name })));
  setStoreKind(store?.kind || (storeCityPicks.size ? "local" : stores.kind));
  storeDialog.showModal();
  if (!store) $(stores.kind === "local" ? "storeMaps" : "storeUrl").focus();
}

const AUTO_FIELDS = ["storeName", "storeUrl", "storeCity", "storeAddress", "storeNote"];

// Reads the Maps link (following a short one), fills in the empty fields
// and finds the position. Returns false when no position was found.
async function lookUpPlace() {
  const id = ++lookupId;
  // Coordinates typed in are the position: nothing to look up
  const typed = readCoords($("storeCoords").value);
  if (typed && stores.place?.source === "typed") {
    showPlaceInfo();
    return true;
  }
  const mapsUrl = cleanUrl($("storeMaps").value) || "";
  // Fills a field that's empty or still holds what the last lookup put there
  const fill = (field, value) => {
    const input = $(field);
    if (!value || (input.value.trim() && input.value !== input.dataset.auto)) return;
    input.value = value;
    input.dataset.auto = value;
  };
  $("storeLookup").disabled = true;
  try {
    let info = {};
    let linkProblem = "";
    if (mapsUrl) {
      let full = mapsUrl;
      if (isShortMapsLink(mapsUrl)) {
        showPlaceInfo("Opening the short link…");
        try {
          full = await resolveShortLink(mapsUrl);
        } catch (error) {
          console.error(error);
          full = "";
          linkProblem = error.unreachable
            ? "Short links need a one-time setup (supabase/functions/resolve-maps-link). "
            : `Couldn't open the short link (${error.message}). `;
        }
        if (id !== lookupId) return false;
      }
      if (full) info = readMapsLink(full);
    }

    // What the link says goes into the fields you haven't changed yourself
    fill("storeName", info.name);
    fill("storeAddress", info.street);
    fill("storeCity", info.city);

    const name = $("storeName").value.trim();
    const city = $("storeCity").value.trim();
    if (!info.position && !(name && city)) {
      showPlaceInfo(`${linkProblem}Fill in the name and city, then tap Find location.`);
      return false;
    }

    showPlaceInfo("Looking for the shop on the map…");
    const found = await findStorePosition({
      name,
      address: $("storeAddress").value.trim(),
      postcode: info.city && cityKey(districtless(info.city)) === cityKey(districtless(city)) ? info.postcode : "",
      city,
      position: info.position,
    });
    if (id !== lookupId) return false;
    if (!found) {
      stores.place = null;
      showPlaceInfo(
        `${linkProblem}Couldn't find it on the map. Check the address and tap Find location again, or paste the shop's coordinates below (Google Maps: press and hold its spot, then tap the numbers to copy them).`,
      );
      return false;
    }
    stores.place = { lat: found.lat, lng: found.lng, source: found.source };
    $("storeCoords").value = coordsText(stores.place);
    fill("storeName", found.name);
    fill("storeAddress", found.street);
    fill("storeCity", found.city);

    // The shop's website (its icon then shows on the card): from OpenStreetMap, else a web address in its name
    let website = "";
    const urlInput = $("storeUrl");
    if (!urlInput.value.trim() || urlInput.value === urlInput.dataset.auto) {
      showPlaceInfo("Position found. Looking for a website…");
      const shopName = $("storeName").value.trim();
      website = found.website || (await websiteNearby(shopName, found)) || websiteInName(shopName);
      if (id !== lookupId) return true;
      fill("storeUrl", website);
    }
    showPlaceInfo();
    if (website) $("storePlaceInfo").textContent += ` Website: ${domainOf(website)}.`;
    return true;
  } catch (error) {
    console.error(error);
    if (id === lookupId) showPlaceInfo(withReason("Couldn't reach OpenStreetMap.", error));
    return false;
  } finally {
    if (id === lookupId) $("storeLookup").disabled = false;
  }
}

function storeFormError(text, field) {
  $("storeError").textContent = text;
  $("storeError").hidden = false;
  if (field) $(field).focus();
}

$("storeForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const kind = stores.kind;
  const name = $("storeName").value.trim();
  const url = cleanUrl($("storeUrl").value);
  const city = $("storeCity").value.trim();
  const mapsUrl = cleanUrl($("storeMaps").value);

  if (!name) return storeFormError("Give the shop a name.", "storeName");
  if (url === null) return storeFormError("That website doesn't look like a web address.", "storeUrl");
  if (kind === "online" && !url) return storeFormError("An online shop needs its website.", "storeUrl");
  if (kind === "local" && !city) return storeFormError("Which city is the shop in?", "storeCity");
  if (kind === "local" && mapsUrl === null) return storeFormError("That Google Maps link doesn't look like a web address.", "storeMaps");
  if (kind === "local" && readCoords($("storeCoords").value) === false)
    return storeFormError("Those coordinates can't be read. Use the form 52.4802, 13.5212.", "storeCoords");
  $("storeError").hidden = true;

  $("saveStore").disabled = true;

  // A shop to visit without a position yet: look it up now (saved without one if it can't be found)
  if (kind === "local" && !stores.place) {
    $("saveStore").textContent = "Finding…";
    await lookUpPlace();
    $("saveStore").textContent = "Save";
  }

  // The same spelling as a city that's already there ("berlin" → "Berlin")
  const typedCity = $("storeCity").value.trim();
  const knownCity = storeCities().find((entry) => entry.key === cityKey(typedCity))?.name;

  const row = {
    kind,
    name,
    url: url || null,
    city: kind === "local" ? knownCity || typedCity : null,
    address: kind === "local" ? $("storeAddress").value.trim() || null : null,
    maps_url: kind === "local" ? mapsUrl || null : null,
    note: $("storeNote").value.trim() || null,
    lat: kind === "local" && stores.place ? stores.place.lat : null,
    lng: kind === "local" && stores.place ? stores.place.lng : null,
  };

  const editing = stores.editing;
  const ok = await attempt(async () => {
    const query = editing
      ? sb.from("stores").update({ ...row, updated_at: new Date().toISOString() }).eq("id", editing.id).select("id")
      : sb.from("stores").insert(row).select("id");
    const { data, error } = await query;
    if (error) throw error;
    if (!data?.length) throw new Error("Not saved: only admins can change shops");
  }, "Could not save the shop.");
  $("saveStore").disabled = false;
  if (!ok) return;

  storeDialog.close();
  if (kind === "local" && !editing && storeCityPicks.size && !storeCityPicks.has(cityKey(row.city))) {
    storeCityPicks.add(cityKey(row.city)); // the new shop shows, also with a city filter on
    saveCityPicks();
  }
  await attempt(() => loadStores(true), "Could not load the shops.");
  renderStores();
  showToast(
    kind === "local" && row.lat === null
      ? "Saved, but without a position, so no distance shows for this shop."
      : editing
        ? "Shop saved."
        : "Shop added.",
  );
});

$("deleteStore").addEventListener("click", async () => {
  const store = stores.editing;
  if (!store || !confirm(`Delete ${store.name}?`)) return;
  $("deleteStore").disabled = true;
  const ok = await attempt(async () => {
    const { data, error } = await sb.from("stores").delete().eq("id", store.id).select("id");
    if (error) throw error;
    if (!data?.length) throw new Error("Not deleted: only admins can change shops");
  }, "Could not delete the shop.");
  $("deleteStore").disabled = false;
  if (!ok) return;
  storeDialog.close();
  await attempt(() => loadStores(true), "Could not load the shops.");
  renderStores();
  showToast("Shop deleted.");
});

$("storeLookup").addEventListener("click", lookUpPlace);

// Typing in a field makes it yours: the next lookup leaves it alone
AUTO_FIELDS.forEach((id) => $(id).addEventListener("input", () => delete $(id).dataset.auto));

// A changed address, city or link: the old position may not fit any more
// (a changed name doesn't move the shop)
["storeAddress", "storeCity", "storeMaps"].forEach((id) =>
  $(id).addEventListener("input", () => {
    lookupId += 1;
    $("storeLookup").disabled = false;
    if (stores.place?.source === "typed") return; // your own coordinates stay
    stores.place = null;
    $("storeCoords").value = "";
    showPlaceInfo();
  }),
);
// Coordinates typed or pasted: that's where the shop is
$("storeCoords").addEventListener("input", () => {
  lookupId += 1;
  $("storeLookup").disabled = false;
  const position = readCoords($("storeCoords").value);
  stores.place = position ? { ...position, source: "typed" } : null;
  showPlaceInfo(position === false ? "Those coordinates can't be read. Use the form 52.4802, 13.5212." : undefined);
});
// A pasted Maps link fills in the rest right away
$("storeMaps").addEventListener("change", () => {
  if (cleanUrl($("storeMaps").value)) lookUpPlace();
});

$("cancelStore").addEventListener("click", () => storeDialog.close());
$("addStore").addEventListener("click", () => openStoreEditor());
$("storeSort").addEventListener("change", (event) => pickSort(event.target.value));
$("editStores").addEventListener("click", () => {
  stores.editMode = !stores.editMode;
  renderStores();
});

// Opened on Stores before this file was loaded
if (currentView === "stores") renderCurrentView();
