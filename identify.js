// traq identify: which card is this? Loaded after scans.js (uses app.js and
// scans.js helpers). Search → camera button → take a picture of a card →
// traq's best guess opens as the card's details, with how sure it is,
// a Retake button and the other likely cards.
//
// Everything happens on the phone, for free:
//   1. Find the card in the photo and straighten it (straightenCard, scans.js)
//   2. Read the text at the top (name) and bottom (number "123/165", set code
//      "PAF", language "EN") with Tesseract.js, loaded from a CDN on first use
//   3. Ask TCGdex for every card with that number (or else that name)
//   4. Compare the photo with each candidate's picture, together with how
//      well the text matches: the best one is the guess, and how far it is
//      ahead of the others is how sure traq is (the percentage)

const IDENTIFY_CARD_HEIGHT = 880; // px of the card the photo is compared and read at
const IDENTIFY_COMPARE_MAX = 60; // candidates whose pictures are compared
const IDENTIFY_ALTERNATIVES = 4; // other guesses shown under the best one
const TESSERACT_SRC = "https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js";

// ---------- Text reading (Tesseract.js) ----------

let tesseractLoading = null;
let ocrWorker = null;

function loadTesseract() {
  if (window.Tesseract) return Promise.resolve();
  tesseractLoading ||= new Promise((resolve, reject) => {
    const script = Object.assign(document.createElement("script"), { src: TESSERACT_SRC });
    script.onload = () => resolve();
    script.onerror = () => {
      tesseractLoading = null;
      script.remove();
      reject(new Error("Couldn't load the text reader. Check your connection and try again."));
    };
    document.head.append(script);
  });
  return tesseractLoading;
}

// One worker, kept for the next scans (the language data is downloaded once)
async function ocrReader() {
  if (ocrWorker) return ocrWorker;
  await loadTesseract();
  ocrWorker = window.Tesseract.createWorker("eng").catch((error) => {
    ocrWorker = null;
    throw error;
  });
  return ocrWorker;
}

async function readText(canvas) {
  const worker = await ocrReader();
  const { data } = await worker.recognize(canvas);
  return data?.text || "";
}

// A strip of the card, bigger, grey and with full contrast: small print reads better
// left / right: a part of the strip's width, zoomed in more
function textStrip(card, top, bottom, left = 0, right = 1, width = 1500) {
  const sx = Math.round(card.width * left);
  const sw = Math.round(card.width * (right - left));
  const sy = Math.round(card.height * top);
  const sh = Math.round(card.height * (bottom - top));
  const height = Math.round((sh * width) / sw);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  context.drawImage(card, sx, sy, sw, sh, 0, 0, width, height);
  const image = context.getImageData(0, 0, width, height);
  const px = image.data;
  let low = 255;
  let high = 0;
  for (let i = 0; i < px.length; i += 4) {
    const grey = px[i] * 0.3 + px[i + 1] * 0.59 + px[i + 2] * 0.11;
    px[i] = grey;
    if (grey < low) low = grey;
    if (grey > high) high = grey;
  }
  const range = Math.max(1, high - low);
  for (let i = 0; i < px.length; i += 4) {
    const value = ((px[i] - low) * 255) / range;
    px[i] = px[i + 1] = px[i + 2] = value;
  }
  context.putImageData(image, 0, 0);
  return canvas;
}

// ---------- What the text says ----------

const plainLetters = (text) => String(text || "").toLowerCase().normalize("NFKD").replace(/[^a-z0-9]/g, "");

// Words at the top that aren't the name
const NOT_NAME = new Set([
  "basic", "basis", "stage", "stage1", "stage2", "phase", "phase1", "phase2", "hp", "kp", "pv", "ex", "gx", "v",
  "vmax", "vstar", "evolves", "from", "entwickelt", "sich", "aus", "trainer", "item", "supporter", "stadium",
  "energy", "tool", "pokemon", "pokémon", "tera", "mega", "break", "level", "lv", "restored",
]);

