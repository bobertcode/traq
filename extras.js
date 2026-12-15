// traq extras: Home → Extras. A page of tiles, each opening a small tool.
// Add one: a <section> in index.html, its name in views / tabOfView /
// scrollPositions (app.js), and an entry in EXTRAS below.
// Loaded after app.js (uses its helpers).

const EXTRAS = [
  {
    view: "coin",
    title: "Coin flip",
    note: "Heads or tails, 50/50",
    icon: '<svg viewBox="0 0 120 120" aria-hidden="true"><use href="#coinHeadsArt" /></svg>',
  },
];

function renderExtras() {
  $("extrasGrid").replaceChildren(
    ...EXTRAS.map((extra) => {
      const tile = document.createElement("button");
      tile.type = "button";
      tile.className = "extra-tile";
      tile.innerHTML = extra.icon;

      const title = document.createElement("span");
      title.className = "extra-title";
      title.textContent = extra.title;
      const note = document.createElement("span");
      note.className = "muted extra-note";
      note.textContent = extra.note;

      tile.append(title, note);
      tile.addEventListener("click", () => showView(extra.view));
      return tile;
    }),
  );
}

$("coinBack").addEventListener("click", () => showView("extras"));

// ---------- Coin flip ----------

const COIN_KEY = "coinFlipsV1"; // { heads, tails, last: ["heads", …] } newest first
const COIN_LAST = 12; // how many flips show as small coins
const COIN_FLIP_MS = 1700;

const coin = {
  side: "heads", // the side facing you
  flipping: false,
  flips: (() => {
    try {
      const saved = JSON.parse(storageGet(COIN_KEY) || "null");
      if (Number.isInteger(saved?.heads) && Number.isInteger(saved?.tails) && Array.isArray(saved.last)) return saved;
    } catch {
      // unreadable: start again
    }
    return { heads: 0, tails: 0, last: [] };
  })(),
};

const coinName = (side) => (side === "heads" ? "Heads" : "Tails");

// One random bit from the browser's cryptographic generator: exactly 50/50
const tossCoin = () => (crypto.getRandomValues(new Uint8Array(1))[0] & 1 ? "heads" : "tails");

function renderCoin() {
  const { heads, tails, last } = coin.flips;
  const total = heads + tails;
  const percent = (count) => (total ? ` · ${Math.round((count / total) * 100)}%` : "");
  $("coinHeadsCount").textContent = `${heads}${percent(heads)}`;
  $("coinTailsCount").textContent = `${tails}${percent(tails)}`;
  $("coinReset").hidden = !total;
  $("coinLast").replaceChildren(
    ...last.map((side) => {
      const item = document.createElement("li");
      item.innerHTML = `<svg viewBox="0 0 120 120" role="img" aria-label="${coinName(side)}"><use href="#${
        side === "heads" ? "coinHeadsArt" : "coinTailsArt"
      }" /></svg>`;
      return item;
    }),
  );
}

function animateCoin(from, to) {
  // Thrown up, falls, bounces twice
  const height = Math.min(230, $("coinStage").clientHeight - 200);
  const at = (offset, y, scale, easing) => ({ offset, transform: `translateY(${-y}px) scale(${scale})`, easing });
  $("coinToss").animate(
    [
      at(0, 0, 1, "ease-out"),
      at(0.06, -8, 0.96, "cubic-bezier(0.15, 0.6, 0.4, 1)"),
      at(0.4, height, 1.16, "cubic-bezier(0.6, 0, 0.85, 0.4)"),
      at(0.74, 0, 1, "ease-out"),
      at(0.83, height * 0.12, 1, "ease-in"),
      at(0.91, 0, 1, "ease-out"),
      at(0.95, height * 0.03, 1, "ease-in"),
      at(1, 0, 1),
    ],
    { duration: COIN_FLIP_MS },
  );

  // Six whole turns, and half a turn more when the other side comes up
  const start = from === "heads" ? 0 : 180;
  const end = start + 360 * 6 + (from === to ? 0 : 180);
  const turn = (offset, x, z, easing = "linear") => ({
    offset,
    transform: `rotateZ(${z}deg) rotateX(${x}deg)`,
    easing,
  });
  $("coin").animate(
    [
      turn(0, start, 0),
      turn(0.06, start, 0),
      turn(0.4, start + (end - start) * 0.52, 9),
      turn(0.74, end, 0, "ease-out"),
      turn(0.83, end + 16, -3, "ease-in-out"),
      turn(0.92, end - 7, 1, "ease-in-out"),
      turn(1, end, 0),
    ],
    { duration: COIN_FLIP_MS },
  );

  // The shadow is small and faint while the coin is up
  $("coinShadow").animate(
    [
      { offset: 0, transform: "scale(1)", opacity: 1 },
      { offset: 0.4, transform: "scale(0.45)", opacity: 0.3 },
      { offset: 0.74, transform: "scale(1)", opacity: 1 },
      { offset: 0.83, transform: "scale(0.9)", opacity: 0.8 },
      { offset: 1, transform: "scale(1)", opacity: 1 },
    ],
    { duration: COIN_FLIP_MS },
  );
}

function landCoin(side) {
  coin.flipping = false;
  coin.flips[side] += 1;
  coin.flips.last = [side, ...coin.flips.last].slice(0, COIN_LAST);
  storageSet(COIN_KEY, JSON.stringify(coin.flips));

  $("coinFlip").disabled = false;
  $("coinResult").textContent = `${coinName(side)}!`;
  $("coinStage").classList.add("landed");
  if (currentView === "coin") navigator.vibrate?.(20);
  renderCoin();
}

function flipCoin() {
  if (coin.flipping) return;
  coin.flipping = true;
  const from = coin.side;
  const side = tossCoin();
  coin.side = side;

  $("coinFlip").disabled = true;
  $("coinResult").textContent = "";
  $("coinStage").classList.remove("landed");

  const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches || !$("coin").animate;
  if (!still) animateCoin(from, side);
  $("coin").dataset.side = side; // where it rests once the animation is over
  setTimeout(() => landCoin(side), still ? 150 : COIN_FLIP_MS);
}

$("coinFlip").addEventListener("click", flipCoin);
$("coinToss").addEventListener("click", flipCoin);
$("coinReset").addEventListener("click", () => {
  coin.flips = { heads: 0, tails: 0, last: [] };
  storageSet(COIN_KEY, JSON.stringify(coin.flips));
  renderCoin();
});

// Opened on Extras before this file was loaded
if (currentView === "extras" || currentView === "coin") renderCurrentView();
