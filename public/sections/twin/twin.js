/* Configuration-driven, SVG-only digital twin.
   This is a schematic of commanded positions, not sensor feedback.
   No hardware requests originate here. */
import { $ } from "../../shared/dom.js";
import { state, on, TWIN_ROLES } from "../../shared/store.js";

const SVG = "http://www.w3.org/2000/svg";
const SHOULDER = { x: 250, y: 290 };
const RAD = Math.PI / 180;
const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
const PITCH = [
  { role: "Shoulder", length: 110, radius: 11, angle: (v) => v - 90 },
  { role: "Elbow", length: 92, radius: 9, angle: (v) => 180 - v },
  { role: "Wrist pitch", length: 16, radius: 7, angle: (v) => v - 90 }
];

let roles = new Map(), shown = {}, frame = null, lastTime = null;
let links = [], gripper = null, cards = new Map();
let activeId = null, mode = "Running", loaded = false;

const angle = (motor, values) => motor.type === "positional"
  ? (Number.isFinite(values[motor.id]) ? values[motor.id] : motor.home)
  : null;
const goals = (values = state.angles) => Object.fromEntries(
  state.joints.filter((m) => m.type === "positional").map((m) => [m.id, angle(m, values)])
);
const advance = (p, radians, length) => ({
  x: p.x + Math.sin(radians) * length,
  y: p.y - Math.cos(radians) * length
});

function geometry(values) {
  let point = SHOULDER, heading = 0;
  const segments = [];
  for (const spec of PITCH) {
    const motor = roles.get(spec.role);
    if (!motor) continue;
    const command = angle(motor, values);
    // A continuous joint has no known angle. Use an unrotated mounting
    // reference for the schematic, not a fabricated servo position.
    if (command !== null) heading += spec.angle(command) * RAD;
    const end = advance(point, heading, spec.length);
    segments.push({ start: point, end });
    point = end;
  }
  const hand = roles.get("Gripper");
  const handLength = roles.has("Wrist pitch") ? 24 : 40;
  const tip = hand ? advance(point, heading, handLength) : point;
  return { segments, point, heading, handLength, tip };
}

function svg(tag, attrs = {}) {
  const el = document.createElementNS(SVG, tag);
  for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, value);
  return el;
}
function setLine(el, a, b) {
  for (const [key, value] of Object.entries({ x1: a.x, y1: a.y, x2: b.x, y2: b.y }))
    el.setAttribute(key, value.toFixed(1));
}
function setCircle(el, p) {
  el.setAttribute("cx", p.x.toFixed(1));
  el.setAttribute("cy", p.y.toFixed(1));
}
function motorGroup(motor) {
  const g = svg("g", { "data-motor-id": motor.id, "data-continuous": String(motor.type === "continuous") });
  const title = svg("title");
  title.textContent = motor.type === "continuous"
    ? `${motor.name} (CH ${motor.channel}): angle unknown`
    : `${motor.name} (CH ${motor.channel})`;
  g.append(title);
  return g;
}