// "123/165", "TG05/TG30", "GG23/GG70", "095/080" (letters read as digits fixed)
function numbersIn(text) {
  const fixDigits = (value) => value.replace(/[Oo]/g, "0").replace(/[Il|!]/g, "1").replace(/[S]/g, "5").replace(/[B]/g, "8");
  const found = [];
  const pattern = /([A-Z]{0,3}[\dOoIl|!SB]{1,3})\s*[\/\\]\s*([A-Z]{0,3}[\dOoIl|!SB]{2,3})/g;
  let match;
  while ((match = pattern.exec(text))) {
    const letters = (value) => /^([A-Z]{2,3})(?=[\dOoIl|!SB])/.exec(value)?.[1] || "";
    const [numberLetters, totalLetters] = [letters(match[1]), letters(match[2])];
    const digits = fixDigits(match[1].slice(numberLetters.length));
    const total = totalLetters + fixDigits(match[2].slice(totalLetters.length));
    if (!/^\d+$/.test(digits) || !/^[A-Z]*\d+$/.test(total)) continue;
    // "TG05/TG30": letters on both; letters only in front may be another word read with it
    if (numberLetters && totalLetters) found.push({ number: numberLetters + digits, total });
    else found.push({ number: digits, total });
  }
  // Promo-style numbers without a total: "SWSH075", "SVP 044", "SM210"
  const promo = /\b(SWSH|SVP|SM|XY|BW|DP|HGSS|SV)[\s-]?(\d{2,3})\b/g;
  while ((match = promo.exec(text))) found.push({ number: `${match[1]}${match[2]}`, total: "" });
  return found;
}

// Set code (the set's abbreviation "PAF" or Japanese id "SV4a") → sets with it
let setCodeMap = null;
function setsByCode() {
  if (setCodeMap) return setCodeMap;
  setCodeMap = new Map();
  CONFIG.languages.forEach((language) => {
    setMaps[language]?.forEach((set) => {
      [set.abbr, set.id].filter(Boolean).forEach((code) => {
        const key = code.toLowerCase();
        if (key.length < 2 || /^\d+$/.test(key)) return;
        if (!setCodeMap.has(key)) setCodeMap.set(key, new Set());
        setCodeMap.get(key).add(`${language}/${set.id}`);
      });
    });
  });
  return setCodeMap;
}

// Language codes printed next to the number since Scarlet & Violet ("PAF EN 012/091")
const PRINTED_LANGUAGES = { en: "en", de: "de" };
// Words printed on every card of a language (bottom line: weakness, resistance…)
const LANGUAGE_WORDS = {
  en: ["weakness", "resistance", "retreat", "illus", "prize", "knocked", "your", "opponent", "pokemon"],
  de: ["schwache", "resistenz", "ruckzug", "illustr", "preiskarte", "kampfunfahig", "gegner", "deine", "sich", "pokemon"],
};

function languageOfWords(text) {
  const words = new Set(plainWords(text));
  let best = "";
  let bestCount = 0;
  let second = 0;
  Object.entries(LANGUAGE_WORDS).forEach(([language, list]) => {
    const count = list.filter((word) => word !== "pokemon" && words.has(word)).length;
    if (count > bestCount) [second, bestCount, best] = [bestCount, count, language];
    else if (count > second) second = count;
  });
  return bestCount > second ? best : "";
}

const plainWords = (text) =>
  String(text || "").toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").split(/[^a-z]+/).filter(Boolean);

function readCardText(topText, bottomText) {
  const words = topText
    .replace(/[^\p{L}\s'.-]/gu, " ")
    .split(/\s+/)
    .map((word) => word.replace(/^[^\p{L}]+|[^\p{L}]+$/gu, ""))
    .filter((word) => word.length >= 3 && !NOT_NAME.has(word.toLowerCase()));
  const longest = [...words].sort((a, b) => b.length - a.length).find((word) => word.length >= 4) || "";

  const tokens = bottomText.split(/[^A-Za-z0-9.-]+/).filter(Boolean);
  const codes = new Set();
  let lang = "";
  tokens.forEach((token) => {
    const lower = token.toLowerCase();
    if (PRINTED_LANGUAGES[lower] && token === token.toUpperCase()) lang = PRINTED_LANGUAGES[lower];
    else if (lower.length >= 3 && lower.length <= 6 && /[a-z]/.test(lower) && setsByCode().has(lower)) codes.add(lower);
  });
  lang ||= languageOfWords(`${topText}
${bottomText}`);

  return {
    top: topText,
    topPlain: plainLetters(topText),
    name: longest,
    numbers: numbersIn(bottomText),
    codes: [...codes],
    lang,
  };
}

// ---------- Candidates (TCGdex) ----------

async function cardsWithNumber(number) {
  const query = /^\d+$/.test(number) ? String(Number(number)) : number;
  const lists = await Promise.allSettled(
    CONFIG.languages.map((language) =>
      fetchList(`${CONFIG.apiBase}/${language}/cards?localId=${encodeURIComponent(query)}`).then((list) =>
        list.map((card) => ({ ...card, lang: language })),
      ),
    ),
  );
  return lists
    .flatMap((result) => (result.status === "fulfilled" ? result.value : []))
    .filter((card) => sameNumber(card.localId, number) || normalizeEnNumber(card.localId) === normalizeEnNumber(number));
}

async function cardsWithName(name) {
  const lists = await Promise.allSettled(
    CONFIG.languages
      .filter((language) => !ASIAN_LANGUAGES.has(language)) // the name is read in Latin letters
      .map((language) =>
        fetchList(`${CONFIG.apiBase}/${language}/cards?name=${encodeURIComponent(name)}`).then((list) =>
          list.map((card) => ({ ...card, lang: language })),
        ),
      ),
  );
  return lists.flatMap((result) => (result.status === "fulfilled" ? result.value : []));
}

async function findCandidates(read) {
  const byKey = new Map();
  const add = (cards) =>
    cards.forEach((card) => {
      if (!isPocketCard(card) && !byKey.has(cardKey(card))) byKey.set(cardKey(card), card);
    });

  const numbers = read.numbers.slice(0, 3);
  for (const { number } of numbers) add(await cardsWithNumber(number));
  if (!byKey.size && read.name) add(await cardsWithName(read.name));
  return [...byKey.values()];
}

// ---------- Scoring ----------

function editDistance(a, b) {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let previous = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const saved = row[j];
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, previous + (a[i - 1] === b[j - 1] ? 0 : 1));
      previous = saved;
    }
  }
  return row[b.length];
}

