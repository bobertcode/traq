// traq stores: Community → Stores. Online shops (a website) and shops to visit
// (a city, an address, a Google Maps link), each as a card. Shops to visit
// can be filtered by city.
// Everyone sees them, also without an account; admins add, change and delete
// them in edit mode (supabase/schema.sql, Stores decides who may). A Google
// Maps link fills in the address, rating and a photo
// (supabase/functions/place-info).
// Loaded after app.js, scans.js and social.js (uses their helpers).

const stores = {
  // [{ id, kind: "online" | "local", name, url, city, address, maps_url, note,
  //    place_id, rating, rating_count, photo_url }]
  list: [],
  loadedAt: 0,
  loading: null,
  unavailable: false, // the Stores part of the database isn't set up yet
  error: null,
  editing: null, // the shop open in the editor (null: a new one)
  kind: "online", // kind chosen in the editor
  place: null, // Google Maps details in the editor: { place_id, rating, rating_count, photo_url }
  editMode: false, // admins: edit buttons on the cards, + Add shop
};

const STORE_CITY_KEY = "storeCityV1";
let storeCity = storageGet(STORE_CITY_KEY) || ""; // "" = all cities

// ---------- Community: Social / Stores switch ----------

document.querySelectorAll("[data-community]").forEach((button) => {
  button.addEventListener("click", () => showView(button.dataset.community));
});

// ---------- Loading ----------

