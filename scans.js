// traq scans: centering reports. Loaded after app.js (uses its helpers).
//
// A scan report is one card: a photo of the front, optionally the back, and
// for each the centering measured from the photo. Reports live in the Scans
// tab, can be linked to a card from the database and searched by Pokémon.
//
// Centering: on every side the card has an outer edge (card / background)
// and an inner edge (border / picture). The border widths left vs right and
// top vs bottom give the centering, e.g. 48.52 / 51.48. traq finds the edges
// itself (see analyseCentering); the lines can be dragged when it's off.
//
// Saved on this device (IndexedDB: photos are too big for localStorage).

// ---------- Storage ----------
// Reports and their photos are kept apart: the "scans" store holds the reports
// (lines, numbers, the linked card) with only the ids of their photos, the
// "pictures" store the photos themselves, each written once and never again.
// (Safari can't read a photo any more once the record it came from was saved
// again: "Loading error". A report is saved often, a photo never.)

const SCANS_DB = "traqScans";
const SCANS_STORE = "scans";
const PICTURES_STORE = "pictures";
const PICTURE_FIELDS = ["image", "thumb", "original"];
let scansDbRequest = null;
let scans = null; // all reports once loaded: [{ id, createdAt, card, sides: { front, back } }]
let scansLoading = null;
const pictureIds = new WeakMap(); // photo (Blob) -> its id in the pictures store
const savedPictures = new WeakMap(); // report -> ids of the photos it was saved with

function scansDb() {
  scansDbRequest ||= new Promise((resolve, reject) => {
    const request = indexedDB.open(SCANS_DB, 2);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(SCANS_STORE)) db.createObjectStore(SCANS_STORE, { keyPath: "id" });
      if (!db.objectStoreNames.contains(PICTURES_STORE)) db.createObjectStore(PICTURES_STORE, { keyPath: "id" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  }).catch((error) => {
    scansDbRequest = null; // try again next time
    throw error;
  });
  return scansDbRequest;
}

// work(stores) runs in one transaction over both stores; resolves with what it returns
async function scansTransaction(mode, work) {
  const db = await scansDb();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction([SCANS_STORE, PICTURES_STORE], mode);
    const result = work({ scans: transaction.objectStore(SCANS_STORE), pictures: transaction.objectStore(PICTURES_STORE) });
    transaction.oncomplete = () => resolve(result?.result ?? result);
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error);
  });
}

const getAllFrom = (store) =>
  new Promise((resolve, reject) => {
    const request = store.getAll();
    request.onsuccess = () => resolve(request.result || []);
    request.onerror = () => reject(request.error);
  });

async function loadScans() {
  const db = await scansDb();
  const transaction = db.transaction([SCANS_STORE, PICTURES_STORE], "readonly");
  const [records, pictures] = await Promise.all([
    getAllFrom(transaction.objectStore(SCANS_STORE)),
    getAllFrom(transaction.objectStore(PICTURES_STORE)),
  ]);
  // Reports from before the pictures store keep their photos inside: move them
  // out once, then read everything again (fresh photos from the new store)
  const old = records.filter((record) => sidesOf(record).some((side) => PICTURE_FIELDS.some((field) => side[field] instanceof Blob)));
  if (old.length) {
    await scansTransaction("readwrite", (stores) => {
      old.forEach((record) => {
        sidesOf(record).forEach((side) =>
          PICTURE_FIELDS.forEach((field) => {
            if (!(side[field] instanceof Blob)) return;
            const id = uuid();
            stores.pictures.put({ id, blob: side[field] });
            side[`${field}Id`] = id;
            delete side[field];
          }),
        );
        stores.scans.put(record);
      });
    });
    return loadScans();
  }
  const byId = new Map(pictures.map((picture) => [picture.id, picture.blob]));
  records.forEach((record) => {
    const ids = new Set();
    sidesOf(record).forEach((side) =>
      PICTURE_FIELDS.forEach((field) => {
        const id = side[`${field}Id`];
        delete side[`${field}Id`];
        const blob = id && byId.get(id);
        if (!blob) return;
        side[field] = blob;
        pictureIds.set(blob, id);
        ids.add(id);
      }),
    );
    savedPictures.set(record, ids);
  });
  return records;
}

const sidesOf = (report) => Object.values(report.sides || {}).filter(Boolean);

function ensureScans() {
  if (scans) return Promise.resolve(scans);
  scansLoading ||= loadScans()
    .then((list) => (scans = list))
    .catch((error) => {
      console.error("Could not load the scans:", error);
      scansLoading = null;
      scans = [];
      showToast(withReason("Could not open your scans on this device.", error));
      return scans;
    });
  return scansLoading;
}

// keepDate: an imported report keeps the date it was last changed
async function saveScanReport(report, { keepDate = false } = {}) {
  if (!keepDate || !report.updatedAt) report.updatedAt = new Date().toISOString();
  const before = savedPictures.get(report) || new Set();
  const now = new Set();
  const added = [];
  // The report as stored: photo ids instead of the photos
  const stored = { ...report, sides: {} };
  Object.entries(report.sides).forEach(([name, side]) => {
    if (!side) {
      stored.sides[name] = null;
      return;
    }
    const copy = { ...side };
    PICTURE_FIELDS.forEach((field) => {
      const blob = side[field];
      delete copy[field];
      if (!blob) return;
      let id = pictureIds.get(blob);
      if (!id) {
        id = uuid();
        added.push({ id, blob });
      }
      copy[`${field}Id`] = id;
      now.add(id);
    });
    stored.sides[name] = copy;
  });
  await scansTransaction("readwrite", (stores) => {
    added.forEach((picture) => stores.pictures.put(picture));
    stores.scans.put(stored);
    // Photos this report no longer uses
    before.forEach((id) => now.has(id) || stores.pictures.delete(id));
  });
  added.forEach(({ id, blob }) => pictureIds.set(blob, id));
  savedPictures.set(report, now);
  if (!scans.includes(report)) scans.push(report);
}

async function deleteScanReports(reports) {
  await scansTransaction("readwrite", (stores) => {
    reports.forEach((report) => {
      stores.scans.delete(report.id);
      (savedPictures.get(report) || []).forEach((id) => stores.pictures.delete(id));
    });
  });
  scans = scans.filter((item) => !reports.includes(item));
  reports.forEach((report) => sidesOf(report).forEach(forgetUrls));
}

const deleteScanReport = (report) => deleteScanReports([report]);

// Object URLs for the stored pictures (made once per picture)
const scanUrls = new Map();
const urlFor = (blob) => {
  if (!scanUrls.has(blob)) scanUrls.set(blob, URL.createObjectURL(blob));
  return scanUrls.get(blob);
};
function forgetUrls(side) {
  [side.image, side.thumb, side.original].filter(Boolean).forEach((blob) => {
    if (scanUrls.has(blob)) URL.revokeObjectURL(scanUrls.get(blob));
    scanUrls.delete(blob);
  });
}

// ---------- Measuring the centering ----------
// Works on the picture at 3 sizes (up to the stored picture's own size). At each size, 8 strips across the card
// (rows for the left and right edges, columns for the top and bottom) are
// turned into a colour profile; the edges are where the colour changes most.
// On each side the best pair "outer edge + inner edge" is picked, with the
// border between them 1.5-11 % of the card. The middle value (median) of all
// 24 measurements per line is the result: glare, a scratch or text in one
// strip don't move it. A second round repeats it with the card's size from the
// first. How much the single measurements agree is kept as the spread.
// Each edge is then placed where the border's colour really ends (borderEnd),
// and the printed frame's fixed size catches an inner line on text or a title
// bar (frameCheck). Tuned on real scans (Scans → Export): fronts, backs,
// vintage cards, cards in top-loaders.

const CENTERING_SIZES = [560, 800, 1040];
const CENTERING_STRIPS = [0.26, 0.33, 0.4, 0.47, 0.54, 0.61, 0.68, 0.75];
const BORDER_RANGE = { x: [0.02, 0.11], y: [0.015, 0.09] }; // border / card width or height
const LINE_KEYS = ["oL", "iL", "iR", "oR", "oT", "iT", "iB", "oB"];

function readPixels(source, width) {
  const sourceWidth = source.naturalWidth || source.width;
  const sourceHeight = source.naturalHeight || source.height;
  const w = Math.min(width, sourceWidth);
  const h = Math.round((sourceHeight * w) / sourceWidth);
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  context.drawImage(source, 0, 0, w, h);
  return { data: context.getImageData(0, 0, w, h).data, w, h };
}

// Mean colour (r, g, b) at each position along one axis, over a strip across the other
function colourProfile(px, axis, from, to) {
  const { data, w, h } = px;
  const length = axis === "x" ? w : h;
  const across = axis === "x" ? h : w;
  const start = Math.max(0, Math.floor(from));
  const end = Math.min(across, Math.ceil(to));
  const sums = new Float32Array(length * 3);
  for (let t = start; t < end; t++) {
    for (let i = 0; i < length; i++) {
      const p = axis === "x" ? (t * w + i) * 4 : (i * w + t) * 4;
      sums[i * 3] += data[p];
      sums[i * 3 + 1] += data[p + 1];
      sums[i * 3 + 2] += data[p + 2];
    }
  }
  const count = Math.max(1, end - start);
  for (let k = 0; k < sums.length; k++) sums[k] /= count;
  return sums;
}

// How strongly the colour changes at each position
function edgeStrength(profile) {
  const n = profile.length / 3;
  const smooth = new Float32Array(profile.length);
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < 3; c++) {
      const a = profile[Math.max(0, i - 1) * 3 + c];
      const b = profile[i * 3 + c];
      const d = profile[Math.min(n - 1, i + 1) * 3 + c];
      smooth[i * 3 + c] = (a + b + d) / 3;
    }
  }
  const strength = new Float32Array(n);
  for (let i = 2; i < n - 2; i++) {
    let sum = 0;
    for (let c = 0; c < 3; c++) sum += Math.abs(smooth[(i + 2) * 3 + c] - smooth[(i - 2) * 3 + c]);
    strength[i] = sum;
  }
  return strength;
}

// The colour a few pixels before vs a few pixels after each position. A real
// edge is a step (different colour on each side); a speck or a thin line is
// not, so it doesn't count. GAP pixels around the position are left out.
const STEP_GAP = 3;
const STEP_WIDTH = 6;

function stepStrength(profile) {
  const n = profile.length / 3;
  const sums = new Float64Array((n + 1) * 3); // running sums per colour
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < 3; c++) sums[(i + 1) * 3 + c] = sums[i * 3 + c] + profile[i * 3 + c];
  }
  const mean = (from, to, c) => (sums[to * 3 + c] - sums[from * 3 + c]) / (to - from);
  const step = new Float32Array(n);
  for (let i = STEP_GAP + STEP_WIDTH; i < n - STEP_GAP - STEP_WIDTH; i++) {
    let sum = 0;
    for (let c = 0; c < 3; c++) {
      sum += Math.abs(mean(i + STEP_GAP, i + STEP_GAP + STEP_WIDTH, c) - mean(i - STEP_GAP - STEP_WIDTH, i - STEP_GAP, c));
    }
    step[i] = sum;
  }
  return step;
}

// Where the colour changes along one line: step (which edges count) and fine
// (exactly where an edge is)
function edgesOf(profile) {
  return { step: stepStrength(profile), fine: edgeStrength(profile), profile };
}
function reverseProfile(profile) {
  const n = profile.length / 3;
  const out = new Float32Array(profile.length);
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < 3; c++) out[(n - 1 - i) * 3 + c] = profile[i * 3 + c];
  }
  return out;
}
const reverseEdges = (edges) => ({
  step: Float32Array.from(edges.step).reverse(),
  fine: Float32Array.from(edges.fine).reverse(),
  profile: reverseProfile(edges.profile),
});

// Mean colour between two positions, and how different two colours are
function meanColour(profile, from, to) {
  const n = profile.length / 3;
  const start = Math.max(0, Math.round(from));
  const end = Math.min(n, Math.round(to));
  const sum = [0, 0, 0];
  for (let i = start; i < end; i++) for (let c = 0; c < 3; c++) sum[c] += profile[i * 3 + c];
  const count = Math.max(1, end - start);
  return sum.map((value) => value / count);
}
const colourDistance = (a, b) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]);

// Middle colour (per channel) between two positions: text printed on a
// border or a speck doesn't pull it like it pulls the mean
function medianColour(profile, from, to) {
  const n = profile.length / 3;
  const start = Math.max(0, Math.round(from));
  const end = Math.min(n, Math.max(start + 1, Math.round(to)));
  return [0, 1, 2].map((c) => {
    const values = [];
    for (let i = start; i < end; i++) values.push(profile[i * 3 + c]);
    values.sort((a, b) => a - b);
    return values[values.length >> 1] ?? 0;
  });
}

// Where the border's colour really ends next to an edge found at `at`. The
// strongest change near an edge isn't always the border's end: a light
// stroke along the artwork's edge, or a top-loader's shading right next to
// the card, make a stronger change a few pixels away. Going from `at`
// towards the border (step -1 or +1), the edge is where the colour is
// border-like again (closer to the border than halfway to `other`, the
// colour on the edge's far side). It moves at most `limit` pixels.
// share: how close to the border colour counts as border (0.5: closer than halfway)
function borderEnd(profile, at, step, border, other, limit, share = 0.5) {
  const n = profile.length / 3;
  const half = colourDistance(other, border) * share;
  if (half < 15) return at; // too little difference to tell
  const colourAt = (i) => [profile[i * 3], profile[i * 3 + 1], profile[i * 3 + 2]];
  let previous = colourDistance(colourAt(Math.round(at)), border);
  for (let k = 1; k <= limit; k++) {
    const i = Math.round(at) + step * k;
    if (i < 0 || i >= n) break;
    const distance = colourDistance(colourAt(i), border);
    if (distance <= half) {
      // Between the last pixel that wasn't border-like and this one
      const part = previous > distance ? (previous - half) / (previous - distance) : 0.5;
      const edge = Math.round(at) + step * (k - 1 + Math.max(0, Math.min(1, part)));
      // Only ever towards the border (never past where it was found)
      return step < 0 ? Math.min(at, edge) : Math.max(at, edge);
    }
    previous = distance;
  }
  return at;
}

// Edges between two positions: [{ at, strength }], strongest first per spot
function edgeCandidates(edges, from, to) {
  const { step, fine } = edges;
  let max = 0;
  for (let i = from; i < to; i++) max = Math.max(max, step[i]);
  const found = [];
  for (let i = Math.max(1, from); i < Math.min(step.length - 1, to); i++) {
    if (step[i] < max * 0.12 || step[i] < step[i - 1] || step[i] < step[i + 1]) continue;
    const last = found[found.length - 1];
    // A sharp edge keeps the step high over a few pixels: one edge, not several
    if (last && i - last.peak <= STEP_GAP + STEP_WIDTH) {
      if (step[i] > last.strength) Object.assign(last, { peak: i, strength: step[i] });
      continue;
    }
    found.push({ peak: i, strength: step[i] });
  }
  // The exact spot: the sharpest change near the step's peak, placed between
  // pixels from the shape of the change around it (a parabola through 3 points)
  return found.map(({ peak, strength }) => {
    let at = peak;
    for (let j = Math.max(0, peak - STEP_GAP - 1); j <= Math.min(fine.length - 1, peak + STEP_GAP + 1); j++) {
      if (fine[j] > fine[at]) at = j;
    }
    if (at > 0 && at < fine.length - 1) {
      const a = fine[at - 1], b = fine[at], c = fine[at + 1];
      const curve = a - 2 * b + c;
      if (curve < 0) at += Math.max(-0.5, Math.min(0.5, (a - c) / (2 * curve)));
    }
    return { at, strength };
  });
}

// One side, read from the outside in: { outer, inner } positions, or null.
// An edge counts when the colour changes and stays different: background to
// card, border to picture. Text printed on a border changes it only briefly
// (the border colour comes back), so it isn't taken for an edge.
// The card's outer edge is an edge that starts a border: the next lasting
// edge after it is a border's width further in. That tells it apart from a
// sleeve or top-loader edge (the card follows only millimetres later) and
// from the border's own inner edge (reached only from the card's edge).
// Without background around the card (cropped = true, or nothing found
// otherwise) the outer edge is the picture's edge.
// near / window: where the outer edge is expected (known after straightening,
// or the outline the card was lined up with); only edges there are tried.
function findBorderEdges(edges, cardLength, range, { cropped = false, near = null, window = 0 } = {}) {
  const { profile } = edges;
  const n = edges.step.length;
  const minBorder = Math.max(4, range[0] * cardLength);
  const maxBorder = range[1] * cardLength;
  const outerZone = Math.round(Math.max(n * 0.3, near === null ? 0 : near + window));
  const persist = Math.max(6, cardLength * 0.03); // how long a change has to last
  const reach = STEP_GAP + STEP_WIDTH;
  const candidates = edgeCandidates(edges, 0, Math.min(n, Math.round(outerZone + maxBorder)));
  if (!candidates.length) return null;
  const strongest = Math.max(...candidates.map((edge) => edge.strength));

  // Does the colour after this edge stay different from `before`?
  const lasts = (edge, before) => {
    const after = meanColour(profile, edge.at + STEP_GAP, edge.at + STEP_GAP + persist);
    const difference = colourDistance(after, before);
    return difference > 30 && difference > 0.55 * edge.strength;
  };

  // The border starting at `outer` ends at the next lasting edge; it counts
  // when that is a border's width away. Returns the inner edge, or null.
  // The border ends at the first lasting edge that's clear compared with the
  // strongest edge around (strict). A weaker lasting edge before it counts
  // too (a dark border next to a dark swirl): weak edges are compared with
  // the edges inside the border range, not with the card's own outer edge,
  // and only ever move the inner edge outwards, never further in.
  const innerAfter = (outer) => {
    const border = meanColour(profile, outer + STEP_GAP, outer + Math.max(STEP_GAP + 2, minBorder * 0.8));
    const inRange = candidates.filter((edge) => edge.at > outer + reach && edge.at <= outer + maxBorder);
    let strict = null;
    for (const edge of inRange) {
      if (edge.strength < strongest * 0.2 || !lasts(edge, border)) continue;
      strict = edge;
      break;
    }
    if (!strict || strict.at < outer + minBorder) return null; // none, or too close: not a border
    const strongestInside = Math.max(0, ...inRange.map((edge) => edge.strength));
    const weak = inRange.find(
      (edge) => edge.at >= outer + minBorder && edge.at < strict.at && edge.strength >= strongestInside * 0.2 && lasts(edge, border),
    );
    return weak || strict;
  };
  const startsCard = (edge) => {
    const outside = meanColour(profile, edge.at - STEP_GAP - persist, edge.at - STEP_GAP);
    return lasts(edge, outside) ? innerAfter(edge.at) : null;
  };

  // No background: the border starts at the picture's edge
  const fromEdge = () => {
    const inner = innerAfter(0);
    return inner ? { outer: 0, inner: inner.at } : null;
  };
  if (cropped) return fromEdge();

  // Expected outer edge: the outermost edge near it that starts a border
  // (or the expected spot itself, e.g. a card edge known exactly)
  if (near !== null) {
    // Faint edges (a top-loader's or sleeve's plastic) don't count: the card's
    // edge is a clear change compared with the strongest edges around it
    const nearby = candidates.filter((edge) => Math.abs(edge.at - near) <= window + maxBorder);
    const clear = Math.max(0, ...nearby.map((edge) => edge.strength)) * 0.45;
    for (const edge of candidates) {
      if (edge.at < near - window) continue;
      if (edge.at > near + window) break;
      if (edge.strength < clear) continue;
      const inner = startsCard(edge);
      if (inner) return { outer: edge.at, inner: inner.at };
    }
    const inner = innerAfter(near);
    return inner ? { outer: near, inner: inner.at } : null;
  }

  // Background around the card: the outermost edge that starts a border
  for (const edge of candidates) {
    if (edge.at > outerZone) break;
    if (edge.strength < strongest * 0.3) continue;
    const inner = startsCard(edge);
    if (inner) return { outer: edge.at, inner: inner.at };
  }
  return fromEdge();
}

// The edges found, then each moved to where the border's colour really ends
// (see borderEnd): the outer one inwards, the inner one outwards
function findBorder(edges, cardLength, range, options = {}) {
  const found = findBorderEdges(edges, cardLength, range, options);
  if (!found) return null;
  const { profile } = edges;
  // Where the printed frame says the inner edge has to be (see frameCheck):
  // the clearest edge there, also a thin frame line (a dark line between a
  // border and a face of nearly the same colour, or a red line on a blue field)
  // Only a real edge counts: clear compared with the edges along the whole
  // border range (in a plain area the strongest "edge" is just noise)
  if (options.innerNear != null) {
    const from = Math.max(0, Math.floor(options.innerNear - options.innerWindow));
    let clearest = 0;
    for (let i = Math.max(0, Math.round(found.outer)); i < Math.min(edges.step.length, Math.round(found.outer + range[1] * cardLength)); i++) {
      clearest = Math.max(clearest, edges.step[i]);
    }
    const around = edgeCandidates(edges, from, Math.ceil(options.innerNear + options.innerWindow) + 1).filter(
      (edge) =>
        edge.at > found.outer + STEP_GAP + STEP_WIDTH &&
        Math.abs(edge.at - options.innerNear) <= options.innerWindow &&
        edge.strength >= Math.max(20, clearest * 0.15),
    );
    if (!around.length) return null;
    found.inner = around.reduce((a, b) => (b.strength > a.strength ? b : a)).at;
  }
  const width = found.inner - found.outer;
  const persist = Math.max(6, cardLength * 0.03);
  const reach = STEP_GAP + STEP_WIDTH;
  const border = width > 2 * reach + 2
    ? medianColour(profile, found.outer + reach, found.inner - reach)
    : medianColour(profile, found.outer + STEP_GAP, found.inner - STEP_GAP);
  const limit = Math.max(2, width * 0.35);
  // Found through the frame check, the inner edge may be a thin line: past
  // it the colour can be the border's again, so the line's own colour counts
  const inside = options.innerNear != null
    ? medianColour(profile, found.inner - 1, found.inner + 2)
    : medianColour(profile, found.inner + STEP_GAP, found.inner + STEP_GAP + persist);
  const inner = borderEnd(profile, found.inner, -1, border, inside, limit);
  let outer = found.outer;
  if (found.outer > STEP_GAP + persist / 2) {
    const outside = medianColour(profile, found.outer - STEP_GAP - persist, found.outer - STEP_GAP);
    // Clearly border-coloured: a top-loader's grey lip or shading right
    // next to the card is somewhere between the border and the plastic, and
    // belongs to the plastic
    outer = borderEnd(profile, found.outer, 1, border, outside, Math.max(2, width * 0.45), 0.38);
    // A thin dark band right at the edge (the card's own edge, or its shadow
    // on the top-loader) belongs outside: the card starts after it
    const band = shadowEnd(profile, found.outer, cardLength, outside, border);
    if (band != null && band > outer && band < found.inner - 2) outer = band;
  }
  return inner - outer >= 2 ? { outer, inner } : found;
}

