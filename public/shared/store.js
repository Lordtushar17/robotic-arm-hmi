/* =========================================================
   Shared state + tiny event bus. Values are keyed by motor id.

     state.joints    motor setup from the Motors page
     state.angles    what the sliders show right now
     state.applied   last angles confirmed with "Apply"

   Events: joints, angles, applied, message, joint:active, twin:snap
   ========================================================= */

export const state = { joints: [], angles: {}, applied: {} };

const handlers = new Map();

export function on(name, fn) {
  if (!handlers.has(name)) handlers.set(name, new Set());
  handlers.get(name).add(fn);
}

export function emit(name, detail) {
  handlers.get(name)?.forEach((fn) => fn(detail));
}

export const positional = () => state.joints.filter((j) => j.type === "positional");
export const isPending = () => positional().some((j) => state.angles[j.id] !== state.applied[j.id]);

const clamp = (j, v) => Math.min(j.max, Math.max(j.min, Math.round(v)));

export function setJoints(list) {
  state.joints = list;
  for (const store of [state.angles, state.applied])
    for (const j of positional()) store[j.id] = clamp(j, store[j.id] ?? j.home);
  emit("joints");
  emit("angles");
  emit("applied");
}

export function setAngles(values) {
  for (const j of positional())
    if (Number.isFinite(values[j.id])) state.angles[j.id] = clamp(j, values[j.id]);
  emit("angles");
}
export const setAngle = (id, value) => setAngles({ [id]: value });
export const homeAngles = () => setAngles(Object.fromEntries(positional().map((j) => [j.id, j.home])));

// With an id, only that motor is marked as applied.
export function applyAngles(id) {
  if (id) state.applied[id] = state.angles[id];
  else state.applied = { ...state.angles };
  emit("applied");
}

// The current twin draws these six roles. A missing role stays at 90.
export const TWIN_ROLES = ["Base rotation", "Shoulder", "Elbow", "Wrist pitch", "Gripper", "Wrist roll"];
export const twinPose = (values) => TWIN_ROLES.map((role) => {
  const joint = state.joints.find((j) => j.role === role);
  return values[joint?.id] ?? 90;
});

export const say = (text) => emit("message", text);
