// Motor setup saved from the /motors page (config/motors.json).
const fs = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");

const FILE = path.join(__dirname, "..", "config", "motors.json");
const OLD = path.join(__dirname, "..", "config", "robot.json");

const MODELS = ["MG996R", "MG90S", "Custom"];
const TYPES = ["positional", "continuous"]; // 180° and 360°
const ROLES = ["", "Base rotation", "Shoulder", "Elbow", "Wrist pitch", "Wrist roll", "Gripper"];

function validate(list) {
  if (!Array.isArray(list) || list.length > 16) throw new Error("Up to 16 motors allowed");
  const channels = new Set();
  const roles = new Set();
  return list.map((m) => {
    const name = String(m?.name ?? "").trim();
    if (!name || name.length > 30) throw new Error("Each motor needs a name of 1 to 30 characters");
    if (!Number.isInteger(m.channel) || m.channel < 0 || m.channel > 15 || channels.has(m.channel))
      throw new Error(`${name}: channel is invalid or already used`);
    channels.add(m.channel);
    if (!MODELS.includes(m.model)) throw new Error(`${name}: unknown model`);
    if (!TYPES.includes(m.type)) throw new Error(`${name}: choose 180° or 360°`);
    if (!ROLES.includes(m.role)) throw new Error(`${name}: unknown arm role`);
    if (m.role && roles.has(m.role)) throw new Error(`Two motors have the role "${m.role}"`);
    roles.add(m.role);

    const clean = {
      id: typeof m.id === "string" && m.id ? m.id.slice(0, 40) : randomUUID(),
      name, model: m.model, type: m.type, channel: m.channel, role: m.role
    };
    if (m.type === "positional") {
      const { min, max, home } = m;
      if (![min, max, home].every(Number.isInteger) || min < 0 || max > 180 || min >= max || home < min || home > max)
        throw new Error(`${name}: need 0 ≤ min ≤ home ≤ max ≤ 180, with min below max`);
      Object.assign(clean, { min, max, home });
    } else {
      if (!Number.isInteger(m.speed) || m.speed < 1 || m.speed > 100)
        throw new Error(`${name}: speed must be 1 to 100`);
      clean.speed = m.speed;
    }
    return clean;
  });
}

// Until something is saved, start from the joints in robot.json.
function load() {
  if (fs.existsSync(FILE)) return JSON.parse(fs.readFileSync(FILE, "utf8"));
  const small = new Set([2, 4, 5]);
  return JSON.parse(fs.readFileSync(OLD, "utf8")).joints.map((j, i) => ({
    id: `j${i}`, name: j.name, channel: j.channel, type: j.type,
    model: small.has(j.channel) ? "MG90S" : "MG996R",
    role: ROLES.includes(j.name) ? j.name : "",
    ...(j.type === "positional"
      ? { min: j.min, max: j.max, home: Math.round((j.min + j.max) / 2) }
      : { speed: j.speed })
  }));
}

function save(list) {
  const clean = validate(list);
  fs.writeFileSync(`${FILE}.tmp`, JSON.stringify(clean, null, 2));
  fs.renameSync(`${FILE}.tmp`, FILE);
  return clean;
}

module.exports = { load, save };