// Where a thin dark band at the card's edge ends (going inwards), or null when
// there's none: darker than both the area outside and the border inside
function shadowEnd(profile, outer, cardLength, outside, border) {
  const n = profile.length / 3;
  const light = (i) => (profile[i * 3] + profile[i * 3 + 1] + profile[i * 3 + 2]) / 3;
  const brightness = (colour) => (colour[0] + colour[1] + colour[2]) / 3;
  const from = Math.max(0, Math.round(outer) - 2);
  const to = Math.min(n - 1, Math.round(outer + Math.max(3, cardLength * 0.005)));
  let darkest = from;
  for (let i = from; i <= to; i++) if (light(i) < light(darkest)) darkest = i;
  const borderLight = brightness(border);
  // Darker than both, next to a border that isn't dark itself (a dark border
  // has its own dark edge, which belongs to the card)
  if (borderLight < 70 || light(darkest) > Math.min(brightness(outside), borderLight) - 12) return null;
  const half = (light(darkest) + borderLight) / 2;
  for (let i = darkest + 1; i <= Math.min(n - 1, to + 2); i++) {
    if (light(i) >= half) {
      const before = light(i - 1);
      return i - 1 + (light(i) > before ? (half - before) / (light(i) - before) : 0.5);
    }
  }
  return null;
}

// All 4 sides in one strip position; positions as fractions of the picture
// prior: where the card's outer edges are expected ({ oL, oR, oT, oB } as
// fractions of the picture, window: how far off they may be), or null
// targets: expected inner lines ({ iL, iR, iT, iB } fractions, window) from the frame check
function measureStrip(px, fraction, card, cropped, prior, targets = null) {
  const result = {};
  const expect = (fractionFromSide, size, key, fromEnd) => {
    const near = prior ? { near: fractionFromSide * size, window: prior.window * size } : {};
    if (!targets || targets[key] == null) return near;
    const position = targets[key] * size;
    return { ...near, innerNear: fromEnd ? size - 1 - position : position, innerWindow: targets.window * size };
  };

  const rowBand = Math.max(2, px.h * 0.03);
  const rows = edgesOf(colourProfile(px, "x", px.h * fraction - rowBand / 2, px.h * fraction + rowBand / 2));
  const left = findBorder(rows, card.w, BORDER_RANGE.x, { cropped, ...expect(prior?.oL, px.w, "iL", false) });
  const right = findBorder(reverseEdges(rows), card.w, BORDER_RANGE.x, { cropped, ...expect(1 - prior?.oR, px.w, "iR", true) });
  if (left) Object.assign(result, { oL: left.outer / px.w, iL: left.inner / px.w });
  if (right) Object.assign(result, { oR: (px.w - 1 - right.outer) / px.w, iR: (px.w - 1 - right.inner) / px.w });

  const columnBand = Math.max(2, px.w * 0.03);
  const columns = edgesOf(colourProfile(px, "y", px.w * fraction - columnBand / 2, px.w * fraction + columnBand / 2));
  const top = findBorder(columns, card.h, BORDER_RANGE.y, { cropped, ...expect(prior?.oT, px.h, "iT", false) });
  const bottom = findBorder(reverseEdges(columns), card.h, BORDER_RANGE.y, { cropped, ...expect(1 - prior?.oB, px.h, "iB", true) });
  if (top) Object.assign(result, { oT: top.outer / px.h, iT: top.inner / px.h });
  if (bottom) Object.assign(result, { oB: (px.h - 1 - bottom.outer) / px.h, iB: (px.h - 1 - bottom.inner) / px.h });
  return result;
}

const median = (values) => {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};
// How much single measurements typically differ from the middle one (robust:
// one wrong strip doesn't blow it up)
const spreadOf = (values) => {
  if (values.length < 2) return 0;
  const middle = median(values);
  return 1.4826 * median(values.map((value) => Math.abs(value - middle)));
};

// Left / right share in %, e.g. 48.52 (the other side is 100 - it)
const shareOf = (a, b) => (a + b > 0 ? (a / (a + b)) * 100 : 50);

function centeringOf(lines) {
  const left = shareOf(lines.iL - lines.oL, lines.oR - lines.iR);
  const top = shareOf(lines.iT - lines.oT, lines.oB - lines.iB);
  return { left, right: 100 - left, top, bottom: 100 - top };
}

// Where the lines go when an edge couldn't be found (drag them into place)
const FALLBACK_LINES = { oL: 0.06, iL: 0.11, iR: 0.89, oR: 0.94, oT: 0.05, iT: 0.09, iB: 0.91, oB: 0.95 };

// cropped: the picture ends at the card's edge (no background around it).
// prior: where the card's outer edges are expected (see measureStrip)
function analyseCentering(source, cropped = false, prior = null) {
  const pictures = CENTERING_SIZES.map((width) => readPixels(source, width));
  let card = { w: 0.9, h: 0.9 }; // card size as a share of the picture (first guess)
  let strips = [];

  for (let round = 0; round < 2; round++) {
    strips = [];
    pictures.forEach((px) => {
      CENTERING_STRIPS.forEach((fraction) => {
        strips.push(measureStrip(px, fraction, { w: px.w * card.w, h: px.h * card.h }, cropped, prior));
      });
    });
    const outerL = median(strips.map((s) => s.oL).filter((v) => v != null));
    const outerR = median(strips.map((s) => s.oR).filter((v) => v != null));
    const outerT = median(strips.map((s) => s.oT).filter((v) => v != null));
    const outerB = median(strips.map((s) => s.oB).filter((v) => v != null));
    if (outerL == null || outerR == null || outerT == null || outerB == null) break;
    card = { w: Math.max(0.3, outerR - outerL), h: Math.max(0.3, outerB - outerT) };
  }

  const lines = {};
  const missing = [];
  LINE_KEYS.forEach((key) => {
    const value = median(strips.map((s) => s[key]).filter((v) => v != null));
    if (value == null) missing.push(key);
    lines[key] = value ?? FALLBACK_LINES[key];
  });
  keepLineOrder(lines);

  // The printed frame has a fixed size: an inner line that makes it
  // impossible is looked for again where the frame says it has to be
  if (!missing.length) {
    const fixed = frameCheck(lines, (targets) => {
      const again = [];
      pictures.forEach((px) => {
        CENTERING_STRIPS.forEach((fraction) => {
          again.push(measureStrip(px, fraction, { w: px.w * card.w, h: px.h * card.h }, cropped, prior, targets));
        });
      });
      return again;
    });
    Object.assign(lines, fixed);
  }

  // How much the single strips agree (one centering value per strip)
  const lr = strips
    .filter((s) => LINE_KEYS.slice(0, 4).every((key) => s[key] != null))
    .map((s) => shareOf(s.iL - s.oL, s.oR - s.iR));
  const tb = strips
    .filter((s) => LINE_KEYS.slice(4).every((key) => s[key] != null))
    .map((s) => shareOf(s.iT - s.oT, s.oB - s.iB));

  return {
    lines,
    stats: {
      measurements: strips.length,
      lrCount: lr.length,
      tbCount: tb.length,
      lrSpread: spreadOf(lr),
      tbSpread: spreadOf(tb),
      missing,
    },
  };
}

// ---------- The printed frame ----------
// A card is 63 x 88 mm and its printed frame has a fixed size; only where it
// sits varies (the centering). So left + right border and top + bottom border
// are nearly the same on every card of a kind: fronts about equal, backs
// with top + bottom up to ~1 mm more (measured on real scans). When the two
// sums disagree by much more, one inner line is on something else (text in
// the border, a title bar, glare): the bigger border of the axis that's too
// big is looked for again where the frame says it should be, thin frame
// lines included, and only kept when the frame then fits clearly better.

// CARD_MM (app.js): the card in mm
const FRAME_DIFFERENCE = { min: -0.8, max: 1.1, expected: 0.3 }; // top + bottom minus left + right, mm (real cards: up to ~0.9)
const frameSums = (l) => ({
  lr: (((l.iL - l.oL) + (l.oR - l.iR)) / (l.oR - l.oL)) * CARD_MM.width,
  tb: (((l.iT - l.oT) + (l.oB - l.iB)) / (l.oB - l.oT)) * CARD_MM.height,
});
const frameOff = (l) => {
  const { lr, tb } = frameSums(l);
  return tb - lr;
};

// remeasure(targets) -> strips. Returns the lines it changed ({ iT: … })
function frameCheck(lines, remeasure) {
  const changed = {};
  let current = { ...lines };
  for (let attempt = 0; attempt < 2; attempt++) {
    const off = frameOff(current);
    if (off <= FRAME_DIFFERENCE.max && off >= FRAME_DIFFERENCE.min) break;
    const { lr, tb } = frameSums(current);
    const mmX = (current.oR - current.oL) / CARD_MM.width; // picture share per mm
    const mmY = (current.oB - current.oT) / CARD_MM.height;
    const border = {
      iL: (current.iL - current.oL) / mmX,
      iR: (current.oR - current.iR) / mmX,
      iT: (current.iT - current.oT) / mmY,
      iB: (current.oB - current.iB) / mmY,
    };
    // Which line: the bigger border on the axis that's too big
    const vertical = off > FRAME_DIFFERENCE.max;
    const key = vertical ? (border.iT > border.iB ? "iT" : "iB") : border.iL > border.iR ? "iL" : "iR";
    const other = { iT: "iB", iB: "iT", iL: "iR", iR: "iL" }[key];
    const goal = (vertical ? lr + FRAME_DIFFERENCE.expected : tb - FRAME_DIFFERENCE.expected) - border[other]; // mm
    if (goal < 0.8) break;
    const per = vertical ? mmY : mmX;
    const position = { iL: current.oL + goal * per, iR: current.oR - goal * per, iT: current.oT + goal * per, iB: current.oB - goal * per }[key];
    const strips = remeasure({ [key]: position, window: 0.6 * per });
    const value = median(strips.map((s) => s[key]).filter((v) => v != null));
    if (value == null) break;
    const tried = { ...current, [key]: value };
    const before = Math.abs(frameOff(current) - FRAME_DIFFERENCE.expected);
    const after = Math.abs(frameOff(tried) - FRAME_DIFFERENCE.expected);
    if (after >= before - 0.5) break;
    current = tried;
    changed[key] = value;
  }
  return changed;
}

// Is the picture cut at the card's edge (no background around it)? A card
// has rounded corners: then the picture's corners show what's behind the
// card while the middle of each picture edge shows the card's border. With
// background all around, corners and edge middles look the same.
function looksCutAtCardEdge(source) {
  const px = readPixels(source, 300);
  const patch = (cx, cy) => {
    const size = Math.max(2, Math.round(Math.min(px.w, px.h) * 0.02));
    const sum = [0, 0, 0];
    let count = 0;
    for (let y = Math.max(0, cy - size); y < Math.min(px.h, cy + size); y++) {
      for (let x = Math.max(0, cx - size); x < Math.min(px.w, cx + size); x++) {
        const p = (y * px.w + x) * 4;
        sum[0] += px.data[p]; sum[1] += px.data[p + 1]; sum[2] += px.data[p + 2];
        count += 1;
      }
    }
    return sum.map((value) => value / count);
  };
  const inset = 2;
  const corners = [patch(inset, inset), patch(px.w - 1 - inset, inset), patch(inset, px.h - 1 - inset), patch(px.w - 1 - inset, px.h - 1 - inset)];
  const edges = [patch(px.w >> 1, inset), patch(px.w >> 1, px.h - 1 - inset), patch(inset, px.h >> 1), patch(px.w - 1 - inset, px.h >> 1)];
  const average = (list) => [0, 1, 2].map((c) => list.reduce((sum, colour) => sum + colour[c], 0) / list.length);
  const a = average(corners);
  const b = average(edges);
  const difference = Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]);
  // The edge middles also have to agree with each other (one border colour)
  const edgeSpread = Math.max(...edges.map((colour) => Math.abs(colour[0] - b[0]) + Math.abs(colour[1] - b[1]) + Math.abs(colour[2] - b[2])));
  return difference > 60 && edgeSpread < 60;
}

function measureCentering(source, prior = null) {
  const cropped = !prior && looksCutAtCardEdge(source);
  return { ...analyseCentering(source, cropped, prior), cropped };
}

// Camera pictures: where the card was in the kept picture when it was taken
// (aim: see cameraAim in app.js), else where the outline used to put it
const outlinePrior = (aim = null) => {
  if (aim) return { ...aim, window: 0.09 };
  const inset = SCAN_MARGIN / (1 + 2 * SCAN_MARGIN);
  return { oL: inset, oR: 1 - inset, oT: inset, oB: 1 - inset, window: 0.09 };
};

// outer < inner < inner < outer on both axes (also after dragging)
const MIN_GAP = 0.002;
function keepLineOrder(lines) {
  [["oL", "iL", "iR", "oR"], ["oT", "iT", "iB", "oB"]].forEach((keys) => {
    for (let k = 1; k < keys.length; k++) {
      if (lines[keys[k]] < lines[keys[k - 1]] + MIN_GAP) lines[keys[k]] = Math.min(1, lines[keys[k - 1]] + MIN_GAP);
    }
  });
}

// ---------- Straightening the card ----------
// Photos are rarely perfectly straight. The card's outline is found roughly
// (straight lines, or a colour map), then its 4 corners exactly (see "The
// card's exact corners": what counts is that the corners sit on the card's
// corners, even when its edges bow a little in between). A perspective
// transform then maps those corners onto an upright 63 x 88 card with an even
// margin: rotation and a slightly tilted phone are both corrected. When the
// card can't be found for sure, nothing is changed.

const STRAIGHT_MARGIN = 0.05; // margin around the straightened card (share of its width)
const STRAIGHT_CARD_HEIGHT = 1400; // px of the straightened card

// ---------- Card or background: a colour map ----------
// The photo's outer frame shows only background (table, plastic, sleeve...).
// Its colours are learned (up to 4 groups), and every pixel gets a score:
// how unlike the background it is. The card is then one bright blob (art,
// holo and glare included); a top-loader's or sleeve's edges are thin lines
// in background colours. From the middle outwards, the card ends where a
// solid stretch of background begins.

const MAP_SIZE = 360; // px, width of the colour map

// Groups of similar colours (k-means), for the background
function colourGroups(samples, k) {
  const centres = [];
  for (let i = 0; i < k; i++) centres.push(samples[Math.floor(((i + 0.5) * samples.length) / k)].slice());
  let assignment = new Array(samples.length).fill(0);
  for (let round = 0; round < 8; round++) {
    samples.forEach((colour, i) => {
      let best = 0;
      let bestDistance = Infinity;
      centres.forEach((centre, c) => {
        const d = colourDistance(colour, centre);
        if (d < bestDistance) {
          bestDistance = d;
          best = c;
        }
      });
      assignment[i] = best;
    });
    centres.forEach((centre, c) => {
      const members = samples.filter((_, i) => assignment[i] === c);
      if (members.length) for (let ch = 0; ch < 3; ch++) centre[ch] = members.reduce((sum, m) => sum + m[ch], 0) / members.length;
    });
  }
  // Groups with very few members are probably the card reaching the frame
  return centres.filter((_, c) => assignment.filter((a) => a === c).length >= samples.length * 0.04);
}

// { w, h, card: Uint8Array (1 = card), score } at MAP_SIZE
function cardMap(source) {
  const px = readPixels(source, MAP_SIZE);
  const { data, w, h } = px;
  const band = Math.max(3, Math.round(Math.min(w, h) * 0.035));
  const samples = [];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (x >= band && x < w - band && y >= band && y < h - band) continue;
      if ((x + y) % 2) continue; // every other pixel is plenty
      const p = (y * w + x) * 4;
      samples.push([data[p], data[p + 1], data[p + 2]]);
    }
  }
  const background = colourGroups(samples, 4);

  const score = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const colour = [data[i * 4], data[i * 4 + 1], data[i * 4 + 2]];
    let nearest = Infinity;
    for (const centre of background) nearest = Math.min(nearest, colourDistance(colour, centre));
    score[i] = nearest;
  }

  // Card vs background: the split that separates the scores best (Otsu)
  const bins = new Float64Array(256);
  for (let i = 0; i < score.length; i++) bins[Math.min(255, Math.floor(score[i] / 3))] += 1;
  let total = 0;
  for (let b = 0; b < 256; b++) total += b * bins[b];
  let below = 0;
  let belowSum = 0;
  let bestSplit = 10;
  let bestVariance = -1;
  for (let b = 0; b < 256; b++) {
    below += bins[b];
    belowSum += b * bins[b];
    const above = score.length - below;
    if (!below || !above) continue;
    const meanBelow = belowSum / below;
    const meanAbove = (total - belowSum) / above;
    const variance = below * above * (meanBelow - meanAbove) ** 2;
    if (variance > bestVariance) {
      bestVariance = variance;
      bestSplit = b;
    }
  }
  const split = Math.max(12, (bestSplit + 0.5) * 3); // at least a clear colour difference

  const card = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) card[i] = score[i] > split ? 1 : 0;
  // Tidy: a pixel follows the majority of its 3 x 3 neighbourhood
  const tidy = new Uint8Array(w * h);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      let sum = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) sum += card[(y + dy) * w + x + dx];
      tidy[y * w + x] = sum >= 5 ? 1 : 0;
    }
  }

  // Fill the holes: white or silver parts of the artwork, glare... look like
  // background, but the real background can't reach them from the photo's
  // edge without crossing the card. Everything it can't reach is card.
  const outside = new Uint8Array(w * h);
  const queue = new Int32Array(w * h);
  let head = 0;
  let tail = 0;
  const visit = (i) => {
    if (!outside[i] && !tidy[i]) {
      outside[i] = 1;
      queue[tail++] = i;
    }
  };
  for (let x = 0; x < w; x++) {
    visit(x);
    visit((h - 1) * w + x);
  }
  for (let y = 0; y < h; y++) {
    visit(y * w);
    visit(y * w + w - 1);
  }
  while (head < tail) {
    const i = queue[head++];
    const x = i % w;
    if (x > 0) visit(i - 1);
    if (x < w - 1) visit(i + 1);
    if (i >= w) visit(i - w);
    if (i < w * (h - 1)) visit(i + w);
  }
  const solid = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) solid[i] = outside[i] ? 0 : 1;
  return { w, h, card: solid, score, split };
}

// From (x, y) in direction (dx, dy): where a solid stretch of background
// begins (the card's edge), or null when the card isn't left
function edgeFromInside(map, x, y, dx, dy, run) {
  const { w, h, card } = map;
  let gap = 0;
  let lastCard = null;
  for (let i = 0; ; i++) {
    const px = Math.round(x + dx * i);
    const py = Math.round(y + dy * i);
    if (px < 0 || py < 0 || px >= w || py >= h) return lastCard === null ? null : { x: lastCard[0] + dx * 0.5, y: lastCard[1] + dy * 0.5, open: true };
    if (card[py * w + px]) {
      lastCard = [px, py];
      gap = 0;
    } else if (lastCard && ++gap >= run) {
      return { x: lastCard[0] + dx * 0.5, y: lastCard[1] + dy * 0.5, open: false };
    }
  }
}

// Straight line through points, robust: fit, leave out the worst, fit again.
// Points are [t, value]; the line is value = slope * t + offset.
function fitLine(points) {
  let use = points;
  let line = null;
  for (let round = 0; round < 4 && use.length >= 6; round++) {
    const n = use.length;
    const mt = use.reduce((sum, [t]) => sum + t, 0) / n;
    const mv = use.reduce((sum, [, v]) => sum + v, 0) / n;
    let stt = 0;
    let stv = 0;
    use.forEach(([t, v]) => {
      stt += (t - mt) ** 2;
      stv += (t - mt) * (v - mv);
    });
    const slope = stt ? stv / stt : 0;
    line = { slope, offset: mv - slope * mt };
    const residuals = points.map(([t, v]) => Math.abs(v - (line.slope * t + line.offset)));
    const typical = median(residuals.slice()) || 0.5;
    const keep = points.filter((_, i) => residuals[i] <= Math.max(1.5, typical * 2.5));
    if (keep.length === use.length) break;
    use = keep;
  }
  if (!line || use.length < 6) return null;
  line.points = use.length;
  return line;
}

// The card's outer edge near a rough position along one line: a clear,
// lasting colour change (the full-size photo is more precise than the map).
// border: the card's border colour on this side, when known. Then the
// outermost change into that colour counts (read from outside in): a sleeve's
// or top-loader's edge just outside the card changes into plastic, text
// printed on the border near a corner (set number, illustrator) into ink.
// Otherwise (or when nothing matches) the change closest to the rough position.
function refineEdge(edges, near, window, border = null, around = null) {
  const candidates = edgeCandidates(edges, Math.max(0, Math.round(near - window - STEP_GAP - STEP_WIDTH)), Math.min(edges.step.length, Math.round(near + window + STEP_GAP + STEP_WIDTH)));
  const inWindow = candidates.filter((edge) => Math.abs(edge.at - near) <= window);
  if (!inWindow.length) return null;
  const strongest = Math.max(...inWindow.map((edge) => edge.strength));
  const persist = Math.max(6, edges.step.length * 0.02);
  let closest = null;
  for (const edge of inWindow) {
    if (edge.strength < strongest * 0.45) continue;
    const before = meanColour(edges.profile, edge.at - STEP_GAP - persist, edge.at - STEP_GAP);
    const after = meanColour(edges.profile, edge.at + STEP_GAP, edge.at + STEP_GAP + persist);
    if (colourDistance(before, after) < 25) continue;
    if (border) {
      const justInside = meanColour(edges.profile, edge.at + STEP_GAP, edge.at + STEP_GAP + 4);
      const justOutside = meanColour(edges.profile, edge.at - STEP_GAP - 4, edge.at - STEP_GAP);
      const toBorder = colourDistance(justInside, border);
      // ...and from what's around the card (not from ink on the border)
      const fromAround = !around || colourDistance(justOutside, around) < colourDistance(justOutside, border);
      if (toBorder < 45 && toBorder < 0.6 * colourDistance(before, border) && fromAround) return edge.at;
    }
    if (!closest || Math.abs(edge.at - near) < Math.abs(closest.at - near)) closest = edge;
  }
  return closest ? closest.at : null;
}

// Where 2 lines cross: x = a*y + b (left / right) and y = c*x + d (top / bottom)
function crossLines(vertical, horizontal) {
  const { slope: a, offset: b } = vertical;
  const { slope: c, offset: d } = horizontal;
  const x = (a * d + b) / (1 - a * c);
  return [x, c * x + d];
}