function rebuild() {
  cancelFrame();
  roles = new Map(state.joints.filter((m) => m.role).map((m) => [m.role, m]));
  activeId = null;
  const armLinks = $("armLinks"), armJoints = $("armJoints"), armHand = $("armHand");
  armLinks.replaceChildren(); armJoints.replaceChildren(); armHand.replaceChildren();
  links = [];
  for (const spec of PITCH) {
    const motor = roles.get(spec.role);
    if (!motor) continue;
    const group = motorGroup(motor);
    const body = svg("line", { class: "link-body" });
    const hl = svg("line", { class: "link-hl" });
    group.append(body, hl);
    armLinks.append(group);
    const marker = motorGroup(motor);
    const joint = svg("circle", { class: "joint", r: spec.radius });
    const core = svg("circle", { class: "joint-core", r: spec.radius / 3 });
    marker.append(joint, core);
    armJoints.append(marker);
    links.push({ body, hl, joint, core });
  }

  gripper = null;
  const hand = roles.get("Gripper");
  if (hand) {
    const group = motorGroup(hand);
    const palm = svg("line", { class: "palm" });
    const a = svg("line", { class: "finger" });
    const b = svg("line", { class: "finger" });
    group.append(palm, a, b);
    armHand.append(group);
    gripper = { motor: hand, palm, a, b };
  }
  for (const [role, id] of [["Base rotation", "dialBase"], ["Wrist roll", "dialRoll"]]) {
    const motor = roles.get(role), dial = $(id);
    dial.hidden = !motor;
    if (motor) dial.dataset.motorId = motor.id;
    else delete dial.dataset.motorId;
    // A 360° servo cannot display an absolute angle.
    if (motor) {
      const continuous = motor.type === "continuous";
      dial.querySelector(role === "Base rotation" ? "#baseNeedle" : "#rollBar").toggleAttribute("hidden", continuous);
      if (role === "Base rotation") dial.querySelector(".dial-range").toggleAttribute("hidden", continuous);
    }
  }
  $("baseReticule").toggleAttribute("hidden", !roles.has("Base rotation"));
  $("retMarker").toggleAttribute("hidden", roles.get("Base rotation")?.type !== "positional");
  const hasDials = roles.has("Base rotation") || roles.has("Wrist roll");
  $("twinInstruments").hidden = !hasDials;
  $("twinInstruments").parentElement.classList.toggle("no-instruments", !hasDials);

  const reach = PITCH.reduce((sum, spec) => sum + (roles.has(spec.role) ? spec.length : 0), 0)
    + (gripper ? (roles.has("Wrist pitch") ? 24 : 40) : 0);
  $("reachArc").setAttribute("d", reach
    ? `M ${SHOULDER.x - reach} ${SHOULDER.y} A ${reach} ${reach} 0 0 1 ${SHOULDER.x + reach} ${SHOULDER.y}` : "");

  cards = new Map();
  $("twinMotors").replaceChildren(...state.joints.map((motor) => {
    const card = document.createElement("div");
    card.className = "twin-motor";
    card.dataset.motorId = motor.id;
    const name = document.createElement("strong");
    name.textContent = motor.name;
    const detail = document.createElement("small");
    detail.textContent = `CH ${motor.channel} · ${motor.model} · ${motor.type === "positional" ? "180°" : "360°"}`;
    const value = document.createElement("b");
    const role = document.createElement("small");
    role.textContent = motor.role || "Unassigned · not on arm";
    card.append(name, detail, value, role);
    cards.set(motor.id, value);
    return card;
  }));
  const count = state.joints.length;
  const unmapped = count - roles.size;
  $("twinConfigNote").textContent = count === 0
    ? "No motors configured. Add motors and assign arm roles on the Motors page."
    : `${roles.size} mapped / ${count} configured${unmapped ? " · unassigned motors listed only" : ""}. ${state.joints.some(m => m.role && m.type === "continuous") ? "Illustrative geometry; 360° axes have unknown angles." : "Illustrative geometry, not to scale."}`;
  shown = goals(mode === "Stopped" ? state.applied : state.angles);
  render(); updateReadouts(); updateHighlight();
}

function render() {
  const current = geometry(shown);
  current.segments.forEach(({ start, end }, i) => {
    const link = links[i];
    setLine(link.body, start, end); setLine(link.hl, start, end);
    setCircle(link.joint, start); setCircle(link.core, start);
  });
  if (gripper) {
    const { point, heading, handLength } = current;
    const palmEnd = advance(point, heading, handLength * .35);
    setLine(gripper.palm, point, palmEnd);
    const opening = angle(gripper.motor, shown);
    const spread = (opening === null ? 17 : 4 + opening / 180 * 26) * RAD;
    const side = { x: Math.cos(heading), y: Math.sin(heading) };
    for (const [finger, sign] of [[gripper.a, 1], [gripper.b, -1]]) {
      const root = { x: palmEnd.x + side.x * sign * 4, y: palmEnd.y + side.y * sign * 4 };
      setLine(finger, root, advance(root, heading + sign * spread, handLength * .65));
    }
  }
  const base = roles.get("Base rotation");
  if (base?.type === "positional") {
    const a = angle(base, shown) - 90;
    const needle = $("baseNeedle");
    setLine(needle, { x: 60, y: 64 }, advance({ x: 60, y: 64 }, a * RAD, 40));
    $("retMarker").setAttribute("transform", `rotate(${a})`);
  }
  const roll = roles.get("Wrist roll");
  if (roll?.type === "positional")
    $("rollBar").setAttribute("transform", `rotate(${angle(roll, shown) - 90} 60 60)`);
  const ghost = geometry(state.applied);
  $("ghostLine").setAttribute("points", [SHOULDER, ...ghost.segments.map(s => s.end), ghost.tip]
    .map(p => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" "));
  // Side-view ghost only depicts the pitch/gripper chain, not base/roll.
  const pitchPending = PITCH.some(s => {
    const m = roles.get(s.role);
    return m?.type === "positional" && state.angles[m.id] !== state.applied[m.id];
  });
  $("ghostLine").classList.toggle("on", pitchPending);
}

