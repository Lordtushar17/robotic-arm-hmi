import { mountLayout } from "../layout/layout.js";
import { $ } from "../shared/dom.js";
import { apiRequest } from "../shared/api.js";
import { say } from "../shared/store.js";

const LIBRARY = [
  { model: "MG996R", note: "Large, about 10 kg·cm" },
  { model: "MG90S", note: "Micro, about 2 kg·cm" },
  { model: "Custom", note: "Any other servo" }
];
const ROLES = ["", "Base rotation", "Shoulder", "Elbow", "Wrist pitch", "Wrist roll", "Gripper"];

let motors = [];
let saved = "[]";
let selected = null;   // id of the motor being edited
let picked = null;     // { model } or { id }, waiting for a channel tap
let loaded = false;

const byId = (id) => motors.find((m) => m.id === id);
const at = (channel) => motors.find((m) => m.channel === channel);
const notice = (text) => { $("notice").textContent = text; };

function place(item, channel) {
  const there = at(channel);
  if (item.id) {                       // move, swapping if the channel is taken
    const motor = byId(item.id);
    if (!motor) return;
    if (there) there.channel = motor.channel;
    motor.channel = channel;
    selected = motor.id;
  } else {
    if (there) return notice(`Channel ${channel} already has ${there.name}. Move or remove it first.`);
    const motor = {
      id: `m${Date.now().toString(36)}`, name: `${item.model} on ${channel}`,
      model: item.model, type: "positional", channel, role: "", min: 0, max: 180, home: 90
    };
    motors.push(motor);
    selected = motor.id;
  }
  picked = null;
  notice("");
  render();
}

function draggable(element, item) {
  element.draggable = true;
  element.addEventListener("dragstart", (e) => e.dataTransfer.setData("text/plain", JSON.stringify(item)));
}

function renderLibrary() {
  $("library").replaceChildren(...LIBRARY.map(({ model, note }) => {
    const card = document.createElement("button");
    card.type = "button";
    card.className = "servo";
    card.setAttribute("aria-pressed", picked?.model === model);
    const title = document.createElement("strong");
    title.textContent = model;
    const sub = document.createElement("span");
    sub.textContent = note;
    card.append(title, sub);
    draggable(card, { model });
    card.addEventListener("click", () => {
      picked = picked?.model === model ? null : { model };
      notice(picked ? `Now tap a free channel for the ${model}.` : "");
      renderLibrary();
    });
    return card;
  }));
}

function renderBoard() {
  $("slots").replaceChildren(...Array.from({ length: 16 }, (_, channel) => {
    const motor = at(channel);
    const item = document.createElement("li");
    const slot = document.createElement("button");
    slot.type = "button";
    slot.className = `slot${motor ? " filled" : ""}${motor && motor.id === selected ? " selected" : ""}`;
    const number = document.createElement("b");
    number.textContent = channel;
    const text = document.createElement("span");
    if (motor) {
      const name = document.createElement("strong");
      name.textContent = motor.name;
      const info = document.createElement("small");
      info.textContent = `${motor.model}, ${motor.type === "positional" ? "180°" : "360°"}`;
      text.append(name, info);
      draggable(slot, { id: motor.id });
    } else text.textContent = "Empty";
    slot.append(number, text);

    slot.addEventListener("click", () => {
      if (picked) return place(picked, channel);
      selected = motor?.id ?? null;
      render();
    });
    slot.addEventListener("dragover", (e) => { e.preventDefault(); slot.classList.add("over"); });
    slot.addEventListener("dragleave", () => slot.classList.remove("over"));
    slot.addEventListener("drop", (e) => {
      e.preventDefault();
      slot.classList.remove("over");
      try { place(JSON.parse(e.dataTransfer.getData("text/plain")), channel); } catch {}
    });
    item.append(slot);
    return item;
  }));
}

function renderEditor() {
  const motor = byId(selected);
  $("fields").hidden = !motor;
  $("editEmpty").hidden = !!motor;
  if (!motor) return;
  $("fName").value = motor.name;
  $("fModel").value = motor.model;
  $("fChannel").replaceChildren(...Array.from({ length: 16 }, (_, c) =>
    new Option(at(c) && c !== motor.channel ? `${c} (swap with ${at(c).name})` : c, c)));
  $("fChannel").value = motor.channel;
  $("fRole").replaceChildren(...ROLES.map((r) => new Option(r || "None (extra motor)", r)));
  $("fRole").value = motor.role;
  document.querySelector(`input[name="type"][value="${motor.type}"]`).checked = true;
  for (const [id, key] of [["fMin", "min"], ["fMax", "max"], ["fHome", "home"], ["fSpeed", "speed"]])
    $(id).value = motor[key] ?? "";
  document.querySelectorAll("[data-for]").forEach((el) => { el.hidden = el.dataset.for !== motor.type; });
}

function renderActions() {
  const dirty = loaded && JSON.stringify(motors) !== saved;
  $("dirty").hidden = !dirty;
  $("saveBtn").disabled = !dirty;
  $("discardBtn").disabled = !dirty;
}

function render() {
  renderLibrary();
  renderBoard();
  renderEditor();
  renderActions();
}

function bindEditor() {
  const edit = (id, apply) => $(id).addEventListener("change", (e) => {
    const motor = byId(selected);
    if (!motor) return;
    apply(motor, e.target.value);
    render();
  });
  edit("fName", (m, v) => { m.name = v.trim() || m.name; });
  edit("fModel", (m, v) => { m.model = v; });
  edit("fRole", (m, v) => { m.role = v; });
  edit("fMin", (m, v) => { m.min = Number(v); });
  edit("fMax", (m, v) => { m.max = Number(v); });
  edit("fHome", (m, v) => { m.home = Number(v); });
  edit("fSpeed", (m, v) => { m.speed = Number(v); });
  $("fChannel").addEventListener("change", (e) => place({ id: selected }, Number(e.target.value)));

  document.querySelectorAll('input[name="type"]').forEach((radio) => radio.addEventListener("change", () => {
    const motor = byId(selected);
    motor.type = radio.value;
    if (motor.type === "positional") {
      motor.min ??= 0; motor.max ??= 180; motor.home ??= 90;
    } else motor.speed ??= 30;
    render();
  }));

  $("removeBtn").addEventListener("click", () => {
    motors = motors.filter((m) => m.id !== selected);
    selected = null;
    render();
  });
}

async function load() {
  ({ motors } = await apiRequest("/api/motors"));
  saved = JSON.stringify(motors);
  loaded = true;
  selected = null;
  picked = null;
  notice("");
  render();
}

async function save() {
  try {
    ({ motors } = await apiRequest("/api/motors", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ motors })
    }));
    saved = JSON.stringify(motors);
    notice("Setup saved.");
    say("Motor setup saved.");
    render();
  } catch (error) {
    notice(`Not saved. ${error.message}`);
  }
}

async function start() {
  await mountLayout().catch((error) => console.error("Layout failed to load:", error));
  bindEditor();
  $("saveBtn").addEventListener("click", save);
  $("discardBtn").addEventListener("click", () => load().catch((e) => notice(e.message)));
  window.addEventListener("beforeunload", (e) => {
    if (loaded && JSON.stringify(motors) !== saved) e.preventDefault();
  });
  render();
  await load().catch((error) => notice(`Could not load the setup. ${error.message}`));
}

start();