// Card-shaped, strictly: near-right corners, opposite sides about as long,
// a card's proportions (63 : 88). Returns "portrait", "landscape" or null.
function cardShape(corners, tolerance = 1) {
  const length = ([x1, y1], [x2, y2]) => Math.hypot(x2 - x1, y2 - y1);
  const top = length(corners[0], corners[1]);
  const bottom = length(corners[3], corners[2]);
  const left = length(corners[0], corners[3]);
  const right = length(corners[1], corners[2]);
  if (Math.abs(top - bottom) > 0.06 * tolerance * Math.max(top, bottom)) return null;
  if (Math.abs(left - right) > 0.06 * tolerance * Math.max(left, right)) return null;
  for (let i = 0; i < 4; i++) {
    const [x0, y0] = corners[(i + 3) % 4];
    const [x1, y1] = corners[i];
    const [x2, y2] = corners[(i + 1) % 4];
    const a = [x0 - x1, y0 - y1];
    const b = [x2 - x1, y2 - y1];
    const cos = (a[0] * b[0] + a[1] * b[1]) / (Math.hypot(...a) * Math.hypot(...b));
    if (Math.abs((Math.acos(Math.max(-1, Math.min(1, cos))) * 180) / Math.PI - 90) > 5 * tolerance) return null;
  }
  const ratio = (top + bottom) / (left + right);
  const cardRatio = 63 / 88;
  if (Math.abs(ratio - cardRatio) < 0.06 * tolerance) return "portrait";
  if (Math.abs(ratio - 1 / cardRatio) < 0.12 * tolerance) return "landscape";
  return null;
}

// ---------- Card outline from straight lines ----------
// Like document-scanner apps: the photo becomes an edge map (blurred a little
// so holo sparkle doesn't count), and every straight line per side (tilted
// up to about 19 degrees) is scored by how strongly it follows an edge. The
// best few lines per side are candidates: the artwork box, the card, the
// top-loader, a table edge... Every combination of a left, right, top and
// bottom line is tried; the card is the one with near-right corners and a
// card's proportions, 63 : 88 = 0.716 (the artwork box is about 0.69, a
// top-loader's opening about 0.75). Each side has its own line, so a photo
// taken at a slight angle (one side closer, so bigger) is also caught.

const LINE_MAP_WIDTH = 480;
const LINE_CANDIDATES = 16; // per side
const CARD_RATIO = 63 / 88;

// Edge maps: how strongly the colour changes left-right (gx) and up-down (gy)
function edgeMaps(source) {
  const px = readPixels(source, LINE_MAP_WIDTH);
  const { data, w, h } = px;
  // Blur (box 5 x 5, as two passes) so fine holo texture fades out
  const blurred = new Float32Array(w * h * 3);
  const temp = new Float32Array(w * h * 3);
  const radius = 2;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      for (let c = 0; c < 3; c++) {
        let sum = 0;
        let count = 0;
        for (let d = -radius; d <= radius; d++) {
          const xx = x + d;
          if (xx < 0 || xx >= w) continue;
          sum += data[(y * w + xx) * 4 + c];
          count += 1;
        }
        temp[(y * w + x) * 3 + c] = sum / count;
      }
    }
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      for (let c = 0; c < 3; c++) {
        let sum = 0;
        let count = 0;
        for (let d = -radius; d <= radius; d++) {
          const yy = y + d;
          if (yy < 0 || yy >= h) continue;
          sum += temp[(yy * w + x) * 3 + c];
          count += 1;
        }
        blurred[(y * w + x) * 3 + c] = sum / count;
      }
    }
  }
  const gx = new Float32Array(w * h);
  const gy = new Float32Array(w * h);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      let sx = 0;
      let sy = 0;
      for (let c = 0; c < 3; c++) {
        sx += Math.abs(blurred[(y * w + x + 1) * 3 + c] - blurred[(y * w + x - 1) * 3 + c]);
        sy += Math.abs(blurred[((y + 1) * w + x) * 3 + c] - blurred[((y - 1) * w + x) * 3 + c]);
      }
      gx[y * w + x] = sx;
      gy[y * w + x] = sy;
    }
  }

  // The background's colours, from the photo's outer frame
  const band = Math.max(3, Math.round(Math.min(w, h) * 0.035));
  const samples = [];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (x >= band && x < w - band && y >= band && y < h - band) continue;
      if ((x + y) % 3) continue;
      const i = (y * w + x) * 3;
      samples.push([blurred[i], blurred[i + 1], blurred[i + 2]]);
    }
  }
  const background = colourGroups(samples, 4);
  return { w, h, gx, gy, blurred, background };
}

// How unlike the background the strip just outside a side line is (0 = it is
// background, as outside a real card edge). Worst of the sampled spots' typical value.
function outsideDifference(maps, line, vertical, outward) {
  const { w, h, blurred, background } = maps;
  const along = vertical ? h : w;
  const middle = along / 2;
  const offset = Math.max(3, Math.round((vertical ? w : h) * 0.015)) * outward;
  const distances = [];
  for (let t = Math.round(along * 0.2); t < along * 0.8; t += 4) {
    const pos = Math.round(line.slope * t + line.offset + offset);
    const x = vertical ? pos : t;
    const y = vertical ? t : pos;
    if (x < 0 || y < 0 || x >= w || y >= h) continue;
    const i = (y * w + x) * 3;
    const colour = [blurred[i], blurred[i + 1], blurred[i + 2]];
    let nearest = Infinity;
    for (const centre of background) nearest = Math.min(nearest, colourDistance(colour, centre));
    distances.push(nearest);
  }
  return distances.length ? median(distances) : 0;
}

// The typical colour of the strip just inside a side line (the card's border,
// when it's the card's edge): per colour channel, the middle value
function insideColour(maps, line, vertical, inward) {
  const { w, h, blurred } = maps;
  const along = vertical ? h : w;
  const offset = Math.max(3, Math.round((vertical ? w : h) * 0.012)) * inward;
  const channels = [[], [], []];
  for (let t = Math.round(along * 0.25); t < along * 0.75; t += 4) {
    const pos = Math.round(line.slope * t + line.offset + offset);
    const x = vertical ? pos : t;
    const y = vertical ? t : pos;
    if (x < 0 || y < 0 || x >= w || y >= h) continue;
    const i = (y * w + x) * 3;
    for (let c = 0; c < 3; c++) channels[c].push(blurred[i + c]);
  }
  return channels[0].length ? channels.map((values) => median(values)) : null;
}

// How different the 4 sides' inside colours are (a card's border is one
// colour all round; lines mixed from the card, its border's inner edge and a
// top-loader are not): the biggest difference between any 2 sides
function insideSpread(colours) {
  if (colours.some((colour) => !colour)) return 255;
  let worst = 0;
  for (let i = 0; i < 4; i++) for (let j = i + 1; j < 4; j++) worst = Math.max(worst, colourDistance(colours[i], colours[j]));
  return worst;
}

// Candidate lines for one direction. vertical: x = pos + slope * (y - h/2)
// (left / right edges, scored on gx); otherwise y = pos + slope * (x - w/2).
// Only the middle 70 % of the line counts (the card's corners are rounded).
function lineCandidates(maps, vertical) {
  const { w, h } = maps;
  const along = vertical ? h : w; // length of a line
  const across = vertical ? w : h; // positions
  const g = vertical ? maps.gx : maps.gy;
  const slopes = [];
  for (let s = -0.34; s <= 0.3401; s += 0.01) slopes.push(s);
  const from = Math.round(along * 0.15);
  const to = Math.round(along * 0.85);
  const middle = along / 2;
  const scores = new Float32Array(slopes.length * across);
  slopes.forEach((slope, si) => {
    for (let pos = 0; pos < across; pos++) {
      let sum = 0;
      let count = 0;
      for (let t = from; t < to; t += 2) {
        const q = Math.round(pos + slope * (t - middle));
        if (q < 1 || q >= across - 1) continue;
        sum += vertical ? g[t * w + q] : g[q * w + t];
        count += 1;
      }
      scores[si * across + pos] = count > (to - from) / 4 ? sum / count : 0;
    }
  });
  // Local best lines (no stronger line very close in position and slope)
  const found = [];
  for (let si = 0; si < slopes.length; si++) {
    for (let pos = 2; pos < across - 2; pos++) {
      const value = scores[si * across + pos];
      if (value <= 0) continue;
      let best = true;
      for (let ds = -3; ds <= 3 && best; ds++) {
        const sj = si + ds;
        if (sj < 0 || sj >= slopes.length) continue;
        for (let dp = -4; dp <= 4; dp++) {
          if (!ds && !dp) continue;
          const other = scores[sj * across + pos + dp];
          if (other > value || (other === value && (ds < 0 || (ds === 0 && dp < 0)))) {
            best = false;
            break;
          }
        }
      }
      if (best) found.push({ pos, slope: slopes[si], score: value });
    }
  }
  found.sort((a, b) => b.score - a.score);
  // Text lines and the artwork box make strong lines too: enough candidates
  // per side that the card's own edge is among them
  const firstHalf = found.filter((line) => line.pos < across / 2).slice(0, LINE_CANDIDATES);
  const secondHalf = found.filter((line) => line.pos >= across / 2).slice(0, LINE_CANDIDATES);
  return { firstHalf, secondHalf, middle: (vertical ? h : w) / 2 };
}

// The card's 4 corners from straight lines (top-left, top-right, bottom-right,
// bottom-left, in the source's pixels), or null
// exact: the picture the edges are placed on in the end (the original when
// the lines were found on an enhanced copy)
function cornersFromLines(source, exact = source) {
  const maps = edgeMaps(source);
  const verticals = lineCandidates(maps, true);
  const horizontals = lineCandidates(maps, false);
  const toLine = (line, middle) => ({ slope: line.slope, offset: line.pos - line.slope * middle });
  // Per candidate line, once: the line, what's just outside it and just inside
  const prepare = (list, middle, vertical, outward) =>
    list.map((line) => {
      const shape = toLine(line, middle);
      return {
        ...line,
        line: shape,
        outside: outsideDifference(maps, shape, vertical, outward),
        outsideColour: insideColour(maps, shape, vertical, outward),
        inside: insideColour(maps, shape, vertical, -outward),
      };
    });
  const lefts = prepare(verticals.firstHalf, verticals.middle, true, -1);
  const rights = prepare(verticals.secondHalf, verticals.middle, true, 1);
  const tops = prepare(horizontals.firstHalf, horizontals.middle, false, -1);
  const bottoms = prepare(horizontals.secondHalf, horizontals.middle, false, 1);
  const length = ([x1, y1], [x2, y2]) => Math.hypot(x2 - x1, y2 - y1);
  const accepted = [];
  for (const left of lefts) {
    for (const right of rights) {
        for (const top of tops) {
            for (const bottom of bottoms) {
            const L = left.line;
          const R = right.line;
          const T = top.line;
          const B = bottom.line;
          const corners = [crossLines(L, T), crossLines(R, T), crossLines(R, B), crossLines(L, B)];
          if (!cardShape(corners, 1.3)) continue;
          const ratio =
            (length(corners[0], corners[1]) + length(corners[3], corners[2])) /
            (length(corners[0], corners[3]) + length(corners[1], corners[2]));
          const error = Math.min(Math.abs(ratio - CARD_RATIO) / CARD_RATIO, Math.abs(ratio - 1 / CARD_RATIO) / (1 / CARD_RATIO));
          if (error > 0.03) continue;
          // Just outside a real card edge there's background (outside the
          // artwork box or a line in the card there's still card). Or a
          // top-loader / sleeve: then the ring around the card is one colour
          // all round, clearly unlike the card's border just inside.
          const sides = [left, right, top, bottom];
          const ring =
            insideSpread(sides.map((side) => side.outsideColour)) < 45 &&
            sides.every((side) => side.outsideColour && side.inside && colourDistance(side.outsideColour, side.inside) > 60);
          const outside = ring ? 0 : Math.max(left.outside, right.outside, top.outside, bottom.outside);
          if (outside > 75) continue;
          // Strong edges all round, proportions close to a card's
          const strength = Math.min(left.score, right.score, top.score, bottom.score) * 2 + left.score + right.score + top.score + bottom.score;
          // Opposite sides of one rectangle are parallel (a slightly tilted
          // phone makes them differ a little); lines mixed from the card and
          // the top-loader it sits crooked in are not
          const parallel =
            Math.exp(-(((left.slope - right.slope) / 0.04) ** 2)) * Math.exp(-(((top.slope - bottom.slope) / 0.04) ** 2));
          // Just inside, all 4 sides show the same border colour. Counts as
          // much as the outside is unsure: with clear background all round it
          // hardly matters (a full-art card's border is every colour)
          const spread = insideSpread([left.inside, right.inside, top.inside, bottom.inside]);
          const unsure = ring ? 1 : Math.min(1, outside / 75);
          const value =
            (strength * (1 - (error / 0.03) * 0.8) * parallel) / (1 + outside / 30) / (1 + (spread / 40) ** 2 * unsure);
          accepted.push({ value, sides, lines: { left: L, right: R, top: T, bottom: B } });
        }
      }
    }
  }
  let best = accepted.reduce((top, combo) => (!top || combo.value > top.value ? combo : top), null);
  // The border's inner edge can look like a card in a ring too (the border is
  // one colour all round). The card is then the shape just around it: a
  // border's width further out on every side, its border the colour of that
  // ring, with a clear edge all round (a sleeve's faint edge doesn't count).
  const at = (side, vertical) => side.line.slope * (vertical ? maps.h / 2 : maps.w / 2) + side.line.offset;
  for (let round = 0; best && round < 3; round++) {
    const [bl, br, bt, bb] = best.sides;
    const width = at(br, true) - at(bl, true);
    const height = at(bb, false) - at(bt, false);
    const around = accepted.filter((combo) => {
      if (combo.value < best.value * 0.25) return false;
      const [l, r, t, b] = combo.sides;
      const gaps = [
        (at(bl, true) - at(l, true)) / width,
        (at(r, true) - at(br, true)) / width,
        (at(bt, false) - at(t, false)) / height,
        (at(b, false) - at(bb, false)) / height,
      ];
      if (gaps.some((gap) => gap < 0.012 || gap > 0.12)) return false;
      return combo.sides.every(
        (side, k) =>
          side.inside && side.outsideColour && best.sides[k].outsideColour &&
          colourDistance(side.inside, best.sides[k].outsideColour) < 45 &&
          colourDistance(side.inside, side.outsideColour) > 60,
      );
    });
    if (!around.length) break;
    best = around.reduce((top, combo) => (combo.value > top.value ? combo : top));
  }
  if (!best) return null;
  return refineCorners(exact, best.lines, maps.w);
}

// Places rough side lines (at map width mapWidth) exactly on the photo at
// 1000 px and returns the corners in the source's pixels, or null
function refineCorners(source, roughLines, mapWidth) {
  return exactCorners(source, roughLines, mapWidth, 0.018);
}

// ---------- The card's exact corners ----------
// A card is rarely perfectly flat: in a sleeve or top-loader its edges bow a
// little, so one straight line through a whole edge misses the corners (it
// runs through the middle of the edge). What counts is the corners: the card
// is straightened by them. So the edge is found all along each side (between
// the rough corners), and each corner is where 2 short lines cross: each
// fitted only to the part of its side next to that corner. The rounded corner
// itself is left out (the first 7 % of the side); the corner is where the
// straight parts of the 2 edges would meet, as on a square-cut card.
const EDGE_POINTS = 56; // points per side
const NEAR_CORNER = [0.07, 0.36]; // part of a side used for the corner next to it

function exactCorners(source, roughLines, mapWidth, windowShare, { shapeTolerance = 1.3, ratioTolerance = 0.04 } = {}) {
  const px = readPixels(source, 1000);
  const toPx = px.w / mapWidth;
  const rough = Object.fromEntries(
    Object.entries(roughLines).map(([name, line]) => [name, { slope: line.slope, offset: line.offset * toPx }]),
  );
  const at = (line, t) => line.slope * t + line.offset;
  const roughCorners = [
    crossLines(rough.left, rough.top),
    crossLines(rough.right, rough.top),
    crossLines(rough.right, rough.bottom),
    crossLines(rough.left, rough.bottom),
  ];
  const window = Math.max(4, px.w * windowShare);

  // The card's border colour on each side: just inside the rough line, along
  // the middle of the side (per colour channel, the middle value); with
  // inward = -1 what's just outside instead
  const inset = Math.max(3, px.w * 0.012);
  const borderColour = (name, a, b, vertical, inward) => {
    const from = vertical ? roughCorners[a][1] : roughCorners[a][0];
    const to = vertical ? roughCorners[b][1] : roughCorners[b][0];
    const channels = [[], [], []];
    for (let k = 0; k <= 20; k++) {
      const t = Math.round(from + (to - from) * (0.3 + (0.4 * k) / 20));
      const pos = Math.round(at(rough[name], t) + inset * inward);
      const x = vertical ? pos : t;
      const y = vertical ? t : pos;
      if (x < 0 || y < 0 || x >= px.w || y >= px.h) continue;
      const p = (y * px.w + x) * 4;
      for (let c = 0; c < 3; c++) channels[c].push(px.data[p + c]);
    }
    return channels[0].length ? channels.map((values) => median(values)) : null;
  };
  const borders = {
    left: borderColour("left", 0, 3, true, 1),
    right: borderColour("right", 1, 2, true, -1),
    top: borderColour("top", 0, 1, false, 1),
    bottom: borderColour("bottom", 3, 2, false, -1),
  };
  // What's around the card, just outside each side (background, plastic...)
  const arounds = {
    left: borderColour("left", 0, 3, true, -1),
    right: borderColour("right", 1, 2, true, 1),
    top: borderColour("top", 0, 1, false, -1),
    bottom: borderColour("bottom", 3, 2, false, 1),
  };

  // Edge points along one side, from corner a to corner b: [t, position, share]
  // (share: 0 at a, 1 at b). Vertical sides: t = y; horizontal: t = x.
  const sidePoints = (name, a, b, vertical, reverse) => {
    const from = vertical ? roughCorners[a][1] : roughCorners[a][0];
    const to = vertical ? roughCorners[b][1] : roughCorners[b][0];
    const limit = vertical ? px.h : px.w;
    const points = [];
    for (let k = 0; k < EDGE_POINTS; k++) {
      const share = 0.02 + (0.96 * k) / (EDGE_POINTS - 1);
      const t = from + (to - from) * share;
      if (t < 2 || t > limit - 3) continue;
      const profile = edgesOf(colourProfile(px, vertical ? "x" : "y", t - 1, t + 2));
      const size = vertical ? px.w : px.h;
      const expected = at(rough[name], t);
      const found = reverse
        ? refineEdge(reverseEdges(profile), size - 1 - expected, window, borders[name], arounds[name])
        : refineEdge(profile, expected, window, borders[name], arounds[name]);
      if (found !== null) points.push([t, reverse ? size - 1 - found : found, share]);
    }
    return points;
  };
  const sides = {
    left: sidePoints("left", 0, 3, true, false), // share 0 at the top-left corner
    right: sidePoints("right", 1, 2, true, true), // share 0 at the top-right corner
    top: sidePoints("top", 0, 1, false, false), // share 0 at the top-left corner
    bottom: sidePoints("bottom", 3, 2, false, true), // share 0 at the bottom-left corner
  };

  // A whole side's line (where the photo gives no clear edge: the rough line)
  const whole = Object.fromEntries(
    Object.entries(sides).map(([name, points]) => [name, fitLine(points.map(([t, v]) => [t, v])) || rough[name]]),
  );
  if (Object.values(sides).some((points) => points.length < EDGE_POINTS * 0.35)) return null;

  // The line of one side next to one of its corners (end: 0 or 1)
  const nearLine = (name, end) => {
    const points = sides[name]
      .filter(([, , share]) => {
        const fromCorner = end === 0 ? share : 1 - share;
        return fromCorner >= NEAR_CORNER[0] && fromCorner <= NEAR_CORNER[1];
      })
      .map(([t, v]) => [t, v]);
    const base = whole[name];
    if (points.length < 4) return base;
    // A short piece's own direction is noisy (a few pixels of glare or ink
    // tilt it a lot). So: the whole side's direction, moved to where this
    // piece of the edge really is (the typical distance of its points)
    const shift = median(points.map(([t, v]) => v - (base.slope * t + base.offset)));
    return { slope: base.slope, offset: base.offset + shift };
  };

  const scale = (source.naturalWidth || source.width) / px.w;
  const corners = [
    crossLines(nearLine("left", 0), nearLine("top", 0)),
    crossLines(nearLine("right", 0), nearLine("top", 1)),
    crossLines(nearLine("right", 1), nearLine("bottom", 1)),
    crossLines(nearLine("left", 1), nearLine("bottom", 0)),
  ].map(([x, y]) => [x * scale, y * scale]);
  // A little more room than strict: a phone not held perfectly flat makes the
  // nearer side a few % longer. The proportions stay a card's, though (a
  // top-loader's are about 0.77)
  const shape = cardShape(corners, shapeTolerance);
  if (!shape) return null;
  const sideLength = ([x1, y1], [x2, y2]) => Math.hypot(x2 - x1, y2 - y1);
  const ratio =
    (sideLength(corners[0], corners[1]) + sideLength(corners[3], corners[2])) /
    (sideLength(corners[0], corners[3]) + sideLength(corners[1], corners[2]));
  const wanted = shape === "portrait" ? CARD_RATIO : 1 / CARD_RATIO;
  if (Math.abs(ratio - wanted) / wanted > ratioTolerance) return null;
  // A card photographed sideways: turn it upright (top-left = what was bottom-left)
  return shape === "landscape" ? [corners[3], corners[0], corners[1], corners[2]] : corners;
}

// An enhanced copy of the photo, like a photo editor's filters: auto levels
// per colour (darkest -> black, lightest -> white), more contrast and
// stronger colours. A grey or silver border then stands out more against
// white plastic. Only for finding the card; it's measured on the original.
function enhancedCopy(source) {
  const width = source.naturalWidth || source.width;
  const height = source.naturalHeight || source.height;
  const canvas = drawScaled(source, width, height);
  const context = canvas.getContext("2d", { willReadFrequently: true });
  const image = context.getImageData(0, 0, width, height);
  const data = image.data;
  // Levels: the 1st and 99th percentile of each colour
  const low = [0, 0, 0];
  const high = [255, 255, 255];
  for (let c = 0; c < 3; c++) {
    const counts = new Uint32Array(256);
    for (let i = c; i < data.length; i += 16) counts[data[i]] += 1; // every 4th pixel
    const total = counts.reduce((sum, n) => sum + n, 0);
    let seen = 0;
    for (let v = 0; v < 256; v++) {
      seen += counts[v];
      if (seen < total * 0.01) low[c] = v;
      if (seen <= total * 0.99) high[c] = v;
    }
    if (high[c] - low[c] < 20) high[c] = low[c] + 20;
  }
  for (let i = 0; i < data.length; i += 4) {
    const levelled = [0, 1, 2].map((c) => Math.min(1, Math.max(0, (data[i + c] - low[c]) / (high[c] - low[c]))));
    // Contrast: an S-curve pushes the mid-tones apart
    const curved = levelled.map((v) => v * v * (3 - 2 * v));
    // Colour: further away from the grey of the same brightness
    const grey = (curved[0] + curved[1] + curved[2]) / 3;
    for (let c = 0; c < 3; c++) data[i + c] = Math.min(255, Math.max(0, (grey + (curved[c] - grey) * 1.6) * 255));
  }
  context.putImageData(image, 0, 0);
  return canvas;
}

