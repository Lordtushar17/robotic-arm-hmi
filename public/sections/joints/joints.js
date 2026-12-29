/* =========================================================
   Joint control. One row per motor from the Motors page.
   180°: slider, step buttons, typed angle. 360°: hold to jog.
   Moves the physical arm only while motors are enabled.
   ========================================================= */

import { $ } from "../../shared/dom.js";
import { apiRequest } from "../../shared/api.js";
import {
  state, on, emit, setJoints, setAngle, homeAngles, applyAngles, say, isPending, TWIN_ROLES
} from "../../shared/store.js";

const rows = new Map();
let armed = false, live = false, step = 5;
let sending = false, waiting = {}, setup = "";

const post = (url, body = {}) => apiRequest(url, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body)
});

async function command(action, body, success) {
  try {
    await post(`/api/robot/${action}`, body);
    if (success) say(success);
    return true;
  } catch (error) {
    say(error.message);
    return false;
  } finally {
    if (action !== "jog") refreshRobot();
  }
}

// One move request at a time. Angles changed meanwhile are sent next.
async function moveArm(targets) {
  if (!armed) return say("Simulation only: motors are disabled.");
  Object.assign(waiting, targets);
  if (sending) return;
  sending = true;
  while (Object.keys(waiting).length) {
    const next = waiting;
    waiting = {};
    if (!await command("move", { targets: next })) break;
  }
  sending = false;
}

// Apply and Home send every joint.
function apply() {
  applyAngles();
  moveArm(state.applied);
}

// Live sends only the joint you touched, so halted or switched-off joints stay put.
function change(id, value) {
  setAngle(id, value);
  if (!live) return say("Position changed. Press Apply positions to move.");
  applyAngles(id);
  moveArm({ [id]: state.applied[id] });
}

function halt() {
  waiting = {};
  command("halt", {}, "Halted. Real positions may differ from the screen.");
}

function make(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  if (tag === "button") el.type = "button";
  return el;
}

// Sends short jog pulses for as long as the button is held.
function holdToJog(button, id, direction) {
  let held = false, run = 0;
  const start = async () => {
    if (held) return;
    held = true;
    const mine = ++run;
    while (held && mine === run) {
      if (!await command("jog", { id, direction })) break;
      await new Promise((r) => setTimeout(r, 150));
    }
  };
  const stop = () => { held = false; };
  button.addEventListener("pointerdown", (e) => { button.setPointerCapture(e.pointerId); start(); });
  ["pointerup", "pointercancel", "lostpointercapture", "blur", "keyup"].forEach((n) => button.addEventListener(n, stop));
  button.addEventListener("keydown", (e) => {
    if (e.key === " " || e.key === "Enter") { e.preventDefault(); if (!e.repeat) start(); }
  });
  button.addEventListener("contextmenu", (e) => e.preventDefault());
}

function buildRow(joint) {
  const row = make("div", "joint-row");
  const name = make("span", "joint-name", "");
  name.append(make("span", "joint-id", `ch ${joint.channel}`), joint.name);
  const tools = make("div", "joint-tools");
  const ui = { row };

  if (joint.type === "positional") {
    const value = make("div", "joint-value");
    const minus = make("button", "step-btn", "−");
    const input = make("input", "angle-value");
    const plus = make("button", "step-btn", "+");
    Object.assign(input, { type: "number", min: joint.min, max: joint.max });
    input.setAttribute("aria-label", `${joint.name} angle`);
    minus.setAttribute("aria-label", `Step ${joint.name} down`);
    plus.setAttribute("aria-label", `Step ${joint.name} up`);
    value.append(minus, input, plus);

    const wrap = make("div", "slider-wrap");
    const slider = make("input");
    Object.assign(slider, { type: "range", min: joint.min, max: joint.max });
    slider.setAttribute("aria-label", `${joint.name} angle`);
    wrap.append(slider);

    const limits = make("div", "range-limits");
    limits.append(make("span", "", `${joint.min}°`), make("span", "", `${joint.max}°`));
    row.append(name, value, wrap, limits);

    slider.addEventListener("input", () => change(joint.id, Number(slider.value)));
    minus.addEventListener("click", () => change(joint.id, state.angles[joint.id] - step));
    plus.addEventListener("click", () => change(joint.id, state.angles[joint.id] + step));
    input.addEventListener("change", () => change(joint.id, Number(input.value)));
    Object.assign(ui, { slider, input });
  } else {
    row.append(name, make("span", "chip", "360°"));
    const jog = make("div", "joint-tools jog");
    [["◀ Hold", -1], ["Hold ▶", 1]].forEach(([text, direction]) => {
      const button = make("button", "btn", text);
      button.setAttribute("aria-label", `Jog ${joint.name} ${direction > 0 ? "forward" : "back"}`);
      holdToJog(button, joint.id, direction);
      jog.append(button);
    });
    tools.append(jog);
  }

  const off = make("button", "btn btn-quiet", "Off");
  off.setAttribute("aria-label", `Switch ${joint.name} off`);
  off.addEventListener("click", () => {
    if (confirm(`Switch off ${joint.name}? It goes limp and may drop.`)) {
      delete waiting[joint.id];
      command("off", { id: joint.id }, `${joint.name} is off.`);
    }
  });
  tools.append(off);
  row.append(tools);

  const role = TWIN_ROLES.indexOf(joint.role);
  const focus = () => emit("joint:active", role < 0 ? null : role);
  row.addEventListener("focusin", focus);
  row.addEventListener("pointerenter", focus);
  rows.set(joint.id, ui);
  return row;
}

