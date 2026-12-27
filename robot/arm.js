// Config + Arduino serial link. Protocol: "<channel> <value>\n" -> "Done: <channel> <value>"
const fs = require("node:fs");
const path = require("node:path");

const CONFIG = path.join(__dirname, "..", "config", "robot.json");
let SerialPort, ReadlineParser;
try {
  ({ SerialPort, ReadlineParser } = require("serialport"));
} catch {
  console.warn("serialport not installed: simulation only");
}

let port = null, ready = false, armed = false, waiter = null;
let queue = Promise.resolve(), generation = 0, lastError = "";

// Read on every use, so edits to robot.json apply without a restart.
function config() {
  const c = JSON.parse(fs.readFileSync(CONFIG, "utf8"));
  const used = new Set();
  if (c.joints?.length !== 6) throw new Error("robot.json needs exactly 6 joints");
  for (const j of c.joints) {
    if (!Number.isInteger(j.channel) || j.channel < 0 || j.channel > 15 || used.has(j.channel))
      throw new Error(`Bad or repeated channel: ${j.name}`);
    used.add(j.channel);
    if (!["positional", "continuous"].includes(j.type)) throw new Error(`Bad type: ${j.name}`);
    if (j.type === "positional" && !(j.min >= 0 && j.max <= 180 && j.min < j.max))
      throw new Error(`Bad min/max: ${j.name}`);
    if (j.type === "continuous" && !(j.speed >= 1 && j.speed <= 100))
      throw new Error(`Bad speed: ${j.name}`);
  }
  return c;
}

function drop(message) {
  ready = false; armed = false; generation++; port = null;
  lastError = message;
}

function connect() {
  if (!SerialPort || port) return;
  let serial;
  try { serial = config().serial; } catch (e) { lastError = e.message; return; }
  const p = new SerialPort({
    path: process.env.SERIAL_PORT || serial.port, baudRate: serial.baud, autoOpen: false,
  });
  port = p;
  p.pipe(new ReadlineParser({ delimiter: "\n" })).on("data", (raw) => waiter?.(raw.trim()));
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
    const finish = (error) => {
      clearTimeout(timer); waiter = null;
      error ? reject(new Error(error)) : resolve();
    };
    const timer = setTimeout(() => finish("Arduino did not reply"), 3000);
    waiter = (reply) => {
      if (reply === `Done: ${line}`) finish();
      else if (/^(No servo|Type two)/.test(reply)) finish(`Arduino rejected "${line}": ${reply}`);
    };
    port.write(`${line}\n`, (e) => e && finish(e.message));
  });
}

// One command at a time, with a gap so all servos don't start together.
function send(lines) {
  const mine = generation;
  const job = queue.then(async () => {
    for (const line of lines) {
      if (mine !== generation || !armed || !ready) throw new Error("Motion cancelled");
      await transmit(line);
      await new Promise((r) => setTimeout(r, 250));
    }
  });
  queue = job.catch(() => {});
  return job;
}

const status = () => ({ connected: ready, armed, error: lastError, joints: config().joints });

function setArmed(value) {
  if (value && !ready) throw new Error("Arduino is not connected");
  armed = value === true;
  if (!armed) generation++; // cancels queued commands
}

async function move(angles) {
  if (!armed) throw new Error("Motors are disabled");
  if (!Array.isArray(angles) || angles.length !== 6 || !angles.every(Number.isFinite))
    throw new Error("Six angles required");
  const lines = [];
  config().joints.forEach((j, i) => {
    if (j.type !== "positional") return;
    const angle = Math.round(Math.min(j.max, Math.max(j.min, angles[i])));
    lines.push(`A ${j.channel} ${angle}`);
  });
  await send(lines);
}

async function jog(index, direction) {
  if (!armed) throw new Error("Motors are disabled");
  const j = config().joints[index];
  if (j?.type !== "continuous" || ![1, -1].includes(direction)) throw new Error("Invalid jog");
  await send([`J ${j.channel} ${Math.round(j.speed) * direction}`]);
}

module.exports = { status, setArmed, move, jog };