// ---------- Card outline with OpenCV ----------
// OpenCV.js (the computer-vision library document scanners are built on,
// about 10 MB, from a CDN on first use) finds the card's outline better than
// the line search below, above all a dark card on a dark table or a busy one,
// and a photo taken at an angle. Edges in all 3 colour channels (brightness,
// red-green, blue-yellow), strong ones and also faint ones -> outlines -> the
// 4-sided ones with a card's proportions and an edge all round -> a straight
// line fitted to each side -> the biggest (the card, not its artwork frame
// inside it) -> placed exactly with exactCorners. Without OpenCV (no
// connection, an old phone) the line search does it all, as before.

const OPENCV_SRC = "https://cdn.jsdelivr.net/npm/@techstark/opencv-js@4.10.0-release.1/dist/opencv.js";
const OPENCV_WAIT_MS = 12000; // how long a scan waits for it the first time
const CV_MAP_SIZE = 800; // px, the longer side the outline is looked for at
const CV_SHAPE_TOLERANCE = 1.4; // photos taken at an angle: not quite a rectangle
const CV_RATIO_TOLERANCE = 0.055; // a top-loader's opening is about 7.5 % off

let openCvLoading = null;

// Starts loading OpenCV (once); resolves true when it's ready, false if not
function loadOpenCV() {
  if (window.cv?.Mat) return Promise.resolve(true);
  openCvLoading ||= new Promise((resolve) => {
    const script = Object.assign(document.createElement("script"), { src: OPENCV_SRC, async: true });
    script.onload = async () => {
      try {
        if (window.cv instanceof Promise) window.cv = await window.cv;
        if (window.cv?.Mat) return resolve(true);
        window.cv.onRuntimeInitialized = () => resolve(true);
      } catch (error) {
        console.error("OpenCV:", error);
        resolve(false);
      }
    };
    script.onerror = () => {
      openCvLoading = null; // try again next time
      script.remove();
      resolve(false);
    };
    document.head.append(script);
  });
  return openCvLoading;
}

// Waits for OpenCV, but not forever: true when it can be used
function openCvReady(waitMs = OPENCV_WAIT_MS) {
  if (window.cv?.Mat) return Promise.resolve(true);
  return Promise.race([loadOpenCV(), new Promise((resolve) => setTimeout(() => resolve(false), waitMs))]);
}

// 4 points in order top-left, top-right, bottom-right, bottom-left
function orderCorners(points) {
  const cx = points.reduce((sum, p) => sum + p[0], 0) / 4;
  const cy = points.reduce((sum, p) => sum + p[1], 0) / 4;
  const around = [...points].sort((a, b) => Math.atan2(a[1] - cy, a[0] - cx) - Math.atan2(b[1] - cy, b[0] - cx));
  let start = 0;
  around.forEach((p, i) => {
    if (p[0] + p[1] < around[start][0] + around[start][1]) start = i;
  });
  return [0, 1, 2, 3].map((k) => around[(start + k) % 4]);
}

// How far the outline's proportions are from a card's (either way up), 0.03 = 3 %
function cardRatioError(c) {
  const length = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
  const ratio = (length(c[0], c[1]) + length(c[3], c[2])) / (length(c[0], c[3]) + length(c[1], c[2]));
  return Math.min(Math.abs(ratio - CARD_RATIO) / CARD_RATIO, Math.abs(ratio - 1 / CARD_RATIO) * CARD_RATIO);
}

// Share of points along the outline's weakest side that are on an edge
// (within 2 px; the rounded corners left out)
function edgeSupport(edges, w, h, corners) {
  let weakest = 1;
  for (let s = 0; s < 4; s++) {
    const [x1, y1] = corners[s];
    const [x2, y2] = corners[(s + 1) % 4];
    let hits = 0;
    let total = 0;
    for (let k = 0; k < 60; k++) {
      const t = 0.1 + (0.8 * k) / 59;
      const x = Math.round(x1 + (x2 - x1) * t);
      const y = Math.round(y1 + (y2 - y1) * t);
      if (x < 0 || y < 0 || x >= w || y >= h) continue;
      total++;
      let hit = false;
      for (let dy = -2; dy <= 2 && !hit; dy++) {
        for (let dx = -2; dx <= 2 && !hit; dx++) {
          const xx = x + dx;
          const yy = y + dy;
          hit = xx >= 0 && yy >= 0 && xx < w && yy < h && edges[yy * w + xx] > 0;
        }
      }
      if (hit) hits++;
    }
    weakest = Math.min(weakest, total ? hits / total : 0);
  }
  return weakest;
}

// A straight line through the outline's points along each side of the rough
// 4-sided shape (which cuts the rounded corners), and where they cross
function sideLines(rough, contour) {
  const points = contour.data32S;
  const perimeter = rough.reduce((sum, p, i) => sum + Math.hypot(rough[(i + 1) % 4][0] - p[0], rough[(i + 1) % 4][1] - p[1]), 0);
  const near = 0.025 * perimeter;
  const sides = [[], [], [], []];
  for (let k = 0; k < points.length; k += 2) {
    const x = points[k];
    const y = points[k + 1];
    for (let s = 0; s < 4; s++) {
      const [x1, y1] = rough[s];
      const [x2, y2] = rough[(s + 1) % 4];
      const dx = x2 - x1;
      const dy = y2 - y1;
      const length2 = dx * dx + dy * dy;
      const t = ((x - x1) * dx + (y - y1) * dy) / length2;
      if (t < 0.12 || t > 0.88) continue;
      if (Math.abs((x - x1) * dy - (y - y1) * dx) / Math.sqrt(length2) < near) sides[s].push([x, y]);
    }
  }
  // Top and bottom: y = slope x + offset; left and right: x = slope y + offset
  const fit = (side, vertical) => {
    if (side.length < 10) return null;
    const u = side.map((p) => (vertical ? p[1] : p[0]));
    const v = side.map((p) => (vertical ? p[0] : p[1]));
    const mu = u.reduce((a, b) => a + b) / u.length;
    const mv = v.reduce((a, b) => a + b) / v.length;
    let suu = 0;
    let suv = 0;
    u.forEach((value, i) => {
      suu += (value - mu) ** 2;
      suv += (value - mu) * (v[i] - mv);
    });
    if (!suu) return null;
    const slope = suv / suu;
    return { slope, offset: mv - slope * mu };
  };
  const lines = { top: fit(sides[0], false), right: fit(sides[1], true), bottom: fit(sides[2], false), left: fit(sides[3], true) };
  return Object.values(lines).some((line) => !line) ? null : lines;
}

// A card's corners are rounded (radius 3 mm on a 63 mm card): the outline
// passes about 0.41 x 3 / 63 = 2 % of the card's width inside the point where
// its straight sides meet. A top-loader's opening, the artwork's frame and a
// sleeve are square there (well under 1 %); a top-loader's outside is rounded
// less (relative to its size). The middle of the 4 corners' cuts, as a share
// of the shorter side.
const CARD_CORNER_CUT = 0.0195;
const CARD_CORNER_CUT_RANGE = [0.0145, 0.03];
function cornerCut(corners, points) {
  const short = Math.min(
    Math.hypot(corners[1][0] - corners[0][0], corners[1][1] - corners[0][1]),
    Math.hypot(corners[3][0] - corners[0][0], corners[3][1] - corners[0][1]),
  );
  const cuts = corners.map(([cx, cy]) => {
    let nearest = Infinity;
    for (let k = 0; k < points.length; k += 2) nearest = Math.min(nearest, Math.hypot(points[k] - cx, points[k + 1] - cy));
    return nearest / short;
  });
  cuts.sort((x, y) => x - y);
  return (cuts[1] + cuts[2]) / 2;
}

// Of two outlines, is a the card rather than b? Rounded like a card first
// (the card, not the top-loader's opening or the artwork frame); of two
// rounded ones the one rounded most like a card (not the top-loader's
// outside); else the bigger one (the card, not its artwork frame, which on
// some cards is rounded too)
function betterCardOutline(a, b) {
  const rounded = (o) => o.cut >= CARD_CORNER_CUT_RANGE[0] && o.cut <= CARD_CORNER_CUT_RANGE[1];
  if (rounded(a) !== rounded(b)) return rounded(a);
  if (rounded(a)) {
    const da = Math.abs(a.cut - CARD_CORNER_CUT);
    const db = Math.abs(b.cut - CARD_CORNER_CUT);
    if (Math.abs(da - db) > 0.002) return da < db;
  }
  return a.area > b.area;
}

// The card's rough outline on a small copy: { lines, mapWidth } or null
function openCvOutline(source) {
  const width = source.naturalWidth || source.width;
  const height = source.naturalHeight || source.height;
  const scale = Math.min(1, CV_MAP_SIZE / Math.max(width, height));
  const small = drawScaled(source, width * scale, height * scale);
  const w = small.width;
  const h = small.height;
  const mats = [];
  const keep = (mat) => (mats.push(mat), mat);
  try {
    const rgba = keep(cv.imread(small));
    const rgb = keep(new cv.Mat());
    cv.cvtColor(rgba, rgb, cv.COLOR_RGBA2RGB);
    const lab = keep(new cv.Mat());
    cv.cvtColor(rgb, lab, cv.COLOR_RGB2Lab);
    const channels = keep(new cv.MatVector());
    cv.split(lab, channels);
    const blurred = [0, 1, 2].map((c) => {
      const out = keep(new cv.Mat());
      cv.GaussianBlur(keep(channels.get(c)), out, new cv.Size(5, 5), 0);
      return out;
    });
    const kernel = keep(cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(3, 3)));
    const margin = 0.012 * Math.max(w, h);
    // Not the photo's own frame (a camera photo has a card's proportions)
    const insidePhoto = (corners) => corners.every(([x, y]) => x > margin && y > margin && x < w - margin && y < h - margin);
    let best = null;
    // Strong edges, then also faint ones (a dark card on a dark table)
    for (const strength of [1, 0.4]) {
      const edges = keep(cv.Mat.zeros(h, w, cv.CV_8U));
      [[25, 75], [12, 36], [12, 36]].forEach(([low, high], c) => {
        const found = keep(new cv.Mat());
        cv.Canny(blurred[c], found, low * strength, high * strength);
        cv.bitwise_or(edges, found, edges);
      });
      const thick = keep(new cv.Mat());
      cv.dilate(edges, thick, kernel);
      const contours = keep(new cv.MatVector());
      cv.findContours(thick, contours, keep(new cv.Mat()), cv.RETR_LIST, cv.CHAIN_APPROX_NONE);
      for (let i = 0; i < contours.size(); i++) {
        const contour = keep(contours.get(i));
        if (cv.contourArea(contour) < 0.04 * w * h) continue;
        const hull = keep(new cv.Mat());
        cv.convexHull(contour, hull);
        const shape = keep(new cv.Mat());
        cv.approxPolyDP(hull, shape, 0.02 * cv.arcLength(hull, true), true);
        if (shape.rows !== 4) continue;
        const rough = orderCorners([0, 1, 2, 3].map((k) => [shape.data32S[k * 2], shape.data32S[k * 2 + 1]]));
        const lines = sideLines(rough, contour);
        if (!lines) continue;
        const corners = [
          crossLines(lines.left, lines.top),
          crossLines(lines.right, lines.top),
          crossLines(lines.right, lines.bottom),
          crossLines(lines.left, lines.bottom),
        ];
        if (!insidePhoto(corners) || !cardShape(corners, CV_SHAPE_TOLERANCE)) continue;
        if (cardRatioError(corners) > CV_RATIO_TOLERANCE || edgeSupport(thick.data, w, h, corners) < 0.6) continue;
        const area = cv.contourArea(shape);
        const candidate = { area, lines, cut: cornerCut(corners, contour.data32S) };
        if (!best || betterCardOutline(candidate, best)) best = candidate;
      }
    }
    const rounded = best && best.cut >= CARD_CORNER_CUT_RANGE[0] && best.cut <= CARD_CORNER_CUT_RANGE[1];
    return best && { lines: best.lines, mapWidth: w, rounded };
  } finally {
    mats.forEach((mat) => mat.delete());
  }
}

// The card's corners found with OpenCV, or null (not loaded, or not found)
function cornersWithOpenCV(source) {
  if (!window.cv?.Mat) return null;
  try {
    const outline = openCvOutline(source);
    if (!outline) return null;
    const tolerance = { shapeTolerance: CV_SHAPE_TOLERANCE, ratioTolerance: CV_RATIO_TOLERANCE };
    if (!outline.rounded) return exactCorners(source, outline.lines, outline.mapWidth, 0.018, tolerance);
    // The card itself (its rounded corners) was found, within a few pixels:
    // placed exactly only close by, so a top-loader's edge right next to the
    // card can't be taken instead; as found if that doesn't work
    return exactCorners(source, outline.lines, outline.mapWidth, 0.008, tolerance) || outlineCorners(source, outline);
  } catch (error) {
    console.error("OpenCV outline:", error);
    return null;
  }
}

// An outline's corners in the source's pixels (upright: top-left first)
function outlineCorners(source, { lines, mapWidth }) {
  const k = (source.naturalWidth || source.width) / mapWidth;
  const scaled = Object.fromEntries(Object.entries(lines).map(([name, line]) => [name, { slope: line.slope, offset: line.offset * k }]));
  const corners = [
    crossLines(scaled.left, scaled.top),
    crossLines(scaled.right, scaled.top),
    crossLines(scaled.right, scaled.bottom),
    crossLines(scaled.left, scaled.bottom),
  ];
  const shape = cardShape(corners, CV_SHAPE_TOLERANCE);
  if (!shape) return null;
  return shape === "landscape" ? [corners[3], corners[0], corners[1], corners[2]] : corners;
}

// The card's 4 corners in the picture (top-left, top-right, bottom-right,
// bottom-left), or null when they can't be found for sure: straight lines
// first, then the same on an enhanced copy, the colour map last.
function findCardCorners(source) {
  const withOpenCV = cornersWithOpenCV(source);
  if (withOpenCV) return withOpenCV;
  const fromLines = cornersFromLines(source);
  if (fromLines) return fromLines;
  const enhanced = enhancedCopy(source);
  // Lines found on the enhanced copy are placed exactly on the original
  const fromEnhanced = cornersFromLines(enhanced, source);
  return fromEnhanced || cornersFromColourMap(source);
}

// The card's 4 corners from the colour map (see cardMap), or null.
// 1. Colour map, from the middle outwards: roughly where each edge is.
// 2. The exact corners near that rough outline (exactCorners), with a
//    card-shape check.
function cornersFromColourMap(source) {
  const map = cardMap(source);
  const run = Math.max(4, Math.round(Math.min(map.w, map.h) * 0.04)); // solid background
  const cx = map.w / 2;
  const cy = map.h / 2;
  const rough = { left: [], right: [], top: [], bottom: [] };
  const LINES = 40;
  for (let k = 0; k < LINES; k++) {
    const f = 0.22 + (0.56 * k) / (LINES - 1);
    const y = map.h * f;
    const x = map.w * f;
    // Start at the middle of the line; if that's background, nothing to find
    const fromMiddleX = map.card[Math.round(y) * map.w + Math.round(cx)] ? cx : null;
    const fromMiddleY = map.card[Math.round(cy) * map.w + Math.round(x)] ? cy : null;
    if (fromMiddleX !== null) {
      const left = edgeFromInside(map, cx, y, -1, 0, run);
      const right = edgeFromInside(map, cx, y, 1, 0, run);
      if (left && !left.open) rough.left.push([y, left.x]);
      if (right && !right.open) rough.right.push([y, right.x]);
    }
    if (fromMiddleY !== null) {
      const top = edgeFromInside(map, x, cy, 0, -1, run);
      const bottom = edgeFromInside(map, x, cy, 0, 1, run);
      if (top && !top.open) rough.top.push([x, top.y]);
      if (bottom && !bottom.open) rough.bottom.push([x, bottom.y]);
    }
  }
  const roughLines = Object.fromEntries(Object.entries(rough).map(([name, points]) => [name, fitLine(points)]));
  if (Object.values(roughLines).some((line) => !line)) return null;
  const roughCorners = [
    crossLines(roughLines.left, roughLines.top),
    crossLines(roughLines.right, roughLines.top),
    crossLines(roughLines.right, roughLines.bottom),
    crossLines(roughLines.left, roughLines.bottom),
  ];
  if (!cardShape(roughCorners, 1.6)) return null; // the rough outline must already look like a card

  // Exact edges and corners on the photo, near the rough lines
  return exactCorners(source, roughLines, map.w, 0.015);
}

// Perspective transform taking (x, y) to (u, v) for 4 point pairs:
// u = (h0 x + h1 y + h2) / (h6 x + h7 y + 1), v = (h3 x + h4 y + h5) / (same)
function homography(from, to) {
  const rows = [];
  from.forEach(([x, y], i) => {
    const [u, v] = to[i];
    rows.push([x, y, 1, 0, 0, 0, -u * x, -u * y, u]);
    rows.push([0, 0, 0, x, y, 1, -v * x, -v * y, v]);
  });
  // Gaussian elimination
  for (let col = 0; col < 8; col++) {
    let pivot = col;
    for (let r = col + 1; r < 8; r++) if (Math.abs(rows[r][col]) > Math.abs(rows[pivot][col])) pivot = r;
    [rows[col], rows[pivot]] = [rows[pivot], rows[col]];
    if (Math.abs(rows[col][col]) < 1e-12) return null;
    for (let r = 0; r < 8; r++) {
      if (r === col) continue;
      const factor = rows[r][col] / rows[col][col];
      for (let c = col; c < 9; c++) rows[r][c] -= factor * rows[col][c];
    }
  }
  return rows.map((row, i) => row[8] / row[i]);
}

// The straightened card with an even margin, or null when it can't be found
// bend: false skips finding how the edges bow (for testing)
// corners: the 4 corners to use (set by hand: taken as they are)
function straightenCard(source, { bend = true, corners: chosen = null } = {}) {
  let corners = chosen || findCardCorners(source);
  if (!corners) return null;

  const cardH = STRAIGHT_CARD_HEIGHT;
  const cardW = Math.round((cardH * 63) / 88);
  const margin = Math.round(cardW * STRAIGHT_MARGIN);
  const width = cardW + margin * 2;
  const height = cardH + margin * 2;
  const target = [
    [margin, margin],
    [margin + cardW, margin],
    [margin + cardW, margin + cardH],
    [margin, margin + cardH],
  ];
  // From the straight picture back into the photo (to look up each pixel)
  let h = homography(target, corners);
  if (!h) return null;

  const sourceWidth = source.naturalWidth || source.width;
  const sourceHeight = source.naturalHeight || source.height;
  const sourceCanvas = drawScaled(source, sourceWidth, sourceHeight);
  const input = sourceCanvas.getContext("2d").getImageData(0, 0, sourceWidth, sourceHeight).data;

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  const card = { left: margin, right: margin + cardW, top: margin, bottom: margin + cardH };

  const render = () => {
    const output = context.createImageData(width, height);
    const out = output.data;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const w = h[6] * x + h[7] * y + 1;
        const u = (h[0] * x + h[1] * y + h[2]) / w;
        const v = (h[3] * x + h[4] * y + h[5]) / w;
        const o = (y * width + x) * 4;
        // Outside the photo: the app's dark background colour
        if (u < 0 || v < 0 || u >= sourceWidth - 1 || v >= sourceHeight - 1) {
          out[o] = 17;
          out[o + 1] = 24;
          out[o + 2] = 39;
          out[o + 3] = 255;
          continue;
        }
        // Bilinear: the 4 nearest pixels, weighted
        const x0 = Math.floor(u);
        const y0 = Math.floor(v);
        const fx = u - x0;
        const fy = v - y0;
        const i00 = (y0 * sourceWidth + x0) * 4;
        const i10 = i00 + 4;
        const i01 = i00 + sourceWidth * 4;
        const i11 = i01 + 4;
        for (let c = 0; c < 3; c++) {
          const upper = input[i00 + c] * (1 - fx) + input[i10 + c] * fx;
          const lower = input[i01 + c] * (1 - fx) + input[i11 + c] * fx;
          out[o + c] = upper * (1 - fy) + lower * fy;
        }
        out[o + 3] = 255;
      }
    }
    return output;
  };

  let output = render();
  let edges = measureBows(output, card);
  // A corner found a little off (on a top-loader's lip next to the card, say)
  // leaves an edge sloping: the corners are worked out again from the card's
  // 4 edges, and the photo straightened once more with them (no bending)
  const refined = !chosen && edges && cornersFromEdges(edges.lines, card);
  if (refined && refined.move > 1.5) {
    const toPhoto = ([x, y]) => {
      const w = h[6] * x + h[7] * y + 1;
      return [(h[0] * x + h[1] * y + h[2]) / w, (h[3] * x + h[4] * y + h[5]) / w];
    };
    const better = refined.corners.map(toPhoto);
    const h2 = homography(target, better);
    if (h2) {
      h = h2;
      corners = better;
      output = render();
      edges = measureBows(output, card);
    }
  }
  context.putImageData(output, 0, 0);
  // Edges that bow a little (the phone's lens, a card bent in its top-loader):
  // the picture stays as it is (bending it warped the artwork), the report
  // draws the lines along the bow instead (see drawLines)
  const bows = bend && edges ? edges.bows : null;

  // How much it was turned (for the report)
  const [[x1, y1], [x2, y2]] = corners;
  const angle = (Math.atan2(y2 - y1, x2 - x1) * 180) / Math.PI;
  // The card's outer edges in the straightened picture (known closely; each
  // strip still finds the exact edge near them: steadier than taking the
  // corners' lines as they are)
  const known = {
    oL: margin / width,
    oR: (margin + cardW) / width,
    oT: margin / height,
    oB: (margin + cardH) / height,
    window: 0.012,
  };
  // As shares of the picture's height (top / bottom) and width (left / right):
  // { l, r } per edge (how far its two ends are from its middle), or 0 when it's straight
  const share = (bow, size) => (bow ? { l: bow.l / size, r: bow.r / size } : 0);
  const bends = bows
    ? { top: share(bows.top, height), bottom: share(bows.bottom, height), left: share(bows.left, width), right: share(bows.right, width) }
    : null;
  return { canvas, angle, known, corners, bends };
}