function buildJoints() {
  rows.clear();
  $("jointControls").replaceChildren(...(state.joints.length
    ? state.joints.map(buildRow)
    : [make("p", "muted", "No motors yet. Add them on the Motors page.")]));
}

function sync() {
  rows.forEach((ui, id) => {
    if (!ui.slider) return;
    const value = state.angles[id];
    const { min, max } = ui.slider;
    ui.slider.value = value;
    ui.slider.style.setProperty("--pct", `${((value - min) / (max - min)) * 100}%`);
    if (document.activeElement !== ui.input) ui.input.value = value;
  });
  $("pendingChip").hidden = !isPending();
}

async function refreshRobot() {
  try {
    const [robot, { motors }] = await Promise.all([apiRequest("/api/robot"), apiRequest("/api/motors")]);
    armed = robot.armed;
    const next = JSON.stringify(motors);
    if (next !== setup) { setup = next; setJoints(motors); }
    $("armState").textContent = armed ? "Live hardware: the real arm will move."
      : robot.connected ? "Arduino connected. Motors disabled."
      : `Simulation. ${robot.error || "Arduino not connected."}`;
    $("armBtn").disabled = armed || !robot.connected;
    const mode = $("railMode");
    if (mode) mode.textContent = armed ? "HARDWARE" : "SIMULATION";
    if ($("safetyMode")) {
      $("safetyMode").textContent = armed ? "Motors enabled" : "Simulation";
      $("safetyText").textContent = armed ? "Commands move the real arm" : "No movement commands sent";
      $("safetyDot").className = `dot ${armed ? "dot-warn" : "dot-ok"}`;
    }
  } catch (error) {
    armed = false;
    $("armState").textContent = error.message;
  }
}

function choose(id, pick) {
  $(id).addEventListener("click", (e) => {
    const button = e.target.closest("button");
    if (!button) return;
    $(id).querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", String(b === button)));
    pick(button.dataset.value);
  });
}

export function initJoints() {
  on("joints", buildJoints);
  on("angles", sync);
  on("applied", sync);
  on("message", (text) => { $("controlMessage").textContent = text; });

  choose("stepChoice", (v) => { step = Number(v); });
  choose("modeChoice", (v) => {
    live = v === "live";
    say(live ? "Live: each change moves the arm." : "Apply: changes wait for the button.");
  });

  $("applyBtn").addEventListener("click", apply);
  $("homeBtn").addEventListener("click", () => { homeAngles(); apply(); });
  $("haltBtn").addEventListener("click", halt);
  $("armBtn").addEventListener("click", () => {
    if (confirm("Servos may jump to position. Is the area clear?"))
      command("arm", { armed: true }, "Motors enabled.");
  });
  $("disarmBtn").addEventListener("click", () => { waiting = {}; command("arm", { armed: false }, "Motors disabled."); });
  $("jointControls").addEventListener("pointerleave", () => emit("joint:active", null));

  refreshRobot();
  setInterval(refreshRobot, 3000);
}