async function loadStores(force = false) {
  if (!sb) return;
  if (!force && stores.loadedAt && Date.now() - stores.loadedAt < 60000) return;
  stores.loading ||= (async () => {
    const { data, error } = await sb
      .from("stores")
      .select("id, kind, name, url, city, address, maps_url, note, place_id, rating, rating_count, photo_url")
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

// "★ 4.6 · 312 ratings"
function ratingText(store) {
  if (store.rating === null || store.rating === undefined || store.rating === "") return "";
  const stars = `★ ${Number(store.rating).toFixed(1)}`;
  return store.rating_count ? `${stars} · ${Number(store.rating_count).toLocaleString()} ratings` : stars;
}

// The same colour for the same name every time
function storeHue(name) {
  let hash = 0;
  for (const char of name) hash = (hash * 31 + char.codePointAt(0)) | 0;
  return Math.abs(hash) % 360;
}

const cityKey = (city) => (city || "").trim().toLocaleLowerCase();

// Cities with shops, most shops first: [{ key, name, count }]
function storeCities() {
  const cities = new Map();
  stores.list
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

// ---------- Cards ----------

function createStoreCard(store) {
  const card = el("article", `store-card ${store.kind}`);
  const href = store.kind === "online" ? safeHref(store.url) : mapsLink(store);

  const link = el(href ? "a" : "div", "store-link");
  if (href) {
    link.href = href;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.setAttribute(
      "aria-label",
      store.kind === "online" ? `${store.name}, open the website` : `${store.name}, open in Google Maps`,
    );
  }

  const top = el("div", "store-top");
  const badge = el("div", "store-badge", (store.name.trim()[0] || "?").toLocaleUpperCase());
  badge.style.setProperty("--store-hue", String(storeHue(store.name)));
  badge.setAttribute("aria-hidden", "true");

  // A photo from Google Maps, else the website's icon, else the first letter
  const site = store.url && safeHref(store.url);
  const photo = store.photo_url && /^https:\/\//.test(store.photo_url) ? store.photo_url : null;
  const picture = photo || (site && faviconOf(site));
  if (picture) {
    const image = el("img");
    image.alt = "";
    image.referrerPolicy = "no-referrer";
    image.onload = () => {
      // Google's stand-in globe for sites without an icon is 16 pixels: keep the letter then
      if (!photo && image.naturalWidth <= 16) return;
      badge.textContent = "";
      badge.classList.add(photo ? "photo" : "icon");
      badge.append(image);
    };
    image.src = picture;
  }

  const text = el("div", "store-text");
  text.append(el("div", "store-name", store.name));
  if (store.kind === "online") {
    text.append(el("div", "store-meta", href ? domainOf(href) : ""));
  } else {
    text.append(el("div", "store-meta", [store.address, store.city].filter(Boolean).join(" · ")));
    const rating = ratingText(store);
    if (rating) text.append(el("div", "store-rating", rating));
  }
  top.append(badge, text);
  link.append(top);

  if (store.note) link.append(el("p", "store-note", store.note));

  const go = el("span", "store-go", store.kind === "online" ? "Visit website ↗" : "Open in Google Maps ↗");
  link.append(go);
  card.append(link);

  // A shop to visit with a website too: a second, small link
  if (store.kind === "local" && site) {
    const siteLink = el("a", "store-site", "Website ↗");
    siteLink.href = site;
    siteLink.target = "_blank";
    siteLink.rel = "noopener noreferrer";
    card.append(siteLink);
  }

  // Links open in the browser app, not inside traq; in edit mode a tap edits
  card.querySelectorAll("a").forEach((anchor) =>
    anchor.addEventListener("click", (event) => {
      if (stores.editMode && isAdmin) {
        event.preventDefault();
        openStoreEditor(store);
        return;
      }
      openOutside(event); // app.js
    }),
  );

  if (isAdmin && stores.editMode) {
    const edit = el("button", "store-edit");
    edit.type = "button";
    edit.setAttribute("aria-label", `Edit ${store.name}`);
    edit.innerHTML =
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16v4z" /><path d="m13.5 6.5 4 4" /></svg>';
    edit.addEventListener("click", () => openStoreEditor(store));
    card.append(edit);
  }
  return card;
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

  const online = stores.list.filter((store) => store.kind === "online");
  const local = stores.list.filter((store) => store.kind === "local");

  if (!online.length && !local.length) {
    const hint = editing ? "Tap + Add shop to add the first one." : "Tap Edit to add the first one.";
    showStoresMessage(isAdmin ? `No shops yet. ${hint}` : "No shops yet.");
    return;
  }
  message.hidden = true;

  // Online shops
  $("onlineStoresBox").hidden = !online.length;
  $("onlineStores").replaceChildren(...online.map(createStoreCard));

  // Shops to visit, filtered by city
  $("localStoresBox").hidden = !local.length;
  const cities = storeCities();
  if (storeCity && !cities.some((city) => city.key === storeCity)) storeCity = ""; // that city has no shops any more
  const pickCity = (key) => {
    storeCity = key;
    storageSet(STORE_CITY_KEY, key);
    renderStores();
  };
  $("storeCities").hidden = cities.length < 2;
  $("storeCities").replaceChildren(
    createChip(`All cities · ${local.length}`, !storeCity, () => pickCity("")),
    ...cities.map((city) => createChip(`${city.name} · ${city.count}`, storeCity === city.key, () => pickCity(city.key))),
  );
  const shown = storeCity ? local.filter((store) => cityKey(store.city) === storeCity) : local;
  $("localStores").replaceChildren(...shown.map(createStoreCard));
}

function showStoresMessage(text) {
  $("storesMessage").textContent = text;
  $("storesMessage").hidden = false;
  $("onlineStoresBox").hidden = true;
  $("localStoresBox").hidden = true;
}

// ---------- Admins: adding and editing shops ----------

const storeDialog = $("storeDialog");

function setStoreKind(kind) {
  stores.kind = kind;
  $("storeKind").replaceChildren(
    createChip("Online shop", kind === "online", () => setStoreKind("online")),
    createChip("Shop to visit", kind === "local", () => setStoreKind("local")),
  );
  $("storeLocalFields").hidden = kind !== "local";
  $("storeUrlLabel").textContent = kind === "online" ? "Website" : "Website (optional)";
}

function openStoreEditor(store = null) {
  if (!isAdmin) return;
  stores.editing = store;
  $("storeDialogTitle").textContent = store ? "Edit shop" : "New shop";
  $("storeName").value = store?.name || "";
  $("storeUrl").value = store?.url || "";
  // A new shop to visit starts in the city you're looking at
  const currentCity = storeCities().find((city) => city.key === storeCity)?.name || "";
  $("storeCity").value = store ? store.city || "" : currentCity;
  $("storeAddress").value = store?.address || "";
  $("storeMaps").value = store?.maps_url || "";
  $("storeNote").value = store?.note || "";
  lookupId += 1; // a lookup still running belongs to the shop opened before
  $("storeLookup").disabled = false;
  stores.place =
    store && (store.place_id || store.rating || store.photo_url)
      ? { place_id: store.place_id, rating: store.rating, rating_count: store.rating_count, photo_url: store.photo_url }
      : null;
  showPlaceInfo();
  $("deleteStore").hidden = !store;
  $("storeError").hidden = true;
  $("storeCityList").replaceChildren(...storeCities().map((city) => Object.assign(document.createElement("option"), { value: city.name })));
  setStoreKind(store?.kind || (storeCity ? "local" : stores.kind));
  storeDialog.showModal();
  if (!store) $("storeName").focus();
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

  // The same spelling as a city that's already there ("berlin" → "Berlin")
  const knownCity = storeCities().find((entry) => entry.key === cityKey(city))?.name;

  const row = {
    kind,
    name,
    url: url || null,
    city: kind === "local" ? knownCity || city : null,
    address: kind === "local" ? $("storeAddress").value.trim() || null : null,
    maps_url: kind === "local" ? mapsUrl || null : null,
    note: $("storeNote").value.trim() || null,
    place_id: (kind === "local" && stores.place?.place_id) || null,
    rating: (kind === "local" && stores.place?.rating) || null,
    rating_count: (kind === "local" && stores.place?.rating_count) || null,
    photo_url: (kind === "local" && stores.place?.photo_url) || null,
  };

  $("saveStore").disabled = true;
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
  if (kind === "local" && !editing) {
    storeCity = cityKey(row.city); // show the city the new shop is in
    storageSet(STORE_CITY_KEY, storeCity);
  }
  await attempt(() => loadStores(true), "Could not load the shops.");
  renderStores();
  showToast(editing ? "Shop saved." : "Shop added.");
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

// ---------- Admins: details from Google Maps ----------

// What was found, under the Maps field: "From Google Maps: ★ 4.6 · 312 ratings"
function showPlaceInfo(text) {
  const info = $("storePlaceInfo");
  const place = stores.place;
  const found = place ? [ratingText(place), place.photo_url ? "with photo" : ""].filter(Boolean).join(" · ") : "";
  info.textContent = text ?? (found ? `From Google Maps: ${found}` : "");
  $("storePlace").hidden = !info.textContent;
  const showPhoto = text === undefined && Boolean(place?.photo_url);
  $("storePlacePhoto").hidden = !showPhoto;
  if (showPhoto) $("storePlacePhoto").src = place.photo_url;
}

let lookupId = 0;

async function lookUpPlace() {
  const mapsUrl = cleanUrl($("storeMaps").value);
  const name = $("storeName").value.trim();
  const city = $("storeCity").value.trim();
  if (!mapsUrl && !(name && city)) {
    showPlaceInfo("Paste a Google Maps link first (or fill in the name and city).");
    return;
  }
  const id = ++lookupId;
  $("storeLookup").disabled = true;
  showPlaceInfo("Looking it up on Google Maps…");
  try {
    const { data, error } = await sb.functions.invoke("place-info", {
      body: { url: mapsUrl || undefined, name, address: $("storeAddress").value.trim(), city },
    });
    if (error) {
      // The function's own message ("Google Maps didn't find that shop"), when there is one
      let reason = error.message;
      try {
        reason = (await error.context?.json())?.error || reason;
      } catch {}
      const lookupError = new Error(reason);
      lookupError.unreachable = error.name === "FunctionsFetchError" || error.name === "FunctionsRelayError" || error.context?.status === 404;
      throw lookupError;
    }
    if (id !== lookupId) return;
    stores.place = {
      place_id: data.place_id,
      rating: data.rating,
      rating_count: data.rating_count,
      photo_url: data.photo_url,
    };
    // Fill in what Google knows (the name only when there's none yet)
    if (!name && data.name) $("storeName").value = data.name;
    if (data.address) $("storeAddress").value = data.address;
    if (data.city) $("storeCity").value = data.city;
    if (!mapsUrl && data.maps_url) $("storeMaps").value = data.maps_url;
    showPlaceInfo();
  } catch (error) {
    console.error(error);
    if (id !== lookupId) return;
    showPlaceInfo(
      error.unreachable
        ? "Couldn't reach the Google Maps lookup. It needs setting up once: see supabase/functions/place-info."
        : `Couldn't get the details (${error.message}).`,
    );
  } finally {
    if (id === lookupId) $("storeLookup").disabled = false;
  }
}

$("storeLookup").addEventListener("click", lookUpPlace);
// A new link: the old details don't belong to it any more; look the new one up
$("storeMaps").addEventListener("input", () => {
  stores.place = null;
  showPlaceInfo();
});
$("storeMaps").addEventListener("change", () => {
  if (cleanUrl($("storeMaps").value)) lookUpPlace();
});

$("cancelStore").addEventListener("click", () => storeDialog.close());
$("addStore").addEventListener("click", () => openStoreEditor());
$("editStores").addEventListener("click", () => {
  stores.editMode = !stores.editMode;
  renderStores();
});

// Opened on Stores before this file was loaded
if (currentView === "stores") renderCurrentView();