// ---------- Bowed edges ----------
// After straightening, the corners sit where they should, but an edge can
// still bow between them by a few pixels (the phone's lens, a card bent a
// little in its top-loader); straight lines then miss the card near its
// corners. Along each edge its position is found at many points (not at the
// rounded corners); points that disagree with their neighbours (text, a
// highlight) are left out and a gentle curve c·t² is fitted. Only a clear,
// smooth bow counts. The picture isn't changed: the report draws the lines
// along the bow (drawLines), the numbers are measured as before.

const BOW_MIN = 1.5; // px: less isn't a bow worth following
const BOW_SPAN = 0.82; // how far along each edge it's measured (-span..span; the rounded corners are left out)
const BOW_SAMPLES = 31;

// The card's edge near `expected` along one line through the picture: a clear
// colour change with the card's own border colour on its inner side (sampled
// further in, `inward` = +1 or -1) and something else outside. A sleeve's or
// top-loader's edge next to the card has plastic on both sides, so it doesn't
// count. Of the edges that do, the one closest to `expected`.
function edgeNear(data, width, at, expected, reach, vertical, inward, depth) {
  const band = 2;
  const colourAt = (k) => {
    const sum = [0, 0, 0];
    for (let b = -band; b <= band; b++) {
      const x = vertical ? Math.round(expected + k) : at + b;
      const y = vertical ? at + b : Math.round(expected + k);
      const o = (y * width + x) * 4;
      sum[0] += data[o]; sum[1] += data[o + 1]; sum[2] += data[o + 2];
    }
    return sum.map((value) => value / (2 * band + 1));
  };
  const distance = (a, b) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]);
  // The border's colour: well inside the card, past any bow
  const ref = [0, 0, 0];
  for (let k = 0; k < 4; k++) colourAt(inward * (depth + k)).forEach((value, c) => (ref[c] += value / 4));
  const values = [];
  for (let k = -reach - 4; k <= reach + 4; k++) values.push(colourAt(k));
  const first = -reach - 4; // values[i] is at offset first + i
  // Over 4 pixels: a soft edge (silver card on light plastic) still counts
  const strength = values.map((_, i) => (i < 2 || i >= values.length - 2 ? 0 : distance(values[i + 2], values[i - 2])));
  const max = Math.max(...strength);
  if (max < 40) return null; // no clear edge
  let best = null;
  for (let i = 3; i < values.length - 3; i++) {
    if (strength[i] < max * 0.5 || strength[i] < strength[i - 1] || strength[i] < strength[i + 1]) continue;
    // Card on the inner side, not on the outer one
    const inner = values[i + 3 * inward];
    const outer = values[i - 3 * inward];
    if (!(distance(inner, ref) < 45 && distance(inner, ref) < distance(outer, ref) * 0.6)) continue;
    const curve = strength[i - 1] - 2 * strength[i] + strength[i + 1];
    const offset = curve < 0 ? Math.max(-0.5, Math.min(0.5, (strength[i - 1] - strength[i + 1]) / (2 * curve))) : 0;
    const position = expected + first + i + offset;
    if (best == null || Math.abs(position - expected) < Math.abs(best - expected)) best = position;
  }
  return best;
}

const middleOf = (values) => {
  const sorted = [...values].sort((x, y) => x - y);
  return sorted[sorted.length >> 1];
};

// One edge's bow: { c, d } in position = a + b·t + c·t² + d·t⁴ (px, t from -1
// to 1 along the edge), or null when it's straight enough or the points don't
// follow a smooth curve. points[k]: position at ts[k] or null
function fitEdge(points, ts) {
  const n = points.length;
  // Left out: points far from the middle of their neighbours (text, a highlight)
  let use = [];
  points.forEach((value, k) => {
    if (value == null) return;
    const near = [];
    for (let j = Math.max(0, k - 3); j <= Math.min(n - 1, k + 3); j++) if (j !== k && points[j] != null) near.push(points[j]);
    if (near.length >= 2 && Math.abs(value - middleOf(near)) <= 2) use.push([ts[k], value]);
  });
  // A smooth curve through them (least squares), stray points left out:
  // a + b·t (where the edge is, a little tilt) + c·t² + d·t⁴ (the bow; the
  // t⁴ lets an edge stay flat in the middle and bend more towards the corners)
  const value = (f, t) => f[0] + f[1] * t + (f[2] || 0) * t * t + (f[3] || 0) * t ** 4;
  let fit = null;
  for (let round = 0; round < 3; round++) {
    if (use.length < n * 0.4) return null;
    fit = curveThrough(use, [(t) => 1, (t) => t, (t) => t * t, (t) => t ** 4]);
    if (!fit) return null;
    const spread = 1.4826 * middleOf(use.map(([t, v]) => Math.abs(v - value(fit, t))));
    const keep = use.filter(([t, v]) => Math.abs(v - value(fit, t)) <= Math.max(1, 3 * spread));
    if (keep.length === use.length) {
      if (spread > 1.5) return null; // the edge doesn't follow a smooth curve: can't be trusted
      break;
    }
    use = keep;
  }
  const scatter = (f) => 1.4826 * middleOf(use.map(([t, v]) => Math.abs(v - value(f, t))));
  const straight = curveThrough(use, [(t) => 1, (t) => t]);
  if (!straight) return null;
  return { fit, straight, use, curveScatter: scatter(fit), straightScatter: scatter([...straight, 0, 0]) };
}

// One edge's bow: { c, d } in position = a + b·t + c·t² + d·t⁴ (px, t from -1
// to 1 along the edge), or null when it's straight enough or the points don't
// follow a smooth curve
function edgeBow(edge) {
  if (!edge) return null;
  const { fit, use, curveScatter, straightScatter } = edge;
  // Only a real bow: the curve has to explain the points clearly better than
  // a straight line, and bend clearly more than they scatter (two features a
  // few pixels apart, the card's edge and the plastic's, aren't a bow)
  if (straightScatter - curveScatter < 0.5) return null;
  const bow = { c: fit[2], d: fit[3] };
  const span = Math.max(...use.map(([t]) => Math.abs(t)));
  if (Math.abs(bow.c * span ** 2 + bow.d * span ** 4) < Math.max(BOW_MIN, 3 * curveScatter)) return null;
  return bow;
}

// Where an edge runs near each end (just before the rounded corner)
// compared with its middle, in px: { l, r } (0 where it's in line), or null.
// Medians of several points, so glitter or text can't pull it; each end on
// its own, so a bend near one corner (slightly lifted, pressed by the
// top-loader) is followed too. points[k]: position at ts[k] or null
const END_ZONE = 0.58; // |t| from here: the end of an edge
const MIDDLE_ZONE = 0.4; // |t| up to here: its middle
function endBow(points, ts, limit) {
  const n = points.length;
  const clean = [];
  points.forEach((value, k) => {
    if (value == null) return;
    const near = [];
    for (let j = Math.max(0, k - 3); j <= Math.min(n - 1, k + 3); j++) if (j !== k && points[j] != null) near.push(points[j]);
    if (near.length >= 2 && Math.abs(value - middleOf(near)) <= 2) clean.push([ts[k], value]);
  });
  const middle = clean.filter(([t]) => Math.abs(t) <= MIDDLE_ZONE).map(([, v]) => v);
  if (middle.length < 5) return null;
  const level = middleOf(middle);
  // Scatter from point to point (a slow, real wave along the edge isn't noise)
  const steps = [];
  for (let i = 1; i < clean.length; i++) steps.push(Math.abs(clean[i][1] - clean[i - 1][1]));
  const noise = (1.4826 * middleOf(steps)) / Math.SQRT2;
  const end = (side) => {
    const values = clean.filter(([t]) => (side < 0 ? t <= -END_ZONE : t >= END_ZONE)).map(([, v]) => v);
    if (values.length < 2) return 0;
    // Two points that disagree aren't enough
    if (values.length === 2 && Math.abs(values[0] - values[1]) > 2) return 0;
    const d = values.length === 2 ? (values[0] + values[1]) / 2 - level : middleOf(values) - level;
    return Math.abs(d) >= Math.max(BOW_MIN, 2 * noise) && Math.abs(d) <= limit ? d : 0;
  };
  const bow = { l: end(-1), r: end(1) };
  return bow.l || bow.r ? bow : null;
}

// The edge as a straight line: position = offset + slope·t, through the
// edge's ends (at ±span: what the corners line up with), or null
function edgeLine(edge, span) {
  if (!edge) return null;
  const f = edge.curveScatter <= 1.5 ? edge.fit : [...edge.straight, 0, 0];
  const at = (t) => f[0] + f[1] * t + f[2] * t * t + f[3] * t ** 4;
  return { offset: (at(span) + at(-span)) / 2, slope: (at(span) - at(-span)) / (2 * span) };
}

// Least squares for the weights of the given functions through [[t, v], ...]
function curveThrough(points, functions) {
  const size = functions.length;
  const m = Array.from({ length: size }, () => new Array(size + 1).fill(0));
  points.forEach(([t, v]) => {
    const row = functions.map((f) => f(t));
    for (let i = 0; i < size; i++) {
      m[i][size] += row[i] * v;
      for (let j = 0; j < size; j++) m[i][j] += row[i] * row[j];
    }
  });
  // Gaussian elimination
  for (let col = 0; col < size; col++) {
    let pivot = col;
    for (let row = col + 1; row < size; row++) if (Math.abs(m[row][col]) > Math.abs(m[pivot][col])) pivot = row;
    if (Math.abs(m[pivot][col]) < 1e-9) return null;
    [m[col], m[pivot]] = [m[pivot], m[col]];
    for (let row = 0; row < size; row++) {
      if (row === col) continue;
      const factor = m[row][col] / m[col][col];
      for (let k = col; k <= size; k++) m[row][k] -= factor * m[col][k];
    }
  }
  return m.map((row, i) => row[size] / row[i]);
}

function measureBows(image, card) {
  const { data, width } = image;
  const cardW = card.right - card.left;
  const cardH = card.bottom - card.top;
  const reach = Math.round(cardH * 0.012);
  const span = BOW_SPAN;
  // How far in the border's own colour is sampled (inside the border, past any bow)
  const depth = Math.round(cardH * 0.018);
  const sideEdge = (vertical, position, from, to, inward) => {
    const points = [];
    const ts = [];
    for (let k = 0; k < BOW_SAMPLES; k++) {
      const t = -span + (2 * span * k) / (BOW_SAMPLES - 1);
      ts.push(t);
      points.push(edgeNear(data, width, Math.round((from + to) / 2 + (t * (to - from)) / 2), position, reach, vertical, inward, depth));
    }
    return { fit: fitEdge(points, ts), ends: endBow(points, ts, cardH * 0.015) };
  };
  const edges = {
    top: sideEdge(false, card.top, card.left, card.right, 1),
    bottom: sideEdge(false, card.bottom, card.left, card.right, -1),
    left: sideEdge(true, card.left, card.top, card.bottom, 1),
    right: sideEdge(true, card.right, card.top, card.bottom, -1),
  };
  const bows = {};
  const lines = {};
  Object.entries(edges).forEach(([name, edge]) => {
    bows[name] = edge.ends;
    lines[name] = edgeLine(edge.fit, span);
  });
  return { bows: Object.values(bows).some(Boolean) ? bows : null, lines };
}

// Where the card's corners really are in the straightened picture, from its
// 4 edges as straight lines (missing ones: where they were expected). Corners
// TL, TR, BR, BL; null when an edge is off by more than a sensible amount
function cornersFromEdges(lines, card) {
  const cardW = card.right - card.left;
  const cardH = card.bottom - card.top;
  const cx = (card.left + card.right) / 2;
  const cy = (card.top + card.bottom) / 2;
  // y of a top / bottom edge at x, x of a left / right edge at y
  const rowAt = (line, fallback, x) => (line ? line.offset + line.slope * ((x - cx) / (cardW / 2)) : fallback);
  const columnAt = (line, fallback, y) => (line ? line.offset + line.slope * ((y - cy) / (cardH / 2)) : fallback);
  const meet = (horizontal, fallbackY, vertical, fallbackX) => {
    let x = fallbackX;
    let y = fallbackY;
    for (let i = 0; i < 4; i++) {
      y = rowAt(horizontal, fallbackY, x);
      x = columnAt(vertical, fallbackX, y);
    }
    return [x, y];
  };
  const corners = [
    meet(lines.top, card.top, lines.left, card.left),
    meet(lines.top, card.top, lines.right, card.right),
    meet(lines.bottom, card.bottom, lines.right, card.right),
    meet(lines.bottom, card.bottom, lines.left, card.left),
  ];
  const expected = [[card.left, card.top], [card.right, card.top], [card.right, card.bottom], [card.left, card.bottom]];
  const moves = corners.map(([x, y], i) => Math.hypot(x - expected[i][0], y - expected[i][1]));
  if (Math.max(...moves) > cardH * 0.03) return null; // too far: something else was found
  return { corners, move: Math.max(...moves) };
}

// ---------- Pictures ----------

const SCAN_MAX_SIZE = 1600; // px, long side of the stored picture
const SCAN_WORK_SIZE = 2400; // px, long side the photo is straightened at
const SCAN_ORIGINAL_SIZE = 2000; // px, long side of the kept original photo
const SCAN_THUMB_HEIGHT = 320;

async function blobToImage(blob) {
  const url = URL.createObjectURL(blob);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    return image;
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

const canvasToBlob = (canvas, quality) =>
  new Promise((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("Could not save the picture"))), "image/jpeg", quality),
  );

function drawScaled(source, width, height) {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  canvas.getContext("2d").drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas;
}

// A photo -> one side of a report: stored picture, small preview, centering
// fromCamera: taken with the outline (the card was lined up with it)
// corners: set by hand (Adjust corners), as shares of the photo's width and
// height: the card is straightened from them as they are
// aim: where the card was in a camera picture (cameraAim, app.js)
async function buildSide(blob, fromCamera = false, { corners: chosen = null, aim = null } = {}) {
  const image = await blobToImage(blob);
  await openCvReady(); // finds the card better; without it, the line search
  const workScale = Math.min(1, SCAN_WORK_SIZE / Math.max(image.naturalWidth, image.naturalHeight));
  const photo = drawScaled(image, image.naturalWidth * workScale, image.naturalHeight * workScale);

  // Straighten the card when there's background around it to find it by
  const aimed = fromCamera ? outlinePrior(aim) : null;
  const straight = chosen
    ? straightenCard(photo, { corners: chosen.map(([x, y]) => [x * photo.width, y * photo.height]) })
    : !aimed && looksCutAtCardEdge(photo)
      ? null
      : straightenCard(photo);
  const picture = straight ? straight.canvas : photo;
  const scale = Math.min(1, SCAN_MAX_SIZE / Math.max(picture.width, picture.height));
  const canvas = scale < 1 ? drawScaled(picture, picture.width * scale, picture.height * scale) : picture;

  const thumbCanvas = drawScaled(canvas, (canvas.width * SCAN_THUMB_HEIGHT) / canvas.height, SCAN_THUMB_HEIGHT);
  // Where the card's edges are expected: known after straightening, else the outline
  const prior = straight ? straight.known : aimed;
  const { lines, stats, cropped } = measureCentering(canvas, prior);
  if (straight) stats.turned = straight.angle;

  // The photo as taken (smaller), to measure again later or to send. A photo
  // that's small enough already (Measure again starts from the kept one) is
  // kept as it is: saving it again each time made it a little worse each time
  const originalScale = Math.min(1, SCAN_ORIGINAL_SIZE / Math.max(photo.width, photo.height));
  const keepAsIs = workScale === 1 && originalScale === 1 && blob.type === "image/jpeg";
  const original = keepAsIs
    ? blob
    : await canvasToBlob(originalScale < 1 ? drawScaled(photo, photo.width * originalScale, photo.height * originalScale) : photo, 0.88);
  return {
    original,
    fromCamera,
    image: await canvasToBlob(canvas, 0.88),
    thumb: await canvasToBlob(thumbCanvas, 0.8),
    w: canvas.width,
    h: canvas.height,
    lines,
    auto: { ...lines }, // what traq measured (to go back to after dragging)
    stats,
    cropped, // read as cut at the card's edge (no background around it)
    prior, // where the card's edges were expected (for measuring again)
    bends: straight?.bends ?? null, // how the card's edges bow (the lines follow it)
    // The card's corners in the photo as taken (shares of its width / height),
    // and whether they were set by hand
    corners: straight ? straight.corners.map(([x, y]) => [x / photo.width, y / photo.height]) : null,
    cornersByHand: Boolean(chosen),
    aim, // where the card was in a camera picture (for measuring again)
    adjusted: false,
  };
}

// From the Scan page (app.js): a new report, or a new picture for one
// The photo just taken with the camera: its report shows "Retake" on it
// until you leave the report ({ reportId, side })
let freshPhoto = null;

async function handleScanImage(blob, target, fromCamera = false) {
  await ensureScans();
  const side = await buildSide(blob, fromCamera, { aim: fromCamera ? cameraAim : null });
  let report = target && scans.find((item) => item.id === target.reportId);
  if (report) {
    report.sides[target.side] = side;
    // A new photo while editing: saved together with the other changes
    if (editingReport(report)) reportEdit = null;
  } else {
    report = { id: uuid(), createdAt: new Date().toISOString(), card: null, sides: { front: side, back: null } };
  }
  await saveScanReport(report);
  freshPhoto = fromCamera ? { reportId: report.id, side: target?.side || "front" } : null;
  openScanReport(report);
  if (!target) showToast("Saved in Scans.");
}

// Retake: straight back to the camera; the new photo replaces this one
function retakePhoto(report, sideName) {
  scan.target = { reportId: report.id, side: sideName };
  scan.identify = false;
  showView("scan");
}

// ---------- Scans page: all reports, searchable ----------

const scanSearch = $("scanSearch");

function scanName(report) {
  return report.card?.name || "Not linked to a card";
}

// "Pikachu" finds every Pikachu card (Pikachu ex, Pikachu V...), also by its English name
function scanMatches(report, query) {
  if (!query) return true;
  const card = report.card;
  if (!card) return false;
  return [card.name, card.nameEn].some((name) => name && namesMatch(name, query));
}

const formatShare = (value) => value.toFixed(2);

// ---------- Centering colours ----------
// By the bigger side of a split (52.3 / 47.7 counts as 52.3), rounded:
// up to 51 gold (glowing, with a sparkle), 52-53 glowing purple, 54-55 blue,
// worse than 55 / 45 grey
function centeringGrade(share) {
  const bigger = Math.max(share, 100 - share);
  if (bigger < 51.5) return "gold";
  if (bigger < 53.5) return "purple";
  if (bigger < 55.5) return "blue";
  return "grey";
}
const GRADE_ORDER = ["gold", "purple", "blue", "grey"];
// The same colours as in style.css (.grade-*), for pictures drawn on a canvas
const GRADE_COLOURS = { gold: "#f5c542", purple: "#c084fc", blue: "#60a5fa", grey: "#9ca3af" };
const worseGrade = (...grades) => grades.reduce((worst, grade) => (GRADE_ORDER.indexOf(grade) > GRADE_ORDER.indexOf(worst) ? grade : worst));
// One side's colour (outlines): its left / right centering, the main
// measure. Top / bottom only colour their own numbers.
function sideGrade(side) {
  if (!side) return null;
  return centeringGrade(centeringOf(side.lines).left);
}
const setGrade = (element, grade) => {
  GRADE_ORDER.forEach((name) => element.classList.remove(`grade-${name}`));
  if (grade) element.classList.add(`grade-${grade}`);
};

// How the scans are sorted (kept on this device). Centering: by the front's
// worse direction (the bigger side of its worse split), best = closest to 50/50.
const SCAN_SORT_KEY = "scanSortV1";
const frontOffCentre = (report) => {
  const c = centeringOf(report.sides.front.lines);
  return Math.max(Math.abs(c.left - 50), Math.abs(c.top - 50));
};
const SCAN_SORTS = {
  newest: { label: "Newest first", compare: (a, b) => (b.createdAt || "").localeCompare(a.createdAt || "") },
  oldest: { label: "Oldest first", compare: (a, b) => (a.createdAt || "").localeCompare(b.createdAt || "") },
  name: {
    label: "Pokémon A → Z",
    // Not linked to a card: last
    compare: (a, b) => !a.card - !b.card || collator.compare(a.card?.name || "", b.card?.name || ""),
  },
  best: { label: "Best centering", compare: (a, b) => frontOffCentre(a) - frontOffCentre(b) },
  worst: { label: "Worst centering", compare: (a, b) => frontOffCentre(b) - frontOffCentre(a) },
};
let scanSort = SCAN_SORTS[storageGet(SCAN_SORT_KEY)] ? storageGet(SCAN_SORT_KEY) : "newest";

$("scanSort").addEventListener("click", () => {
  openCardMenu($("scanSort"), [
    { heading: "Sort scans by" },
    ...Object.entries(SCAN_SORTS).map(([value, sort]) => ({
      label: `${sort.label}${value === scanSort ? " ✓" : ""}`,
      action: () => {
        scanSort = value;
        storageSet(SCAN_SORT_KEY, value);
        renderScans();
      },
    })),
  ]);
});

// ---------- Export: all scans as one .zip ----------
// photos/<scan>-<side>-original.jpg  the photo as taken (smaller)
// photos/<scan>-<side>-card.jpg      the straightened card the lines belong to
// scans.json                         per side: lines (now, maybe dragged by
//   hand), auto (what traq measured), adjusted, the centering of both, stats
//   (e.g. the angle the card was turned by), prior, cropped, fromCamera.
// Lines are shares of the card picture: 0 = left / top edge, 1 = right / bottom.

