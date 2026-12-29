// Arduino serial link. Protocol: "<cmd> <channel> <value>\n" -> "Done: <same line>"
// Motors come from the /motors page (see motors.js). Serial settings from robot.json.
const fs = require("node:fs");
const path = require("node:path");
const motors = require("./motors");

const CONFIG = path.join(__dirname, "..", "config", "robot.json");
const GAP_MS = 30; // small stagger so servos don't all start in the same instant
let SerialPort, ReadlineParser;
try {
  ({ SerialPort, ReadlineParser } = require("serialport"));
} catch {
  console.warn("serialport not installed: simulation only");
}

let port = null, ready = false, armed = false;
let queue = Promise.resolve(), generation = 0, lastError = "";
const waiters = new Set();
const lastSent = new Map(); // channel -> angle, so unchanged joints are skipped

function drop(message) {
  ready = false; armed = false; generation++; port = null;
  lastSent.clear();
  lastError = message;
}

function connect() {
  if (!SerialPort || port) return;
  let serial;
  try { serial = JSON.parse(fs.readFileSync(CONFIG, "utf8")).serial; }
  catch (e) { lastError = e.message; return; }
  const p = new SerialPort({
    path: process.env.SERIAL_PORT || serial.port, baudRate: serial.baud, autoOpen: false,
  });
  port = p;
  p.pipe(new ReadlineParser({ delimiter: "\n" }))
    .on("data", (raw) => waiters.forEach((w) => w(raw.trim())));
  p.on("close", () => drop("Arduino unplugged"));
  p.on("error", (e) => { lastError = e.message; });
  p.open((error) => {
    if (error) return drop(error.message);
    // Opening the port resets an Uno; wait for it to boot.
    setTimeout(() => { if (port === p) { ready = true; lastError = ""; } }, 2500);
  });
}
connect();
setInterval(connect, 3000).unref();

function transmit(line) {
  return new Promise((resolve, reject) => {
    if (!ready) return reject(new Error("Arduino is not connected"));
    const finish = (error) => {
      clearTimeout(timer); waiters.delete(listen);
      error ? reject(new Error(error)) : resolve();
    };
    const listen = (reply) => { if (reply === `Done: ${line}`) finish(); };
    const timer = setTimeout(() => finish(`No reply to "${line}"`), 1500);
    waiters.add(listen);
    port.write(`${line}\n`, (e) => e && finish(e.message));
  });
}

// Motion commands run one at a time. halt() cancels anything still waiting.
function send(commands) {
  const mine = generation;
  const job = queue.then(async () => {
    for (const { line, done } of commands) {
      if (mine !== generation || !armed) throw new Error("Motion cancelled");
      await transmit(line);
      if (mine === generation) done?.();
      await new Promise((r) => setTimeout(r, GAP_MS));
    }
  });
  queue = job.catch(() => {});
  return job;
}

const status = () => ({ connected: ready, armed, error: lastError });

function find(id, type) {
  const m = motors.load().find((x) => x.id === id);
  if (!m || (type && m.type !== type)) throw new Error("Unknown motor");
  return m;
}

// Stop all movement now. Jumps the queue. Servos keep holding.
async function halt() {
  generation++;
  lastSent.clear();
  if (ready) await transmit("X 0 0");
}

async function setArmed(value) {
  if (value === true) {
    if (!ready) throw new Error("Arduino is not connected");
    armed = true;
  } else {
    armed = false;
    await halt();
  }
}

async function move(targets) {
  if (!armed) throw new Error("Motors are disabled");
  const commands = [];
  for (const m of motors.load()) {
    const value = targets?.[m.id];
    if (m.type !== "positional" || !Number.isFinite(value)) continue;
    const angle = Math.round(Math.min(m.max, Math.max(m.min, value)));
    if (lastSent.get(m.channel) === angle) continue;
    commands.push({ line: `A ${m.channel} ${angle}`, done: () => lastSent.set(m.channel, angle) });
  }
  await send(commands);
}

async function jog(id, direction) {
  if (!armed) throw new Error("Motors are disabled");
  if (![1, -1].includes(direction)) throw new Error("Invalid jog");
  const m = find(id, "continuous");
  await send([{ line: `J ${m.channel} ${m.speed * direction}` }]);
}

// Switch channels off so those servos go limp.
async function release(channels) {
  for (const channel of channels) {
    lastSent.delete(channel);
    if (ready) await transmit(`O ${channel} 0`);
  }
}
const off = (id) => release([find(id).channel]);

module.exports = { status, setArmed, move, jog, off, halt, release };
