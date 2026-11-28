
const countDisplay = document.getElementById("count");
const status = document.getElementById("status");

let count = Number(localStorage.getItem("counter") || 0);

function updateDisplay() {
  countDisplay.textContent = count;
  localStorage.setItem("counter", count);
}

document.getElementById("increment").addEventListener("click", () => {
  count++;
  updateDisplay();
  status.textContent = "Counter updated!";
});

document.getElementById("reset").addEventListener("click", () => {
  count = 0;
  updateDisplay();
  status.textContent = "Counter reset!";
});

updateDisplay();

// Register service worker for offline support
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js")
      .then(() => console.log("Service Worker registered"))
      .catch(error => console.error("SW error:", error));
  });
}