// CRC-32, needed by the .zip format
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes) {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

// A .zip without compression (photos are compressed already): [{ name, data: Uint8Array }]
function zipFiles(files) {
  const now = new Date();
  const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  const date = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  const encoder = new TextEncoder();
  const parts = [];
  const central = [];
  let offset = 0;
  files.forEach(({ name, data }) => {
    const nameBytes = encoder.encode(name);
    const crc = crc32(data);
    const local = new DataView(new ArrayBuffer(30));
    [
      [0, 0x04034b50, 4], [4, 20, 2], [6, 0x0800, 2], [8, 0, 2], [10, time, 2], [12, date, 2],
      [14, crc, 4], [18, data.length, 4], [22, data.length, 4], [26, nameBytes.length, 2], [28, 0, 2],
    ].forEach(([at, value, size]) => (size === 4 ? local.setUint32(at, value, true) : local.setUint16(at, value, true)));
    const entry = new DataView(new ArrayBuffer(46));
    [
      [0, 0x02014b50, 4], [4, 20, 2], [6, 20, 2], [8, 0x0800, 2], [10, 0, 2], [12, time, 2], [14, date, 2],
      [16, crc, 4], [20, data.length, 4], [24, data.length, 4], [28, nameBytes.length, 2], [30, 0, 2],
      [32, 0, 2], [34, 0, 2], [36, 0, 2], [38, 0, 4], [42, offset, 4],
    ].forEach(([at, value, size]) => (size === 4 ? entry.setUint32(at, value, true) : entry.setUint16(at, value, true)));
    parts.push(local, nameBytes, data);
    central.push(entry, nameBytes);
    offset += 30 + nameBytes.length + data.length;
  });
  const centralSize = central.reduce((sum, part) => sum + part.byteLength, 0);
  const end = new DataView(new ArrayBuffer(22));
  [[0, 0x06054b50, 4], [8, files.length, 2], [10, files.length, 2], [12, centralSize, 4], [16, offset, 4]].forEach(([at, value, size]) =>
    size === 4 ? end.setUint32(at, value, true) : end.setUint16(at, value, true),
  );
  return new Blob([...parts, ...central, end], { type: "application/zip" });
}

let scanExportFile = null;

async function exportScans() {
  await ensureScans();
  const chosen = shownScans();
  if (!chosen.length) return;
  scanExportFile = null;
  $("scanExportShare").disabled = true;
  $("scanExportInfo").textContent = `Packing ${chosen.length} ${chosen.length === 1 ? "scan" : "scans"}…`;
  $("scanExportDialog").showModal();
  try {
    const files = [];
    const reports = [];
    for (const report of chosen) {
      const sides = {};
      for (const [sideName, side] of Object.entries(report.sides || {})) {
        if (!side) continue;
        const names = {};
        for (const [field, label] of [["original", "original"], ["image", "card"], ["thumb", "thumb"]]) {
          if (!(side[field] instanceof Blob)) continue;
          names[field] = `photos/${report.id}-${sideName}-${label}.${extensionOf(side[field])}`;
          files.push({ name: names[field], data: new Uint8Array(await side[field].arrayBuffer()) });
        }
        // Everything else about the side, exactly as saved (Import rebuilds it from this)
        const restore = { ...side };
        PICTURE_FIELDS.forEach((field) => delete restore[field]);
        sides[sideName] = {
          files: names,
          restore,
          w: side.w,
          h: side.h,
          lines: side.lines,
          auto: side.auto,
          adjusted: Boolean(side.adjusted),
          centering: side.lines ? centeringOf(side.lines) : null,
          autoCentering: side.auto ? centeringOf(side.auto) : null,
          stats: side.stats ?? null,
          prior: side.prior ?? null,
          cropped: side.cropped ?? null,
          fromCamera: Boolean(side.fromCamera),
        };
      }
      const card = report.card;
      reports.push({
        id: report.id,
        createdAt: report.createdAt,
        updatedAt: report.updatedAt ?? null,
        card: card ? { name: card.name, set: card.setName ?? card.set?.name ?? null, number: card.localId ?? card.number ?? null, lang: card.lang ?? null, id: card.id ?? null } : null,
        sides,
        // The report exactly as saved, without its sides (Import rebuilds it from this)
        restore: Object.fromEntries(Object.entries(report).filter(([key]) => key !== "sides")),
      });
    }
    const about = {
      app: "traq",
      format: 2, // 2: with "restore" and the thumbnails, so Scans → Import can bring everything back
      version: document.querySelector('script[src*="scans.js"]')?.src.match(/v=([^&]+)/)?.[1] ?? null,
      exportedAt: new Date().toISOString(),
      userAgent: navigator.userAgent,
      lines: "Shares of the card picture (photos/*-card.jpg): oL/iL = outer/inner left edge, oR/iR right, oT/iT top, oB/iB bottom",
      reports,
    };
    files.unshift({ name: "scans.json", data: new TextEncoder().encode(JSON.stringify(about, null, 2)) });
    const zip = zipFiles(files);
    const day = new Date().toISOString().slice(0, 10);
    scanExportFile = new File([zip], `traq-scans-${day}.zip`, { type: "application/zip" });
    const mb = (zip.size / 1024 / 1024).toLocaleString(undefined, { maximumFractionDigits: 1 });
    $("scanExportInfo").textContent = `${chosen.length} ${chosen.length === 1 ? "scan" : "scans"}, ${mb} MB, photos included. Tap Share, then e.g. Save to Files (iCloud Drive). Scans → Import brings them back from this file, also on another device.`;
    $("scanExportShare").disabled = false;
  } catch (error) {
    console.error(error);
    $("scanExportInfo").textContent = withReason("Couldn't pack the scans.", error);
  }
}

async function shareScanExport() {
  const file = scanExportFile;
  if (!file) return;
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: file.name });
      $("scanExportDialog").close();
      return;
    } catch (error) {
      if (error?.name === "AbortError") return;
      console.error(error); // fall back to a download
    }
  }
  const link = document.createElement("a");
  link.href = URL.createObjectURL(file);
  link.download = file.name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60000);
  $("scanExportDialog").close();
}

// "jpg" for a JPEG photo, and so on (the photos keep their own format)
function extensionOf(blob) {
  const type = (blob.type || "").toLowerCase();
  return { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/heic": "heic" }[type] || "jpg";
}

// ---------- Import: scans from an export back in ----------
// Reads the .zip from Export (also one unpacked and packed again on a
// computer: compressed, or inside a folder). Scans already here (same id) are
// left as they are; photos come back exactly as they were exported.

const IMAGE_TYPES = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", heic: "image/heic" };

// name -> bytes of every file in a .zip
async function readZip(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const view = new DataView(bytes.buffer);
  let end = -1;
  for (let at = bytes.length - 22; at >= Math.max(0, bytes.length - 65557); at -= 1) {
    if (view.getUint32(at, true) === 0x06054b50) {
      end = at;
      break;
    }
  }
  if (end < 0) throw new Error("This file isn't a .zip.");
  const count = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  const decoder = new TextDecoder();
  const files = new Map();
  for (let index = 0; index < count; index += 1) {
    if (view.getUint32(at, true) !== 0x02014b50) throw new Error("The .zip is damaged.");
    const method = view.getUint16(at + 10, true);
    const size = view.getUint32(at + 20, true);
    const nameLength = view.getUint16(at + 28, true);
    const extraLength = view.getUint16(at + 30, true);
    const commentLength = view.getUint16(at + 32, true);
    const local = view.getUint32(at + 42, true);
    const name = decoder.decode(bytes.subarray(at + 46, at + 46 + nameLength));
    at += 46 + nameLength + extraLength + commentLength;
    if (name.endsWith("/") || name.startsWith("__MACOSX/")) continue;
    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    const data = bytes.subarray(start, start + size);
    if (method === 0) {
      files.set(name, data);
    } else if (method === 8) {
      const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
      files.set(name, new Uint8Array(await new Response(stream).arrayBuffer()));
    } else {
      throw new Error("The .zip is packed in a way traq can't read.");
    }
  }
  return files;
}

async function makeThumb(image) {
  const picture = await blobToImage(image);
  const canvas = drawScaled(picture, (picture.naturalWidth * SCAN_THUMB_HEIGHT) / picture.naturalHeight, SCAN_THUMB_HEIGHT);
  return canvasToBlob(canvas, 0.8);
}

// One report from the export. fileAt(path) -> bytes. Exports from before
// Import (no "restore") come back with what they have.
async function reportFromExport(entry, fileAt) {
  const card = entry.card;
  const report = entry.restore
    ? { ...entry.restore }
    : {
        id: entry.id,
        createdAt: entry.createdAt,
        updatedAt: entry.updatedAt ?? undefined,
        card: card ? { id: card.id, name: card.name, setName: card.set, localId: card.number, lang: card.lang } : null,
      };
  report.id ||= entry.id || uuid();
  report.createdAt ||= new Date().toISOString();
  report.sides = { front: null, back: null };

  for (const [name, side] of Object.entries(entry.sides || {})) {
    if (!side) continue;
    const restored = side.restore
      ? { ...side.restore }
      : {
          w: side.w, h: side.h, lines: side.lines, auto: side.auto, adjusted: side.adjusted,
          stats: side.stats, prior: side.prior, cropped: side.cropped, fromCamera: side.fromCamera,
        };
    for (const [field, path] of Object.entries(side.files || {})) {
      const data = fileAt(path);
      if (!data || !PICTURE_FIELDS.includes(field)) continue;
      restored[field] = new Blob([data], { type: IMAGE_TYPES[path.split(".").pop().toLowerCase()] || "image/jpeg" });
    }
    if (!restored.image) throw new Error(`The ${name} photo of a scan is missing in the file.`);
    restored.thumb ||= await makeThumb(restored.image);
    report.sides[name] = restored;
  }
  if (!report.sides.front) throw new Error("A scan without a front photo.");
  return report;
}

async function importScans(file) {
  await ensureScans();
  showToast("Importing scans…");
  const files = await readZip(file);
  const jsonName = [...files.keys()].find((name) => /(^|\/)scans\.json$/.test(name));
  if (!jsonName) throw new Error("This isn't a traq scans export (there's no scans.json in it).");
  const folder = jsonName.slice(0, -"scans.json".length); // packed again inside a folder
  const about = JSON.parse(new TextDecoder().decode(files.get(jsonName)));
  if (about?.app !== "traq" || !Array.isArray(about.reports)) throw new Error("This isn't a traq scans export.");

  const here = new Set(scans.map((report) => report.id));
  let added = 0;
  let already = 0;
  let failed = 0;
  for (const entry of about.reports) {
    if (here.has(entry.id)) {
      already += 1;
      continue;
    }
    try {
      const report = await reportFromExport(entry, (path) => files.get(folder + path));
      await saveScanReport(report, { keepDate: true });
      here.add(report.id);
      added += 1;
    } catch (error) {
      console.error("Could not import a scan:", error);
      failed += 1;
    }
  }

  if (currentView === "grades") renderScans();
  const plural = (count) => `${count} ${count === 1 ? "scan" : "scans"}`;
  showToast(
    [
      added ? `Imported ${plural(added)}.` : "No new scans.",
      already ? `${plural(already)} already here.` : "",
      failed ? `${plural(failed)} couldn't be read.` : "",
    ]
      .filter(Boolean)
      .join(" "),
  );
}

$("scanImport").addEventListener("click", () => $("scanImportInput").click());
$("scanImportInput").addEventListener("change", async (event) => {
  const file = event.target.files?.[0];
  event.target.value = ""; // the same file can be chosen again
  if (!file) return;
  try {
    await importScans(file);
  } catch (error) {
    console.error(error);
    showToast(withReason("Couldn't import the scans.", error));
  }
});

$("scanExport").addEventListener("click", exportScans);
$("scanExportShare").addEventListener("click", shareScanExport);
$("scanExportCancel").addEventListener("click", () => $("scanExportDialog").close());
$("scanExportDialog").addEventListener("close", () => (scanExportFile = null));

// Selecting scans (to delete several at once): null when not selecting
let scanSelection = null; // Set of report ids

function setScanSelecting(on) {
  scanSelection = on ? new Set() : null;
  renderScans();
}

$("scanSelect").addEventListener("click", () => setScanSelecting(!scanSelection));
$("scanSelectDone").addEventListener("click", () => setScanSelecting(false));
$("scanSelectAll").addEventListener("click", () => {
  if (!scanSelection) return;
  const shown = shownScans();
  const all = shown.every((report) => scanSelection.has(report.id));
  shown.forEach((report) => (all ? scanSelection.delete(report.id) : scanSelection.add(report.id)));
  renderScans();
});
$("scanDeleteSelected").addEventListener("click", async () => {
  if (!scanSelection?.size) return;
  const chosen = scans.filter((report) => scanSelection.has(report.id));
  const count = chosen.length;
  if (!confirm(`Delete ${count === 1 ? "this scan" : `these ${count} scans`} and ${count === 1 ? "its" : "their"} photos?`)) return;
  const ok = await attempt(() => deleteScanReports(chosen), "Could not delete the scans.");
  if (!ok) return;
  showToast(`${count} ${count === 1 ? "scan" : "scans"} deleted.`);
  setScanSelecting(false);
});

// The scans matching the search, sorted
function shownScans() {
  const query = scanSearch.value.trim();
  return scans
    .filter((report) => scanMatches(report, query))
    .sort((a, b) => SCAN_SORTS[scanSort].compare(a, b) || (b.createdAt || "").localeCompare(a.createdAt || ""));
}

async function renderScans() {
  await ensureScans();
  if (currentView !== "grades") return;
  freshPhoto = null; // back on the list: no more "Retake" on the last photo

  const query = scanSearch.value.trim();
  const shown = shownScans();
  if (scanSelection) {
    // Only what still exists
    [...scanSelection].forEach((id) => scans.some((report) => report.id === id) || scanSelection.delete(id));
    if (!scans.length) scanSelection = null;
  }

  $("scansEmpty").hidden = scans.length > 0;
  $("scanTools").hidden = scans.length === 0;
  $("scanSort").classList.toggle("active", scanSort !== "newest");

  // "5 scans · 3 different cards"
  const cards = new Set(shown.filter((report) => report.card).map((report) => cardKey(report.card)));
  const parts = [`${shown.length.toLocaleString()} ${shown.length === 1 ? "scan" : "scans"}`];
  if (cards.size > 1) parts.push(`${cards.size} different cards`);
  $("scanSummary").textContent = scans.length ? parts.join(" · ") : "";

  // Selecting: the bar with Select all / Delete (n) / Cancel
  const selecting = Boolean(scanSelection);
  $("scanSelect").hidden = selecting;
  $("scanSelectBar").hidden = !selecting;
  $("openScan").hidden = selecting;
  if (selecting) {
    const count = scanSelection.size;
    $("scanDeleteSelected").disabled = count === 0;
    $("scanDeleteSelected").textContent = count ? `Delete (${count})` : "Delete";
    $("scanSelectAll").textContent = shown.length && shown.every((report) => scanSelection.has(report.id)) ? "Select none" : "Select all";
  }

  const list = $("scanList");
  list.classList.toggle("selecting", selecting);
  list.replaceChildren(...shown.map(createScanTile));
  $("scanNoMatch").hidden = !(scans.length && query && !shown.length);
}

// One scan: big picture with its outline in the centering colour, the
// numbers underneath, then the card's name and details
function createScanTile(report) {
  const front = report.sides.front;
  const tile = document.createElement("button");
  tile.type = "button";
  tile.className = "scan-tile";
  const selected = Boolean(scanSelection?.has(report.id));
  tile.classList.toggle("selected", selected);
  if (scanSelection) tile.setAttribute("aria-pressed", String(selected));

  const frame = document.createElement("span");
  frame.className = "scan-tile-picture";
  const picture = Object.assign(document.createElement("img"), { className: "scan-row-thumb", alt: "", src: urlFor(front.thumb) });
  setGrade(picture, sideGrade(front));
  frame.classList.toggle("gold", sideGrade(front) === "gold"); // a sparkle at the outline's corner
  frame.appendChild(picture);
  if (scanSelection) {
    frame.appendChild(Object.assign(document.createElement("span"), { className: "scan-tile-check", ariaHidden: "true" }));
  }

  // Left / right and top / bottom, each in its colour
  const c = centeringOf(front.lines);
  const values = document.createElement("span");
  values.className = "scan-row-values scan-tile-values";
  const pair = (label, a, b) => {
    const line = document.createElement("span");
    line.className = "scan-tile-pair";
    const name = Object.assign(document.createElement("span"), { className: "scan-tile-label", textContent: label });
    const numbers = Object.assign(document.createElement("span"), { textContent: `${formatShare(a)}/${formatShare(b)}` });
    setGrade(numbers, centeringGrade(a));
    line.append(name, numbers);
    return line;
  };
  values.append(pair("L/R", c.left, c.right), pair("T/B", c.top, c.bottom));

  const name = Object.assign(document.createElement("span"), { className: "scan-row-name", textContent: scanName(report) });
  name.classList.toggle("muted", !report.card);

  const meta = document.createElement("span");
  meta.className = "scan-row-meta muted";
  const date = new Date(report.createdAt).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
  meta.textContent = [
    report.card ? [setLabelOf(report.card), numberLabel(report.card)].filter(Boolean).join(" · ") : "",
    report.sides.back ? "Front & back" : "Front",
    date,
  ]
    .filter(Boolean)
    .join(" · ");

  tile.append(frame, values, name, meta);
  tile.addEventListener("click", () => {
    if (!scanSelection) {
      openScanReport(report);
      return;
    }
    if (scanSelection.has(report.id)) scanSelection.delete(report.id);
    else scanSelection.add(report.id);
    renderScans();
  });
  return tile;
}

let scanSearchTimer = null;
scanSearch.addEventListener("input", () => {
  clearTimeout(scanSearchTimer);
  scanSearchTimer = setTimeout(renderScans, 150);
});

// ---------- One report ----------
// A report is fixed once made: it's shown as measured, with nothing to tap by
// mistake. Edit (top right) unlocks it: move the lines, measure again, new
// photos, change or remove the linked card... Nothing is saved until Done;
// Cancel puts everything back as it was. Adding a missing back photo works
// without Edit.

let openScanId = null;
let reportEdit = null; // { reportId, before } while a report is being edited

function openScanReport(report) {
  if (reportEdit && reportEdit.reportId !== report.id) cancelReportEdit();
  if (freshPhoto?.reportId !== report.id) freshPhoto = null;
  openScanId = report.id;
  cornerEdit = null;
  scrollPositions.scanReport = 0;
  if (currentView === "scanReport") renderScanReport();
  else showView("scanReport");
}

const currentScanReport = () => scans?.find((report) => report.id === openScanId);
const editingReport = (report) => Boolean(report && reportEdit?.reportId === report.id);

// A copy to go back to: the sides' settings (photos themselves never change,
// they're only replaced) and the linked card
const copySide = (side) =>
  side && { ...side, lines: { ...side.lines }, auto: { ...side.auto }, stats: { ...side.stats }, tilts: side.tilts ? { ...side.tilts } : null };

function startReportEdit(report) {
  reportEdit = {
    reportId: report.id,
    before: { card: report.card, sides: { front: copySide(report.sides.front), back: copySide(report.sides.back) } },
  };
  renderScanReport();
}

function cancelReportEdit() {
  if (!reportEdit) return;
  const report = scans?.find((item) => item.id === reportEdit.reportId);
  if (report) {
    report.card = reportEdit.before.card;
    report.sides = reportEdit.before.sides;
  }
  reportEdit = null;
  cornerEdit = null;
}

async function finishReportEdit(report) {
  const ok = await attempt(() => saveScanReport(report), "Could not save the scan.");
  if (!ok) return;
  reportEdit = null;
  cornerEdit = null;
  renderScanReport();
}

async function renderScanReport() {
  await ensureScans();
  if (currentView !== "scanReport") return;
  const report = currentScanReport();
  if (!report) {
    showView("grades");
    return;
  }
  const editing = editingReport(report);
  $("reportTitle").textContent = report.card?.name || "Scan report";
  $("reportEdit").textContent = editing ? "Done" : "Edit";
  $("reportEdit").classList.toggle("primary-pill", editing);
  $("reportCancel").hidden = !editing;
  $("reportDelete").hidden = !editing;
  $("scanReportView").classList.toggle("editing", editing);
  renderReportCard(report);
  renderCenteringSummary(report);
  $("reportFront").replaceChildren(createReportSide(report, "front"));
  $("reportBackSide").replaceChildren(createReportSide(report, "back"));
}

// The card this scan is of (or a button to pick it)
function renderReportCard(report) {
  const box = $("reportCard");
  box.replaceChildren();
  const card = report.card;
  const editing = editingReport(report);

  if (!card) {
    const text = document.createElement("p");
    text.className = "muted report-card-note";
    text.textContent = "Which card is this? Link it to find it again by its Pokémon.";
    const link = Object.assign(document.createElement("button"), {
      type: "button",
      className: "primary-button",
      textContent: "Link to a card",
    });
    link.addEventListener("click", () => linkScanToCard(report));
    box.append(text, link);
    return;
  }

  const picture = document.createElement("button");
  picture.type = "button";
  picture.className = "report-card-picture";
  picture.setAttribute("aria-label", `Details of ${card.name}`);
  const source = imageUrl(card, "low");
  if (/^https?:\/\//i.test(source)) {
    picture.appendChild(Object.assign(document.createElement("img"), { src: source, alt: "" }));
  } else {
    // Japanese and some English cards: their picture comes from a list that
    // may not be loaded yet. Load it, then show the card again.
    picture.appendChild(Object.assign(document.createElement("span"), { className: "report-card-placeholder", textContent: card.name }));
    if (!jaImages || !enImages) {
      Promise.all([loadJaImages(), loadEnImages()]).then(() => {
        if (currentView === "scanReport" && currentScanReport() === report && /^https?:\/\//i.test(imageUrl(card, "low"))) {
          renderReportCard(report);
        }
      });
    }
  }
  picture.addEventListener("click", () => openCardDetails(card));
  // Its outline in the front's centering colour
  setGrade(picture, sideGrade(report.sides.front));

  const text = document.createElement("div");
  text.className = "report-card-text";
  const name = Object.assign(document.createElement("div"), { className: "report-card-name", textContent: card.name });
  const english = card.nameEn && card.nameEn !== card.name
    ? Object.assign(document.createElement("div"), { className: "muted report-card-en", textContent: card.nameEn })
    : null;
  const meta = Object.assign(document.createElement("div"), {
    className: "muted report-card-meta",
    textContent: [setLabelOf(card), numberLabel(card), LANGUAGE_NAMES[card.lang]].filter(Boolean).join(" · "),
  });
  text.append(...[name, english, meta].filter(Boolean));
  box.append(picture, text);

  // Changing or removing the card: the ⋯ menu on it (saved right away; in
  // Edit with the other changes)
  const more = document.createElement("button");
  more.type = "button";
  more.className = "tool-button report-card-more";
  more.setAttribute("aria-label", "Change or remove the card");
  more.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="1.6" /><circle cx="12" cy="12" r="1.6" /><circle cx="19" cy="12" r="1.6" /></svg>';
  more.addEventListener("click", () =>
    openCardMenu(more, [
      { label: "Change card", action: () => linkScanToCard(report) },
      {
        label: "Remove card",
        danger: true,
        action: async () => {
          report.card = null;
          if (!editing) {
            const ok = await attempt(() => saveScanReport(report), "Could not save the scan.");
            if (!ok) report.card = card;
          }
          renderScanReport();
        },
      },
    ]),
  );
  box.appendChild(more);
}

// ---------- Centering at a glance: front and back as small cards ----------
// Each is a mini picture of the card itself (cut at its outer edges), with its
// 4 numbers on it where they belong (top, left, right, bottom), in the colour
// of their direction; the outline has the side's colour. Made to be
// recognisable on a screenshot. A missing back: tap it to take its photo.
function renderCenteringSummary(report) {
  const box = $("reportCentering");
  box.replaceChildren(centeringCard(report, "front", "Front"), centeringCard(report, "back", "Back"));
}

function centeringCard(report, sideName, title) {
  const side = report.sides[sideName];
  const slot = document.createElement("figure");
  slot.className = "centering-slot";
  const card = document.createElement(side ? "div" : "button");
  card.className = "centering-card";
  card.dataset.side = sideName;
  const name = Object.assign(document.createElement("figcaption"), { className: "centering-card-name", textContent: title });
  if (!side) {
    card.type = "button";
    card.classList.add("empty");
    card.setAttribute("aria-label", `Add a photo of the ${sideName}`);
    card.innerHTML =
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2M12 9v6M9 12h6" /></svg>';
    card.append(Object.assign(document.createElement("span"), { className: "centering-card-empty", textContent: `Add ${sideName} photo` }));
    card.addEventListener("click", () => pickSidePhoto(card, report, sideName));
  } else {
    fillCenteringCard(card, side);
  }
  slot.append(card, name);
  return slot;
}

function fillCenteringCard(card, side) {
  const { lines } = side;
  const c = centeringOf(lines);
  const lr = centeringGrade(c.left);
  const tb = centeringGrade(c.top);
  setGrade(card, lr); // the outline: left / right

  // The photo, showing only the card (between the outer lines)
  const photo = document.createElement("div");
  photo.className = "centering-photo";
  const spanX = Math.max(0.01, lines.oR - lines.oL);
  const spanY = Math.max(0.01, lines.oB - lines.oT);
  const place = (start, span) => (span >= 0.999 ? 0 : (start / (1 - span)) * 100);
  Object.assign(photo.style, {
    backgroundImage: `url("${urlFor(side.image)}")`,
    backgroundSize: `${100 / spanX}% ${100 / spanY}%`,
    backgroundPosition: `${place(lines.oL, spanX)}% ${place(lines.oT, spanY)}%`,
  });

  const number = (where, value, grade, label) => {
    const element = Object.assign(document.createElement("span"), { className: `centering-number ${where}`, textContent: formatShare(value) });
    element.setAttribute("aria-label", `${label} ${formatShare(value)}`);
    setGrade(element, grade);
    return element;
  };
  card.replaceChildren(
    photo,
    number("top", c.top, tb, "Top"),
    number("left", c.left, lr, "Left"),
    number("right", c.right, lr, "Right"),
    number("bottom", c.bottom, tb, "Bottom"),
  );
}

// Linking a card: saved right away. Changing it in Edit: saved with Done.
function linkScanToCard(report) {
  openCardPicker("Which card is this?", async (card) => {
    report.card = {
      id: card.id,
      localId: card.localId,
      name: card.name,
      nameEn: englishNameOf(card) || "",
      lang: card.lang,
      image: card.image,
      setName: card.setName || setNameOf(card),
      ...(card.tp ? { tp: card.tp, extra: true } : {}),
    };
    if (!editingReport(report)) {
      const ok = await attempt(() => saveScanReport(report), "Could not save the scan.");
      if (!ok) return;
    }
    slotDialog.close();
    renderScanReport();
  });
}

// One side (front / back): picture with the lines, how sure, and in Edit the buttons
function createReportSide(report, sideName) {
  const side = report.sides[sideName];
  const editing = editingReport(report);
  const box = document.createElement("section");
  box.className = "report-side";

  const head = document.createElement("div");
  head.className = "report-side-head";
  const title = Object.assign(document.createElement("h3"), { textContent: sideName === "front" ? "Front" : "Back" });
  head.appendChild(title);
  box.appendChild(head);

  // Just taken with the camera: retake it in one tap
  if (side && freshPhoto?.reportId === report.id && freshPhoto.side === sideName) {
    const retake = document.createElement("button");
    retake.type = "button";
    retake.className = "pill-button primary-pill retake-button";
    retake.innerHTML =
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8.5A1.5 1.5 0 0 1 5.5 7h2l1.5-2h6l1.5 2h2A1.5 1.5 0 0 1 20 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 17.5z"/><circle cx="12" cy="13" r="3.5"/></svg><span>Retake</span>';
    retake.setAttribute("aria-label", `Retake the ${sideName} photo`);
    retake.addEventListener("click", () => retakePhoto(report, sideName));
    head.appendChild(retake);
  }

  if (!side) {
    const empty = Object.assign(document.createElement("p"), {
      className: "muted report-empty",
      textContent: "No photo of the back yet. Add one to measure its centering too.",
    });
    const add = Object.assign(document.createElement("button"), {
      type: "button",
      className: "secondary-button",
      textContent: "Add back photo",
    });
    add.addEventListener("click", () => pickSidePhoto(add, report, "back"));
    box.append(empty, add);
    return box;
  }

  // Adjust corners: the photo as taken, with the 4 corners to drag
  if (editing && cornerEdit?.reportId === report.id && cornerEdit.side === sideName) {
    box.append(...createCornerEditor(report, sideName));
    return box;
  }

  // Picture + lines
  const figure = document.createElement("div");
  figure.className = "report-figure";
  const picture = Object.assign(document.createElement("img"), { src: urlFor(side.image), alt: `${title.textContent} of the card` });
  const overlay = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  overlay.classList.add("report-lines");
  overlay.setAttribute("viewBox", `0 0 ${side.w} ${side.h}`);
  overlay.setAttribute("preserveAspectRatio", "none");
  figure.append(picture, overlay);

  const numbers = document.createElement("div");
  numbers.className = "report-numbers";

  const redraw = () => {
    drawLines(overlay, side, false);
    fillNumbers(numbers, side);
    const summary = document.querySelector(`#reportCentering .centering-card[data-side="${sideName}"]`);
    if (summary) fillCenteringCard(summary, side);
  };
  redraw();
  addMagnifier(figure, picture, overlay, false);

  // The original photo, to keep or send (share sheet on phones): always there
  const save = Object.assign(document.createElement("button"), {
    type: "button",
    className: "pill-button",
    textContent: "Save photo",
  });
  save.addEventListener("click", () => {
    // Drawn while the menu is open, so the share sheet can open right away
    // when it's picked (iOS only allows it straight after a tap)
    const numbered = sidePictureWithNumbers(side);
    numbered.catch(() => {});
    openCardMenu(save, [
      { heading: `Save the ${sideName}` },
      side.original && { label: "Original photo", action: () => shareScanPhoto(side.original, `traq-${sideName}-photo.jpg`) },
      {
        label: "With numbers",
        action: async () => {
          try {
            shareScanPhoto(await numbered, `traq-${sideName}-centering.jpg`);
          } catch (error) {
            showToast(withReason("Could not make the picture.", error));
          }
        },
      },
    ].filter(Boolean));
  });

  const actions = document.createElement("div");
  actions.className = "report-actions";

  if (!editing) {
    actions.append(save);
    box.append(figure, numbers, actions);
    return box;
  }

  // ----- Edit: everything that changes the measurement (saved with Done) -----
  // Runs one change; on failure the side stays as it was
  const change = (button, work, failure) => async () => {
    button.disabled = true;
    const ok = await attempt(work, failure);
    if (ok) renderScanReport();
    else button.disabled = false;
  };

  // Adjust lines: corner by corner, zoomed in (see openLineSteps)
  const adjust = Object.assign(document.createElement("button"), {
    type: "button",
    className: "pill-button",
    textContent: "Adjust lines",
  });
  adjust.addEventListener("click", () => openLineSteps(report, sideName));

  // From the original photo: find, straighten and measure again (with the
  // newest way of doing it). Older scans without it: back to traq's lines.
  const remeasure = Object.assign(document.createElement("button"), {
    type: "button",
    className: "pill-button",
    textContent: "Measure again",
  });
  remeasure.disabled = !side.original && !side.adjusted;
  remeasure.title = side.original ? "Find, straighten and measure the card again" : "Back to the lines traq found";
  remeasure.addEventListener(
    "click",
    change(
      remeasure,
      async () => {
        if (side.original) {
          report.sides[sideName] = await buildSide(side.original, side.fromCamera, { aim: side.aim ?? null });
        } else {
          side.lines = { ...side.auto };
          side.tilts = null;
          side.adjusted = false;
        }
      },
      "Could not measure again.",
    ),
  );

  // The picture ends at the card's edge (no background): read it that way
  const cut = Object.assign(document.createElement("button"), {
    type: "button",
    className: "toggle-pill",
    textContent: "Cut at card edge",
  });
  cut.setAttribute("aria-pressed", String(Boolean(side.cropped)));
  cut.title = "The photo ends exactly at the card's edge, with no background around it";
  cut.addEventListener(
    "click",
    change(
      cut,
      async () => {
        const image = await blobToImage(side.image);
        const cropped = !side.cropped;
        const { lines, stats } = analyseCentering(drawScaled(image, side.w, side.h), cropped, cropped ? null : side.prior || null);
        if (side.stats?.turned != null) stats.turned = side.stats.turned;
        Object.assign(side, { lines, auto: { ...lines }, stats, cropped, tilts: null, adjusted: false });
      },
      "Could not measure the picture again.",
    ),
  );

  const turn = Object.assign(document.createElement("button"), {
    type: "button",
    className: "pill-button",
    textContent: "Turn 180°",
  });
  turn.title = "The card is upside down";
  turn.addEventListener("click", change(turn, () => turnSide(side), "Could not turn the picture."));

  const replace = Object.assign(document.createElement("button"), {
    type: "button",
    className: "pill-button",
    textContent: "New photo",
  });
  replace.addEventListener("click", () => pickSidePhoto(replace, report, sideName));

  // Adjust corners: on the photo as taken, then straightened again from them
  const corners = Object.assign(document.createElement("button"), {
    type: "button",
    className: "pill-button",
    textContent: "Adjust corners",
  });
  corners.disabled = !side.original;
  corners.title = "Put the card's 4 corners where they are on the photo, then straighten it again";
  corners.addEventListener("click", async () => {
    corners.disabled = true;
    const ok = await attempt(() => startCornerEdit(report, sideName), "Could not open the photo.");
    if (!ok) corners.disabled = false;
  });

  actions.append(adjust, corners, remeasure, cut, turn, replace, save);
  if (sideName === "back") {
    const remove = Object.assign(document.createElement("button"), {
      type: "button",
      className: "pill-button",
      textContent: "Remove",
    });
    remove.addEventListener("click", () => {
      report.sides.back = null;
      renderScanReport();
    });
    actions.appendChild(remove);
  }

  box.append(figure, actions, numbers);
  return box;
}

// Share sheet with the photo (Save Image, Messages...), else open it
async function shareScanPhoto(blob, name) {
  const file = new File([blob], name, { type: "image/jpeg" });
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      return;
    } catch (error) {
      if (error?.name === "AbortError") return;
      if (error?.name !== "NotAllowedError") {
        showToast(withReason("Could not share the photo.", error));
        return;
      }
      // Not allowed (too long after the tap): download it instead
    }
  }
  const link = document.createElement("a");
  link.href = urlFor(blob);
  link.download = name;
  link.click();
}