// How well a card's name shows up in the text read at the top (0 - 1)
function nameScore(name, topPlain) {
  const wanted = plainLetters(name).replace(/(ex|gx|vmax|vstar|v)$/, "");
  if (wanted.length < 3 || !topPlain) return 0;
  if (topPlain.includes(wanted)) return 1;
  let best = 0;
  const n = wanted.length;
  for (let size = Math.max(3, n - 2); size <= n + 2; size++) {
    for (let start = 0; start + size <= topPlain.length; start++) {
      const score = 1 - editDistance(wanted, topPlain.slice(start, start + size)) / n;
      if (score > best) best = score;
    }
  }
  return Math.max(0, best);
}

function textScore(card, read) {
  const names = [card.name, englishNameOf(card)].filter(Boolean);
  const name = Math.max(0, ...names.map((value) => nameScore(value, read.topPlain)));
  const numberRead = read.numbers.find(
    ({ number }) => sameNumber(card.localId, number) || normalizeEnNumber(card.localId) === normalizeEnNumber(number),
  );
  const official = setInfoOf(card)?.official;
  const total = numberRead?.total
    ? /^\d+$/.test(numberRead.total)
      ? Number(official) === Number(numberRead.total)
      : String(card.localId).toUpperCase().startsWith(numberRead.total.replace(/\d+$/, ""))
    : false;
  const setKey = `${card.lang}/${setIdOf(card)}`;
  const setCode = read.codes.some((code) => setCodeMap?.get(code)?.has(setKey));
  const lang = read.lang ? (read.lang === card.lang ? 1 : 0) : 0.5;
  return 0.3 * name + 0.2 * (numberRead ? 1 : 0) + 0.2 * (total ? 1 : 0) + 0.15 * (setCode ? 1 : 0) + 0.15 * lang;
}

// A picture as a small colour grid, each colour channel evened out
// (mean 0, spread 1) so light and white balance matter less
const GRID_W = 18;
const GRID_H = 25;
function pictureGrid(source, sx = 0, sy = 0, sw = source.naturalWidth || source.width, sh = source.naturalHeight || source.height) {
  const canvas = document.createElement("canvas");
  canvas.width = GRID_W;
  canvas.height = GRID_H;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  context.imageSmoothingQuality = "high";
  context.drawImage(source, sx, sy, sw, sh, 0, 0, GRID_W, GRID_H);
  const px = context.getImageData(0, 0, GRID_W, GRID_H).data; // throws for pictures without CORS
  const size = GRID_W * GRID_H;
  return [0, 1, 2].map((channel) => {
    const values = new Float32Array(size);
    let sum = 0;
    for (let i = 0; i < size; i++) sum += values[i] = px[i * 4 + channel];
    const mean = sum / size;
    let spread = 0;
    for (let i = 0; i < size; i++) spread += (values[i] - mean) ** 2;
    spread = Math.sqrt(spread / size) || 1;
    for (let i = 0; i < size; i++) values[i] = (values[i] - mean) / spread;
    return values;
  });
}

