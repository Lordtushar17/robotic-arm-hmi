/* =========================================================
   App layout. Call mountLayout() once on every page.
   It adds the status bar, side menu and event bar around
   the page's <main>, and marks the current menu item.
   ========================================================= */

import { $ } from "../shared/dom.js";
import { on } from "../shared/store.js";
import { apiRequest } from "../shared/api.js";

const startedAt = performance.now();
let lastSyncAt = null;

export async function mountLayout() {
  const response = await fetch("/layout/layout.html", { cache: "no-store" });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);

  const template = document.createElement("template");
  template.innerHTML = await response.text();
  const parts = template.content;
  const main = document.querySelector("main");

  main.before(parts.querySelector(".status-rail"), parts.querySelector(".drawer"));
  main.after(parts.querySelector(".event-rail"));

  initMenu();
  initTheme();
  initBars();
}

function initMenu() {
  const drawer = $("drawer");
  $("menuBtn").addEventListener("click", () => drawer.showModal());
  $("drawerClose").addEventListener("click", () => drawer.close());

  // A click on the dimmed backdrop lands on the dialog itself, outside its box.
  drawer.addEventListener("click", (e) => {
    if (e.target === drawer && e.clientX > drawer.getBoundingClientRect().right) drawer.close();
  });

  drawer.querySelector(`[data-nav="${document.body.dataset.page}"]`)
    ?.setAttribute("aria-current", "page");
}

function initTheme() {
  const button = $("themeToggle");
  const paint = () => {
    const dark = document.documentElement.dataset.theme === "dark";
    button.textContent = dark ? "Switch to light theme" : "Switch to dark theme";
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.content = dark ? "#0a0e13" : "#edf1f5";
  };

  button.addEventListener("click", () => {
    const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    try { localStorage.setItem("robotic-arm-theme", next); } catch {}
    paint();
  });
  paint();
}

function initBars() {
  $("railHost").textContent = location.hostname || "local";

  on("message", appendEvent);

  paintTimes();
  setInterval(paintTimes, 1000);
  checkServer();
  setInterval(checkServer, 5000);

  // Pointer position drives the background dot grid.
  let frame = null;
  window.addEventListener("pointermove", (e) => {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      document.documentElement.style.setProperty("--mouse-x", `${e.clientX}px`);
      document.documentElement.style.setProperty("--mouse-y", `${e.clientY}px`);
      frame = null;
    });
  });
}

async function checkServer() {
  try {
    await apiRequest("/api/status");
    lastSyncAt = Date.now();
    $("railLed").dataset.state = "online";
  } catch {
    $("railLed").dataset.state = "offline";
  }
}

const pad = (n) => String(n).padStart(2, "0");
const clock = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;

function paintTimes() {
  const up = Math.floor((performance.now() - startedAt) / 1000);
  $("railClock").textContent = clock(new Date());
  $("railUptime").textContent = `${pad(Math.floor(up / 3600))}:${pad(Math.floor(up / 60) % 60)}:${pad(up % 60)}`;
  if (lastSyncAt) $("railSync").textContent = `${Math.round((Date.now() - lastSyncAt) / 1000)}s ago`;
}

function appendEvent(text) {
  if (!text) return;
  const row = document.createElement("span");
  row.className = "event-item";
  const time = document.createElement("strong");
  time.textContent = `${clock(new Date())} `;
  row.append(time, String(text));
  $("eventTicker").replaceChildren(row);
}