// Upside down (e.g. a card photographed sideways, turned the wrong way):
// turn the picture 180° and mirror the lines with it
async function turnSide(side) {
  const image = await blobToImage(side.image);
  const canvas = document.createElement("canvas");
  canvas.width = side.w;
  canvas.height = side.h;
  const context = canvas.getContext("2d");
  context.translate(side.w, side.h);
  context.rotate(Math.PI);
  context.drawImage(image, 0, 0, side.w, side.h);
  const thumbCanvas = drawScaled(canvas, (canvas.width * SCAN_THUMB_HEIGHT) / canvas.height, SCAN_THUMB_HEIGHT);
  const mirror = (lines) => ({
    oL: 1 - lines.oR, iL: 1 - lines.iR, iR: 1 - lines.iL, oR: 1 - lines.oL,
    oT: 1 - lines.oB, iT: 1 - lines.iB, iB: 1 - lines.iT, oB: 1 - lines.oT,
  });
  forgetUrls(side);
  side.image = await canvasToBlob(canvas, 0.88);
  side.thumb = await canvasToBlob(thumbCanvas, 0.8);
  side.lines = mirror(side.lines);
  side.auto = mirror(side.auto);
  // Turned around, a line's tilt stays the same (both its ends swap sides)
  if (side.tilts) {
    const pairs = { oL: "oR", iL: "iR", iR: "iL", oR: "oL", oT: "oB", iT: "iB", iB: "iT", oB: "oT" };
    side.tilts = Object.fromEntries(Object.entries(side.tilts).map(([key, tilt]) => [pairs[key], tilt]));
  }
}

// Camera or upload for one side of a report
function pickSidePhoto(anchor, report, sideName) {
  openCardMenu(anchor, [
    {
      label: "Take a photo",
      action: () => {
        scan.target = { reportId: report.id, side: sideName };
        scan.identify = false;
        showView("scan");
      },
    },
    {
      label: "Upload a photo",
      action: () => {
        reportUpload.dataset.side = sideName;
        reportUpload.click();
      },
    },
  ]);
}

const reportUpload = $("reportUpload");
reportUpload.addEventListener("change", async () => {
  const file = reportUpload.files?.[0];
  reportUpload.value = "";
  const report = currentScanReport();
  if (!file || !report) return;
  showToast("Measuring the centering…");
  try {
    await handleScanImage(file, { reportId: report.id, side: reportUpload.dataset.side || "back" });
  } catch (error) {
    console.error(error);
    showToast(withReason("Could not measure that picture.", error));
  }
});

// The dotted lines and the numbers on the picture
const SVG_NS = "http://www.w3.org/2000/svg";

function svgElement(name, attributes) {
  const element = document.createElementNS(SVG_NS, name);
  Object.entries(attributes).forEach(([key, value]) => element.setAttribute(key, String(value)));
  return element;
}

// Where a line runs: straight, or along the card's bow (side.bends: how each
// outer edge bows; lines in between bow by a mix of the two edges). The
// line's own position is where it's measured (the middle of the edge), so
// the bow is drawn relative to that: c·(t² − 1/12) + d·(t⁴ − 1/80), t from -1
// to 1 along the card (1/12 and 1/80: t² and t⁴ on average over the middle)
// Beyond the measured part (the rounded corners) the line goes on straight
const bowAt = (bow, t) => {
  if (!bow) return 0;
  const u = Math.max(-BOW_SPAN, Math.min(BOW_SPAN, t));
  if (bow.l !== undefined) {
    // In line through the middle, then gently towards where each end was
    // found (its zone's middle at |t| ≈ 0.72), on into the rounded corner
    const ramp = Math.max(0, (Math.abs(u) - MIDDLE_ZONE) / (0.72 - MIDDLE_ZONE));
    return (u < 0 ? bow.l : bow.r) * ramp;
  }
  // Scans measured with v0.00.082–086: a curve c·t² + d·t⁴
  return bow.c * (u * u - 1 / 12) + (bow.d || 0) * (u ** 4 - 1 / 80);
};
// Tilted lines (Adjust lines: one end dragged): side.tilts[key] is how much
// further the line is at the card's bottom / right end than at its top /
// left end (share of the picture's width or height); lines[key] stays its
// position in the middle, which the centering is measured from
const isVerticalLine = (key) => key.endsWith("L") || key.endsWith("R");
const tiltOf = (side, key) => side.tilts?.[key] || 0;

// Where along the card a point is: -1 at its top / left edge, 1 at its
// bottom / right edge (along: share of the picture's height or width)
function alongCard(side, key, along) {
  const { lines } = side;
  const [a, b] = isVerticalLine(key) ? [lines.oT, lines.oB] : [lines.oL, lines.oR];
  return (along - (a + b) / 2) / ((b - a) / 2 || 1);
}

// The line's position (share) at a point along it, tilt included
const lineAt = (side, key, along) => side.lines[key] + (tiltOf(side, key) / 2) * alongCard(side, key, along);

function linePoints(side, key) {
  const { w, h, lines } = side;
  const bends = side.bends;
  const isVertical = isVerticalLine(key);
  const size = isVertical ? w : h;
  const length = isVertical ? h : w;
  const steps = bends ? 48 : 1;
  const points = [];
  for (let k = 0; k <= steps; k++) {
    const along = k / steps;
    let offset = 0;
    if (bends) {
      const t = Math.max(-1, Math.min(1, alongCard(side, key, along)));
      if (isVertical) {
        const share = Math.max(0, Math.min(1, (lines[key] - lines.oL) / (lines.oR - lines.oL)));
        offset = bowAt(bends.left, t) * (1 - share) + bowAt(bends.right, t) * share;
      } else {
        const share = Math.max(0, Math.min(1, (lines[key] - lines.oT) / (lines.oB - lines.oT)));
        offset = bowAt(bends.top, t) * (1 - share) + bowAt(bends.bottom, t) * share;
      }
    }
    const at = (lineAt(side, key, along) + offset) * size;
    points.push(isVertical ? [at, along * length] : [along * length, at]);
  }
  return points;
}

// Where a line's two ends are dragged: in the margin around the card
// (above and below it for the left / right lines, beside it for the others)
function lineEnds(side, key) {
  const { lines } = side;
  return isVerticalLine(key) ? [lines.oT / 2, (1 + lines.oB) / 2] : [lines.oL / 2, (1 + lines.oR) / 2];
}

function drawLines(svg, side, editable) {
  const { w, h, lines } = side;
  const unit = Math.min(w, h) / 100; // 1 % of the picture's short side
  svg.replaceChildren();

  LINE_KEYS.forEach((key) => {
    const outer = key.startsWith("o");
    const points = linePoints(side, key).map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
    // Just the dashes: thin and long, nothing behind them; along the card's bow
    svg.appendChild(
      svgElement("polyline", {
        points,
        fill: "none",
        class: outer ? "line-outer" : "line-inner",
        "stroke-width": unit * 0.13,
        "stroke-dasharray": `${unit * 2} ${unit * 1}`,
      }),
    );
    if (editable) {
      svg.appendChild(svgElement("polyline", { points, fill: "none", class: "line-handle", "data-key": key, "stroke-width": unit * 6 }));
      // Its two ends, each to drag on its own (the line tilts)
      lineEnds(side, key).forEach((along) => {
        const at = lineAt(side, key, along);
        const [cx, cy] = isVerticalLine(key) ? [at * w, along * h] : [along * w, at * h];
        svg.appendChild(
          svgElement("circle", { cx, cy, r: unit * 1.1, class: `line-end ${outer ? "line-end-outer" : "line-end-inner"}`, "stroke-width": unit * 0.25 }),
        );
      });
    }
  });

  // The share of each side, inside the card next to its border, in the
  // centering colour of its direction
  const c = centeringOf(lines);
  const lr = centeringGrade(c.left);
  const tb = centeringGrade(c.top);
  const size = unit * 4.2;
  const label = (text, x, y, anchor, grade) => {
    const element = svgElement("text", {
      x,
      y,
      class: `line-label grade-${grade}`,
      "font-size": size,
      "text-anchor": anchor,
      "stroke-width": size * 0.22,
    });
    element.textContent = text;
    svg.appendChild(element);
  };
  centeringLabels(side).forEach(({ text, x, y, anchor, grade }) => label(text, x, y, anchor, grade));
}

// The 4 numbers on the picture: inside the card next to each border (in the
// picture's pixels), in the centering colour of their direction
function centeringLabels(side) {
  const { w, h, lines } = side;
  const unit = Math.min(w, h) / 100;
  const size = unit * 4.2;
  const c = centeringOf(lines);
  const lr = centeringGrade(c.left);
  const tb = centeringGrade(c.top);
  const middleY = ((lines.iT + lines.iB) / 2) * h;
  const middleX = ((lines.iL + lines.iR) / 2) * w;
  return [
    { text: `${formatShare(c.left)}%`, x: lines.iL * w + unit * 1.5, y: middleY, anchor: "start", grade: lr },
    { text: `${formatShare(c.right)}%`, x: lines.iR * w - unit * 1.5, y: middleY + size * 1.4, anchor: "end", grade: lr },
    { text: `${formatShare(c.top)}%`, x: middleX, y: lines.iT * h + size * 1.2, anchor: "middle", grade: tb },
    { text: `${formatShare(c.bottom)}%`, x: middleX, y: lines.iB * h - unit * 1.5, anchor: "middle", grade: tb },
  ];
}

// The picture to save or send: like the small front / back cards in the
// report, big. The card cut at its outer edges, on a dark background with a
// rounded outline in the side's centering colour, the 4 numbers on dark grey
// pills (easy to read when it's shown small), gold ones glowing with a sparkle.
async function sidePictureWithNumbers(side) {
  const image = await blobToImage(side.image);
  const { w, h, lines } = side;
  const c = centeringOf(lines);
  const lr = centeringGrade(c.left);
  const tb = centeringGrade(c.top);

  // The card in the stored picture (its pixels)
  const sx = lines.oL * w;
  const sy = lines.oT * h;
  const sw = Math.max(1, (lines.oR - lines.oL) * w);
  const sh = Math.max(1, (lines.oB - lines.oT) * h);
  const cardW = Math.round(Math.min(1000, sw * 1.2));
  const cardH = Math.round((cardW * sh) / sw);
  const unit = cardW / 100;
  const pad = Math.round(unit * 6);
  const border = unit * 1.6;
  const radius = unit * 7;

  const canvas = document.createElement("canvas");
  canvas.width = cardW + pad * 2;
  canvas.height = cardH + pad * 2;
  const g = canvas.getContext("2d");
  g.fillStyle = "#111827";
  g.fillRect(0, 0, canvas.width, canvas.height);

  // The card, rounded, with its outline (and glow for gold and purple)
  const outline = lr; // left / right decides the outline
  g.save();
  if (outline === "gold" || outline === "purple") {
    g.shadowColor = outline === "gold" ? "rgba(245, 197, 66, 0.55)" : "rgba(192, 132, 252, 0.7)";
    g.shadowBlur = unit * 5;
  }
  g.fillStyle = GRADE_COLOURS[outline];
  g.beginPath();
  g.roundRect(pad - border, pad - border, cardW + border * 2, cardH + border * 2, radius + border);
  g.fill();
  g.restore();
  g.save();
  g.beginPath();
  g.roundRect(pad, pad, cardW, cardH, radius);
  g.clip();
  g.drawImage(image, sx, sy, sw, sh, pad, pad, cardW, cardH);
  g.restore();
  if (outline === "gold") drawSparkle(g, pad + cardW - radius * 0.3, pad + radius * 0.3, unit * 8);

  // The numbers on pills
  const size = unit * 7.6;
  g.font = `750 ${size}px system-ui, -apple-system, "Segoe UI", sans-serif`;
  g.textBaseline = "middle";
  g.textAlign = "center";
  const pill = (value, grade, x, y, align) => {
    const text = formatShare(value);
    const textW = g.measureText(text).width;
    const pw = textW + unit * 4.4;
    const ph = size * 1.38;
    const left = align === "start" ? x : align === "end" ? x - pw : x - pw / 2;
    const top = y - ph / 2;
    g.fillStyle = "rgba(10, 14, 22, 0.8)";
    g.beginPath();
    g.roundRect(left, top, pw, ph, unit * 2.6);
    g.fill();
    g.save();
    if (grade === "gold" || grade === "purple") {
      g.shadowColor = grade === "gold" ? "rgba(245, 197, 66, 0.9)" : "rgba(192, 132, 252, 0.8)";
      g.shadowBlur = size * 0.45;
    }
    g.fillStyle = GRADE_COLOURS[grade];
    g.fillText(text, left + pw / 2, y + size * 0.04);
    g.restore();
    if (grade === "gold") drawSparkle(g, left + pw / 2 + textW / 2 + unit * 0.9, y - size * 0.42, unit * 4);
  };
  const edge = unit * 3; // from the card's edge
  pill(c.top, tb, pad + cardW / 2, pad + edge + size * 0.69, "middle");
  pill(c.bottom, tb, pad + cardW / 2, pad + cardH - edge - size * 0.69, "middle");
  pill(c.left, lr, pad + edge * 0.8, pad + cardH / 2, "start");
  pill(c.right, lr, pad + cardW - edge * 0.8, pad + cardH / 2, "end");
  return canvasToBlob(canvas, 0.92);
}