// How alike two grids are: correlation of the colours, 0 (not at all) - 1 (the same)
function gridLikeness(a, b) {
  let total = 0;
  a.forEach((channel, c) => {
    let sum = 0;
    for (let i = 0; i < channel.length; i++) sum += channel[i] * b[c][i];
    total += sum / channel.length;
  });
  return Math.max(0, total / 3);
}

function loadPicture(url) {
  return new Promise((resolve) => {
    if (!url) return resolve(null);
    const image = new Image();
    image.crossOrigin = "anonymous";
    image.onload = () => resolve(image);
    image.onerror = () => resolve(null);
    image.src = url;
  });
}

async function pictureLikeness(card, photoGrid) {
  const image = await loadPicture(imageUrl(card, "low"));
  if (!image) return null;
  try {
    return gridLikeness(photoGrid, pictureGrid(image));
  } catch {
    return null; // a picture from a site that doesn't allow reading it
  }
}

// Text first (cheap), then the pictures of the most likely ones
async function rankCandidates(candidates, read, photoGrid, onProgress) {
  const scored = candidates
    .map((card) => ({ card, text: textScore(card, read), picture: null }))
    .sort((a, b) => b.text - a.text)
    .slice(0, IDENTIFY_COMPARE_MAX);

  let done = 0;
  await forEachLimited(scored, 8, async (entry) => {
    entry.picture = await pictureLikeness(entry.card, photoGrid);
    onProgress?.(++done, scored.length);
  });

  scored.forEach((entry) => {
    // No picture to compare with: count it as a so-so match
    const picture = entry.picture ?? 0.35;
    entry.score = 0.6 * picture + 0.4 * entry.text;
  });
  scored.sort((a, b) => b.score - a.score);

  // How sure: how far ahead of the others the best one is (softmax), times
  // how good a match it is on its own (a lone poor match isn't a sure one)
  const weights = scored.map((entry) => Math.exp(16 * entry.score));
  const sum = weights.reduce((a, b) => a + b, 0) || 1;
  scored.forEach((entry, index) => {
    const alone = Math.min(1, Math.max(0, (entry.score - 0.2) / 0.55));
    entry.confidence = Math.round((weights[index] / sum) * alone * 100);
  });
  return scored;
}

// ---------- The photo ----------

// The card alone, upright, IDENTIFY_CARD_HEIGHT tall. Found and straightened
// when it can be; otherwise the part inside the outline (camera) or all of it
async function cardFromPhoto(blob, fromCamera) {
  const image = await blobToImage(blob); // scans.js
  await openCvReady(); // scans.js: finds the card's outline better
  const scale = Math.min(1, SCAN_WORK_SIZE / Math.max(image.naturalWidth, image.naturalHeight));
  const photo = drawScaled(image, image.naturalWidth * scale, image.naturalHeight * scale);

  let source = photo;
  let box = { x: 0, y: 0, w: photo.width, h: photo.height };
  let straight = null;
  try {
    // A picture that's just the card (cut at its edges): nothing to find
    if (fromCamera || !looksCutAtCardEdge(photo)) straight = straightenCard(photo, { bend: false });
  } catch (error) {
    console.error("Straighten:", error);
  }
  if (straight) {
    source = straight.canvas;
    // known: the card's edges as shares of the straightened picture
    const { oL, oR, oT, oB } = straight.known;
    const { width: w, height: h } = source;
    box = { x: oL * w, y: oT * h, w: (oR - oL) * w, h: (oB - oT) * h };
  } else if (fromCamera) {
    // takeScanPhoto keeps SCAN_MARGIN around the outline on every side
    const mx = (photo.width * SCAN_MARGIN) / (1 + 2 * SCAN_MARGIN);
    const my = (photo.height * SCAN_MARGIN) / (1 + 2 * SCAN_MARGIN);
    box = { x: mx, y: my, w: photo.width - 2 * mx, h: photo.height - 2 * my };
  }

  const height = IDENTIFY_CARD_HEIGHT;
  const width = Math.round((height * 63) / 88);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  canvas.getContext("2d").drawImage(source, box.x, box.y, box.w, box.h, 0, 0, width, height);
  return canvas;
}

// ---------- Scan → guess ----------

let lastIdentification = null; // { results, read, photo }: shown in the card details