function updateReadouts() {
  for (const [role, id] of [["Base rotation", "readJ1"], ["Wrist roll", "readJ6"]]) {
    const m = roles.get(role);
    $(id).textContent = !m ? "—" : m.type === "continuous" ? "Angle unknown" : `${Math.round(angle(m, shown))}°`;
  }
  for (const m of state.joints) {
    const el = cards.get(m.id);
    if (el) el.textContent = m.type === "continuous"
      ? `Jog ${m.speed}% · angle unknown`
      : `${state.angles[m.id]}° target`;
  }
}
function updateHighlight() {
  $("stage").querySelectorAll("[data-motor-id]").forEach(el =>
    el.dataset.active = String(el.dataset.motorId === activeId));
}
function cancelFrame() {
  if (frame !== null) cancelAnimationFrame(frame);
  frame = null; lastTime = null;
}
function animate() {
  if (mode !== "Running") return;
  if (reduced.matches) {
    cancelFrame(); shown = goals(); render(); updateReadouts(); return;
  }
  if (frame !== null) return;
  const step = (now) => {
    const dt = lastTime === null ? 16 : Math.min(64, now - lastTime);
    lastTime = now;
    let moving = false;
    for (const [id, goal] of Object.entries(goals())) {
      const previous = shown[id] ?? goal;
      const diff = goal - previous;
      shown[id] = Math.abs(diff) < .08 ? goal : previous + diff * (1 - Math.exp(-dt / 100));
      moving ||= shown[id] !== goal;
    }
    render(); updateReadouts();
    if (moving && mode === "Running") frame = requestAnimationFrame(step);
    else { frame = null; lastTime = null; }
  };
  frame = requestAnimationFrame(step);
}

function setOperation(next) {
  mode = next;
  const buttons = { Running: "startBtn", Paused: "pauseBtn", Stopped: "stopBtn" };
  for (const [name, id] of Object.entries(buttons))
    $(id).setAttribute("aria-pressed", String(name === next));
  $("operationStatus").textContent = next === "Running" ? "Preview follows joint controls."
    : next === "Paused" ? "Preview paused. Hardware controls are unaffected."
    : "Preview reset to applied targets. Hardware controls are unaffected.";
  document.body.dataset.mode = next.toLowerCase();
  if (next === "Running") animate();
  else {
    cancelFrame();
    if (next === "Stopped") { shown = goals(state.applied); render(); updateReadouts(); }
  }
}

export function initTwin() {
  on("joints", () => { loaded = true; rebuild(); });
  on("angles", () => { if (loaded) { updateReadouts(); animate(); } });
  on("applied", () => { if (loaded) render(); });
  on("joint:active", index => {
    activeId = roles.get(TWIN_ROLES[index])?.id ?? null;
    updateHighlight();
  });
  on("twin:snap", () => {
    if (mode !== "Running") return;
    cancelFrame(); shown = goals(); render(); updateReadouts();
  });
  $("startBtn").addEventListener("click", () => setOperation("Running"));
  $("pauseBtn").addEventListener("click", () => setOperation("Paused"));
  $("stopBtn").addEventListener("click", () => setOperation("Stopped"));
  setOperation("Running");
}