// A small 4-pointed star centred at (x, y), like the sparkle in the app
function drawSparkle(g, x, y, size) {
  const r = size / 2;
  const k = r * 0.28; // how thin the points are
  g.save();
  g.shadowColor = "rgba(245, 197, 66, 0.95)";
  g.shadowBlur = size * 0.35;
  g.fillStyle = "#fff7d6";
  g.beginPath();
  g.moveTo(x, y - r);
  g.quadraticCurveTo(x + k * 0.3, y - k * 0.3, x + r, y);
  g.quadraticCurveTo(x + k * 0.3, y + k * 0.3, x, y + r);
  g.quadraticCurveTo(x - k * 0.3, y + k * 0.3, x - r, y);
  g.quadraticCurveTo(x - k * 0.3, y - k * 0.3, x, y - r);
  g.fill();
  g.restore();
}

function fillNumbers(box, side) {
  // The numbers are in the cards at the top; here: how sure the measurement is
  // (how much the single measurements agreed, or set by hand)
  const quality = document.createElement("p");
  quality.className = "muted report-quality";
  const { stats } = side;
  // Straightened: by how much it was turned
  const turned = stats.turned != null ? ` Card straightened by its corners (turned ${Math.abs(stats.turned).toFixed(1)}°).` : "";
  if (side.adjusted) {
    quality.textContent = "Lines adjusted by hand." + turned;
  } else if (stats.missing.length) {
    quality.textContent = "Some edges couldn't be found: tap Adjust lines and drag them onto the card's edges." + turned;
  } else {
    quality.textContent =
      `Measured ${stats.measurements} times · agreement ±${stats.lrSpread.toFixed(2)} (left/right), ` +
      `±${stats.tbSpread.toFixed(2)} (top/bottom).` +
      (Math.max(stats.lrSpread, stats.tbSpread) > 4 ? " The measurements differ a lot: check the lines." : "") +
      turned;
  }
  box.replaceChildren(quality);
}

// ---------- Adjust corners ----------
// On the photo as taken: the 4 corners the card is straightened from, each
// to drag to where the card's two edges meet (its corners are rounded: just
// outside them). The edges run on a little past the corners, to lay them
// along the card's edges. Use corners straightens and measures it again.

let cornerEdit = null; // { reportId, side, corners: [[x, y] × 4] as shares of the photo, w, h }
const CORNER_HANDLE_PX = 26; // px on the screen: where a corner can be grabbed
const CORNER_RING_PX = 9;
const CORNER_EDGE_PAST = 0.07; // the edges run on past the corners (share of their length)

async function startCornerEdit(report, sideName) {
  const side = report.sides[sideName];
  const image = await blobToImage(side.original);
  const w = image.naturalWidth;
  const h = image.naturalHeight;
  let corners = side.corners;
  // Older scans: found again on the photo
  if (!corners) {
    await openCvReady();
    const scale = Math.min(1, SCAN_WORK_SIZE / Math.max(w, h));
    const photo = drawScaled(image, w * scale, h * scale);
    const found = findCardCorners(photo);
    corners = found
      ? found.map(([x, y]) => [x / photo.width, y / photo.height])
      : [[0.15, 0.12], [0.85, 0.12], [0.85, 0.88], [0.15, 0.88]];
  }
  cornerEdit = { reportId: report.id, side: sideName, corners: corners.map(([x, y]) => [x, y]), w, h };
  renderScanReport();
}

// The editor's parts: the photo with the corners, a hint, the buttons
function createCornerEditor(report, sideName) {
  const side = report.sides[sideName];
  const edit = cornerEdit;
  const { w, h } = edit;

  const figure = document.createElement("div");
  figure.className = "report-figure adjusting corner-figure";
  const picture = Object.assign(document.createElement("img"), { src: urlFor(side.original), alt: "The photo as taken" });
  picture.style.aspectRatio = `${w} / ${h}`;
  const overlay = svgElement("svg", { class: "report-lines corner-lines", viewBox: `0 0 ${w} ${h}`, preserveAspectRatio: "none" });
  figure.append(picture, overlay);

  const draw = () => {
    const unit = w / (overlay.clientWidth || figure.clientWidth || 400); // photo px per screen px
    const points = edit.corners.map(([x, y]) => [x * w, y * h]);
    overlay.replaceChildren();
    for (let i = 0; i < 4; i++) {
      const [x1, y1] = points[i];
      const [x2, y2] = points[(i + 1) % 4];
      const dx = (x2 - x1) * CORNER_EDGE_PAST;
      const dy = (y2 - y1) * CORNER_EDGE_PAST;
      const ends = { x1: x1 - dx, y1: y1 - dy, x2: x2 + dx, y2: y2 + dy };
      overlay.append(
        svgElement("line", { ...ends, class: "corner-edge-shadow", "vector-effect": "non-scaling-stroke" }),
        svgElement("line", { ...ends, class: "corner-edge", "vector-effect": "non-scaling-stroke" }),
      );
    }
    points.forEach(([x, y], index) => {
      overlay.append(
        svgElement("circle", { cx: x, cy: y, r: CORNER_RING_PX * unit, class: "corner-ring", "vector-effect": "non-scaling-stroke" }),
        svgElement("circle", { cx: x, cy: y, r: 1.6 * unit, class: "corner-dot" }),
        svgElement("circle", { cx: x, cy: y, r: CORNER_HANDLE_PX * unit, class: "line-handle corner-handle", "data-index": index }),
      );
    });
  };
  // Sizes in screen pixels: drawn again once the photo has its size
  picture.addEventListener("load", draw);
  requestAnimationFrame(draw);

  // Dragging: the corner goes where the finger is (the magnifier shows it)
  let dragged = -1;
  overlay.addEventListener("pointerdown", (event) => {
    const handle = event.target.closest?.(".corner-handle");
    if (!handle) return;
    dragged = Number(handle.dataset.index);
    overlay.setPointerCapture(event.pointerId);
    event.preventDefault();
  });
  overlay.addEventListener("pointermove", (event) => {
    if (dragged < 0) return;
    const box = overlay.getBoundingClientRect();
    edit.corners[dragged] = [
      Math.min(1, Math.max(0, (event.clientX - box.left) / box.width)),
      Math.min(1, Math.max(0, (event.clientY - box.top) / box.height)),
    ];
    draw();
  });
  const end = () => (dragged = -1);
  overlay.addEventListener("pointerup", end);
  overlay.addEventListener("pointercancel", end);
  addMagnifier(figure, picture, overlay, true);

  const hint = Object.assign(document.createElement("p"), {
    className: "muted report-hint",
    textContent: "Drag each circle to the card's corner, where its two edges meet, so the lines run along the card's edges.",
  });

  const use = Object.assign(document.createElement("button"), {
    type: "button",
    className: "pill-button primary-pill",
    textContent: "Use corners",
  });
  use.addEventListener("click", async () => {
    use.disabled = true;
    const ok = await attempt(async () => {
      report.sides[sideName] = await buildSide(side.original, side.fromCamera, { corners: edit.corners, aim: side.aim ?? null });
      cornerEdit = null;
    }, "Could not straighten the card.");
    if (ok) renderScanReport();
    else use.disabled = false;
  });
  const cancel = Object.assign(document.createElement("button"), {
    type: "button",
    className: "pill-button",
    textContent: "Cancel",
  });
  cancel.addEventListener("click", () => {
    cornerEdit = null;
    renderScanReport();
  });
  const actions = document.createElement("div");
  actions.className = "report-actions";
  actions.append(use, cancel);
  return [figure, hint, actions];
}

// ---------- Magnifier ----------
// The magnifier button on a big photo: touching / dragging on the photo then
// shows a round lens above the finger with that spot 3× bigger, lines
// included, a small cross where the finger points. While dragging a line
// (Adjust lines) the lens shows by itself.

const MAGNIFIER_KEY = "scanMagnifierV1";
const MAGNIFIER_ZOOM = 3;
const MAGNIFIER_SIZE = 150; // px, the lens's diameter
let magnifierOn = storageGet(MAGNIFIER_KEY) === "1";

function addMagnifier(figure, picture, overlay, dragging) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "magnifier-button";
  button.setAttribute("aria-label", "Magnifier");
  button.innerHTML =
    '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5" /><path d="m15.5 15.5 5 5M10.5 7.5v6M7.5 10.5h6" /></svg>';
  const show = () => {
    button.setAttribute("aria-pressed", String(magnifierOn));
    figure.classList.toggle("magnifying", magnifierOn);
  };
  show();
  button.addEventListener("click", (event) => {
    event.stopPropagation();
    magnifierOn = !magnifierOn;
    storageSet(MAGNIFIER_KEY, magnifierOn ? "1" : "0");
    // Every photo of the report follows
    document.querySelectorAll(".report-figure").forEach((other) => {
      other.classList.toggle("magnifying", magnifierOn);
      other.querySelector(".magnifier-button")?.setAttribute("aria-pressed", String(magnifierOn));
    });
    showToast(magnifierOn ? "Magnifier on: touch the photo" : "Magnifier off");
  });
  figure.appendChild(button);

  let lens = null;
  let active = false;
  const place = (event) => {
    const box = figure.getBoundingClientRect();
    const x = Math.min(box.width, Math.max(0, event.clientX - box.left));
    const y = Math.min(box.height, Math.max(0, event.clientY - box.top));
    if (!lens) {
      lens = document.createElement("div");
      lens.className = "magnifier-lens";
      lens.style.width = lens.style.height = `${MAGNIFIER_SIZE}px`;
      const inner = document.createElement("div");
      inner.className = "magnifier-inner";
      const image = picture.cloneNode();
      inner.append(image);
      const cross = document.createElement("div");
      cross.className = "magnifier-cross";
      lens.append(inner, cross);
      document.body.appendChild(lens);
    }
    // The lines as they are now (they move while dragging)
    const inner = lens.firstChild;
    inner.querySelector("svg")?.remove();
    inner.appendChild(overlay.cloneNode(true));
    inner.style.width = `${box.width * MAGNIFIER_ZOOM}px`;
    inner.style.height = `${box.height * MAGNIFIER_ZOOM}px`;
    inner.style.transform = `translate(${MAGNIFIER_SIZE / 2 - x * MAGNIFIER_ZOOM}px, ${MAGNIFIER_SIZE / 2 - y * MAGNIFIER_ZOOM}px)`;
    // Above the finger (below it near the top of the screen), on the screen
    const half = MAGNIFIER_SIZE / 2;
    let top = event.clientY - half - 70 - half;
    if (top < 8) top = event.clientY + 70;
    const left = Math.min(window.innerWidth - MAGNIFIER_SIZE - 8, Math.max(8, event.clientX - half));
    lens.style.left = `${left}px`;
    lens.style.top = `${top}px`;
  };
  const end = () => {
    active = false;
    lens?.remove();
    lens = null;
  };
  // Capture: also while a line is dragged (the lines' own handler keeps the pointer)
  figure.addEventListener(
    "pointerdown",
    (event) => {
      if (event.target.closest(".magnifier-button")) return;
      const onLine = dragging && event.target.closest?.(".line-handle");
      if (!magnifierOn && !onLine) return;
      active = true;
      if (magnifierOn && !onLine) {
        figure.setPointerCapture(event.pointerId);
        event.preventDefault();
      }
      place(event);
    },
    true,
  );
  figure.addEventListener("pointermove", (event) => {
    if (active) place(event);
  });
  figure.addEventListener("pointerup", end);
  figure.addEventListener("pointercancel", end);
  figure.addEventListener("lostpointercapture", end);
}

// Dragging lines (finger or mouse), relative to where they were grabbed, so
// the finger doesn't cover the spot. Grabbed in its middle, a line moves as a
// whole; near one of its ends, only that end moves and the line tilts around
// its other end. keys(): the lines that can be grabbed; endOf(key): always
// move that end (-1: top / left, 1: bottom / right) instead
const LINE_GRAB_PX = 36; // how far from a line it can still be grabbed
const LINE_END_ZONE = 0.55; // from here along the card (0 middle, 1 corner): an end
const MAX_TILT = 0.08;

function enableDragging(svg, side, redraw, { keys = () => LINE_KEYS, endOf = null } = {}) {
  let grab = null;

  // Where the pointer is (shares of the picture) and screen px per share
  const position = (event) => {
    const matrix = svg.getScreenCTM();
    const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
    return { x: point.x / side.w, y: point.y / side.h, perX: matrix.a * side.w, perY: matrix.d * side.h };
  };

  svg.addEventListener("pointerdown", (event) => {
    const { x, y, perX, perY } = position(event);
    // The nearest line (tilted lines included), if close enough
    let best = null;
    keys().forEach((key) => {
      const distance = isVerticalLine(key) ? Math.abs(x - lineAt(side, key, y)) * perX : Math.abs(y - lineAt(side, key, x)) * perY;
      if (!best || distance < best.distance) best = { key, distance };
    });
    if (!best || best.distance > LINE_GRAB_PX) return;
    const key = best.key;
    const vertical = isVerticalLine(key);
    const t = alongCard(side, key, vertical ? y : x);
    grab = {
      key,
      start: vertical ? x : y,
      end: endOf ? endOf(key) : Math.abs(t) >= LINE_END_ZONE ? Math.sign(t) : 0, // 0: the whole line
      t,
      middle: side.lines[key],
      tilt: tiltOf(side, key),
    };
    svg.setPointerCapture(event.pointerId);
    event.preventDefault();
  });

  svg.addEventListener("pointermove", (event) => {
    if (!grab) return;
    const { key, end, t, middle, tilt } = grab;
    const vertical = isVerticalLine(key);
    const point = position(event);
    const moved = (vertical ? point.x : point.y) - grab.start;
    let newMiddle = middle + moved;
    let newTilt = tilt;
    if (end) {
      // The other end (at -end) stays; the line goes through the finger's spot
      const fixed = middle - (tilt / 2) * end;
      const there = middle + (tilt / 2) * t + moved;
      const span = t + end || end; // grabbed right at the other end: as if at this one
      newTilt = Math.max(-MAX_TILT, Math.min(MAX_TILT, (2 * (there - fixed)) / span));
      newMiddle = fixed + (newTilt / 2) * end;
    }
    const order = vertical ? ["oL", "iL", "iR", "oR"] : ["oT", "iT", "iB", "oB"];
    const index = order.indexOf(key);
    const low = index > 0 ? side.lines[order[index - 1]] + MIN_GAP : 0;
    const high = index < order.length - 1 ? side.lines[order[index + 1]] - MIN_GAP : 1;
    side.lines[key] = Math.min(high, Math.max(low, newMiddle));
    side.tilts = { ...side.tilts, [key]: newTilt };
    side.adjusted = true;
    redraw();
  });

  const end = () => (grab = null);
  svg.addEventListener("pointerup", end);
  svg.addEventListener("pointercancel", end);
}

// ---------- Adjust lines: corner by corner ----------
// A window that goes through the card's 4 corners, each zoomed in a lot:
// the 4 lines that meet there (white: the card's edge, green: where its
// border ends), to drag into place. Dragging one moves only its end at this
// corner (the line tilts), so after all 4 corners both ends of every line
// sit where they should. Next goes on to the next corner.

const LINE_STEPS = [
  { name: "Top left", v: -1, h: -1, x: "L", y: "T" },
  { name: "Top right", v: -1, h: 1, x: "R", y: "T" },
  { name: "Bottom right", v: 1, h: 1, x: "R", y: "B" },
  { name: "Bottom left", v: 1, h: -1, x: "L", y: "B" },
];
const LINE_STEP_ZOOMS = [0.3, 0.2, 0.13, 0.08]; // how much of the picture's width shows
const LINE_STEP_ZOOM_KEY = "scanLineZoomV1";

function openLineSteps(report, sideName) {
  const side = report.sides[sideName];
  if (!side) return;
  let step = 0;
  let zoom = Math.min(LINE_STEP_ZOOMS.length - 1, Math.max(0, Number(storageGet(LINE_STEP_ZOOM_KEY) ?? 2) || 0));

  const dialog = document.createElement("dialog");
  dialog.className = "small-dialog line-steps";
  dialog.innerHTML = `
    <div class="line-steps-head">
      <h2 class="dialog-title"></h2>
      <span class="line-steps-count muted"></span>
    </div>
    <div class="line-steps-view">
      <div class="line-steps-zoom">
        <button type="button" class="line-steps-zoom-out" aria-label="Zoom out">−</button>
        <button type="button" class="line-steps-zoom-in" aria-label="Zoom in">+</button>
      </div>
    </div>
    <p class="muted line-steps-hint">Drag the white line onto the card's edge and the green line onto where its border ends. Only this corner's end of each line moves.</p>
    <p class="line-steps-numbers"></p>
    <div class="detail-actions">
      <button type="button" class="secondary-button line-steps-back">Back</button>
      <button type="button" class="primary-button line-steps-next">Next</button>
    </div>`;
  const view = dialog.querySelector(".line-steps-view");
  const svg = svgElement("svg", { class: "line-steps-svg", preserveAspectRatio: "xMidYMid meet" });
  view.prepend(svg);
  const image = svgElement("image", { width: side.w, height: side.h, preserveAspectRatio: "none" });
  image.setAttribute("href", urlFor(side.image));
  const lines = svgElement("g", {});
  svg.append(image, lines);

  const keysOf = (corner) => [`o${corner.x}`, `i${corner.x}`, `o${corner.y}`, `i${corner.y}`];
  const draw = () => {
    const corner = LINE_STEPS[step];
    lines.replaceChildren();
    keysOf(corner).forEach((key) => {
      const points = linePoints(side, key).map(([x, y]) => `${x.toFixed(2)},${y.toFixed(2)}`).join(" ");
      const kind = key.startsWith("o") ? "outer" : "inner";
      lines.append(
        svgElement("polyline", { points, class: "line-steps-shadow", "vector-effect": "non-scaling-stroke" }),
        svgElement("polyline", { points, class: `line-steps-line line-steps-${kind}`, "vector-effect": "non-scaling-stroke" }),
      );
    });
    const c = centeringOf(side.lines);
    dialog.querySelector(".line-steps-numbers").textContent =
      `Left/right ${c.left.toFixed(1)} / ${c.right.toFixed(1)} · Top/bottom ${c.top.toFixed(1)} / ${c.bottom.toFixed(1)}`;
    const summary = document.querySelector(`#reportCentering .centering-card[data-side="${sideName}"]`);
    if (summary) fillCenteringCard(summary, side);
  };

  // Shows this step's corner (the view stays put while dragging)
  const show = () => {
    const corner = LINE_STEPS[step];
    const vKey = `o${corner.x}`;
    const hKey = `o${corner.y}`;
    // The corner where the card's two outer lines meet (their ends here)
    const x = (side.lines[vKey] + (tiltOf(side, vKey) / 2) * corner.v) * side.w;
    const y = (side.lines[hKey] + (tiltOf(side, hKey) / 2) * corner.h) * side.h;
    const size = LINE_STEP_ZOOMS[zoom] * side.w;
    // A little into the card, so its border's end shows too
    const cx = x - corner.h * size * 0.18;
    const cy = y - corner.v * size * 0.18;
    svg.setAttribute("viewBox", `${cx - size / 2} ${cy - size / 2} ${size} ${size}`);
    dialog.querySelector(".dialog-title").textContent = `${corner.name} corner`;
    dialog.querySelector(".line-steps-count").textContent = `${step + 1} of ${LINE_STEPS.length}`;
    dialog.querySelector(".line-steps-back").disabled = step === 0;
    dialog.querySelector(".line-steps-next").textContent = step === LINE_STEPS.length - 1 ? "Done" : "Next";
    dialog.querySelector(".line-steps-zoom-out").disabled = zoom === 0;
    dialog.querySelector(".line-steps-zoom-in").disabled = zoom === LINE_STEP_ZOOMS.length - 1;
    draw();
  };

  // Only this corner's lines, and only their end at this corner
  enableDragging(svg, side, draw, {
    keys: () => keysOf(LINE_STEPS[step]),
    endOf: (key) => (isVerticalLine(key) ? LINE_STEPS[step].v : LINE_STEPS[step].h),
  });

  const setZoom = (change) => {
    zoom = Math.min(LINE_STEP_ZOOMS.length - 1, Math.max(0, zoom + change));
    storageSet(LINE_STEP_ZOOM_KEY, String(zoom));
    show();
  };
  dialog.querySelector(".line-steps-zoom-out").addEventListener("click", () => setZoom(-1));
  dialog.querySelector(".line-steps-zoom-in").addEventListener("click", () => setZoom(1));
  dialog.querySelector(".line-steps-back").addEventListener("click", () => {
    step = Math.max(0, step - 1);
    show();
  });
  dialog.querySelector(".line-steps-next").addEventListener("click", () => {
    if (step < LINE_STEPS.length - 1) {
      step++;
      show();
    } else dialog.close();
  });
  dialog.addEventListener("close", () => {
    dialog.remove();
    renderScanReport();
  });

  document.body.appendChild(dialog);
  dialog.showModal();
  show();
}

// Back while editing: the changes are kept only when saved
$("reportBack").addEventListener("click", () => {
  if (editingReport(currentScanReport())) {
    if (!confirm("Leave without saving your changes?")) return;
    cancelReportEdit();
  }
  showView("grades");
});

// Edit / Done
$("reportEdit").addEventListener("click", () => {
  const report = currentScanReport();
  if (!report) return;
  if (editingReport(report)) finishReportEdit(report);
  else startReportEdit(report);
});

// Cancel: everything back as it was before Edit
$("reportCancel").addEventListener("click", () => {
  cancelReportEdit();
  renderScanReport();
});

// Delete the whole report (in Edit, at the bottom)
$("reportDelete").addEventListener("click", async () => {
  const report = currentScanReport();
  if (!report) return;
  if (!confirm("Delete this scan report and its photos?")) return;
  if (editingReport(report)) reportEdit = null;
  const ok = await attempt(() => deleteScanReport(report), "Could not delete the scan.");
  if (ok) showView("grades");
});