async function identifyCardPhoto(blob, fromCamera, onStep) {
  onStep("Finding the card…");
  const [card] = await Promise.all([cardFromPhoto(blob, fromCamera), loadAllSets()]);
  setCodeMap = null; // sets may have loaded since

  onStep(ocrWorker ? "Reading the card…" : "Reading the card… (the first scan loads the text reader, a few seconds)");
  const top = await readText(textStrip(card, 0.02, 0.13));
  // The bottom whole, then each half zoomed in: small light print on dark
  // full-art cards only reads when it's big enough
  let bottom = "";
  for (const [from, to, left, right] of [[0.86, 0.995, 0, 1], [0.9, 0.995, 0, 0.5], [0.9, 0.995, 0.5, 1]]) {
    bottom += (await readText(textStrip(card, from, to, left, right))) + "\n";
    if (numbersIn(bottom).length) break; // the number is all that's needed from here
  }
  const read = readCardText(top, bottom);
  console.info("Card scan read:", read);

  onStep(read.numbers.length ? `Looking up ${read.numbers[0].number}…` : read.name ? `Looking up “${read.name}”…` : "Looking it up…");
  const candidates = await findCandidates(read);
  if (!candidates.length) return null;

  // English names for Japanese cards (helps reading the name)
  if (candidates.some((item) => ASIAN_LANGUAGES.has(item.lang))) await loadJaNames();

  const photoGrid = pictureGrid(card);
  const results = await rankCandidates(candidates, read, photoGrid, (done, all) =>
    onStep(`Comparing with ${all} card${all === 1 ? "" : "s"}… ${done}/${all}`),
  );
  // Your photo as traq read it (the card cut out and straightened), to compare
  const photo = card.toDataURL("image/jpeg", 0.85);
  return results.length ? { results, read, photo } : null;
}

// Called by useScanPicture (app.js) while Scan is in "identify" mode
async function handleIdentifyImage(blob, fromCamera) {
  const step = (text) => setScanState({ message: text });
  const found = await identifyCardPhoto(blob, fromCamera, step);
  if (!found) {
    setScanState({
      message:
        "Couldn't recognise the card. Fill the outline with it, in good light without glare, so its name and number can be read.",
      start: true,
    });
    return;
  }
  lastIdentification = found;
  renderScan();
  showIdentified(found.results[0]);
}

function showIdentified(entry) {
  const card = { ...entry.card, setName: setNameOf(entry.card) };
  openCardDetails(card, { canAdd: true, scanResult: entry });
}

// The block at the top of the card details: how sure, Retake, other guesses
function renderScanResult(entry) {
  const box = $("detailScan");
  box.hidden = !entry;
  if (!entry || !lastIdentification) return;

  // Side by side: your photo and the guessed card's picture
  $("detailScanPhoto").src = lastIdentification.photo;
  const guess = $("detailScanGuess");
  const guessSource = imageUrl(entry.card, "high");
  guess.hidden = !guessSource;
  guess.closest("figure").classList.toggle("no-picture", !guessSource);
  if (guessSource) guess.src = guessSource;

  const percent = $("detailScanPercent");
  percent.textContent = `${entry.confidence}%`;
  percent.dataset.level = entry.confidence >= 70 ? "high" : entry.confidence >= 35 ? "mid" : "low";
  $("detailScanLabel").textContent =
    entry.confidence >= 70 ? "sure this is the card" : entry.confidence >= 35 ? "likely this card" : "unsure: check the other guesses";

  const others = lastIdentification.results.filter((item) => item !== entry).slice(0, IDENTIFY_ALTERNATIVES);
  const list = $("detailScanOthers");
  list.replaceChildren();
  $("detailScanOthersTitle").hidden = !others.length;
  others.forEach((item) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "scan-guess";
    const source = imageUrl(item.card, "low");
    if (source) {
      const image = document.createElement("img");
      image.src = source;
      image.alt = "";
      image.loading = "lazy";
      button.append(image);
    }
    const label = document.createElement("span");
    label.textContent = `${item.confidence}% · ${(LANGUAGE_NAMES[item.card.lang] || item.card.lang).slice(0, 3)}`;
    button.append(label);
    button.title = `${item.card.name} · ${setNameOf(item.card)} ${numberLabel(item.card)}`;
    button.addEventListener("click", () => showIdentified(item));
    list.append(button);
  });
}

// Search: the camera button opens Scan in identify mode
function openCardScanner() {
  scan.target = null;
  scan.identify = true;
  if (currentView === "scan") {
    renderScan();
    startScan();
  } else showView("scan");
}

$("searchScan").addEventListener("click", openCardScanner);
$("detailRetake").addEventListener("click", () => {
  closeCardDialog();
  openCardScanner();
});
