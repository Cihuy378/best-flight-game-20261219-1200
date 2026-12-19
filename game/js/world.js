// The Amber Courier archipelago: islands, a harbour town, one runway,
// a ring course, trees, clouds, boats and a lighthouse.
//
// World axes: +x is east, +z is north, +y is up. All units are metres.
// Heading 0 flies north (+z), heading 90 flies east (+x).

import { clamp, fbm, hash2, lerp, mulberry32 } from "./rng.js";

/** Sun direction (unit vector pointing *toward* the sun): low in the west-northwest. */
export const SUN_DIR = normalize([-0.78, 0.24, 0.42]);

export function normalize(v) {
  const len = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / len, v[1] / len, v[2] / len];
}

export function dot(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

export function cross(a, b) {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

/** Forward vector for a heading in radians (pitch applied separately). */
export function headingVector(headingRad) {
  return [Math.sin(headingRad), 0, Math.cos(headingRad)];
}

/** Right-wing vector for a heading in radians. */
export function rightVector(headingRad) {
  return [Math.cos(headingRad), 0, -Math.sin(headingRad)];
}

// ---------------------------------------------------------------- islands

// Each island is a soft radial hill; overlapping hills plus noise make
// the coastline. `peak` is the summit height in metres above the sea.
const ISLANDS = [
  // The home island: harbour town, runway, and a western summit.
  { x: -80, z: 520, radius: 1550, peak: 150 },
  { x: -760, z: 980, radius: 780, peak: 300 },
  { x: 520, z: 1180, radius: 900, peak: 120 },
  { x: -420, z: -520, radius: 820, peak: 90 },
  // Neighbours around the ring course.
  { x: 2250, z: 2650, radius: 1050, peak: 340 },
  { x: -2450, z: 2250, radius: 980, peak: 300 },
  { x: 2650, z: -1450, radius: 920, peak: 240 },
  { x: -2250, z: -1850, radius: 900, peak: 220 },
  { x: 250, z: 4750, radius: 1150, peak: 380 },
  { x: 3900, z: 900, radius: 800, peak: 200 },
  { x: -3950, z: 300, radius: 850, peak: 260 },
  { x: 900, z: -3300, radius: 950, peak: 210 },
  { x: -1500, z: -3600, radius: 800, peak: 180 },
  // Small islets for the eye to catch while banking.
  { x: 1350, z: -950, radius: 330, peak: 70 },
  { x: -1350, z: 650, radius: 300, peak: 85 },
  { x: 1550, z: 1550, radius: 360, peak: 95 },
  { x: -900, z: 3300, radius: 420, peak: 120 },
  { x: 3300, z: 3300, radius: 520, peak: 150 },
  { x: -3300, z: -900, radius: 460, peak: 110 },
];

// The airfield plateau: runway and town sit on flattened ground so the
// approach is fair and the buildings stand level.
export const AIRFIELD = {
  x: 250, // runway centreline, east offset
  z: 100, // runway centre, north offset
  length: 1020,
  width: 62,
  elevation: 14,
  headingDeg: 0, // runway 36 / 18, aligned north
};

const PLATEAU = { x0: -60, x1: 1080, z0: -620, z1: 860, feather: 420 };

function plateauWeight(x, z) {
  const dx = Math.max(PLATEAU.x0 - x, 0, x - PLATEAU.x1);
  const dz = Math.max(PLATEAU.z0 - z, 0, z - PLATEAU.z1);
  const outside = Math.hypot(dx, dz);
  const t = clamp(1 - outside / PLATEAU.feather, 0, 1);
  return t * t * (3 - 2 * t);
}

/** Raw island height before the airfield plateau is blended in. */
function islandHeight(x, z) {
  let height = -26; // seabed shelf
  for (const island of ISLANDS) {
    const dx = x - island.x;
    const dz = z - island.z;
    const dist = Math.hypot(dx, dz);
    if (dist > island.radius * 1.6) continue;
    const t = clamp(1 - dist / island.radius, 0, 1);
    // A raised-cosine dome gives beaches that shelve gently into hills.
    const dome = 0.5 - 0.5 * Math.cos(t * Math.PI);
    height = Math.max(height, -18 + dome * (island.peak + 18));
  }
  if (height > -6) {
    // Rolling detail, stronger inland so beaches stay smooth.
    const inland = clamp(height / 90, 0, 1);
    height += fbm(x, z) * 26 * inland;
    height += fbm(x * 2.7 + 400, z * 2.7 - 260) * 7 * inland;
  }
  return height;
}

/** Terrain height in metres; negative values are under the sea. */
export function terrainHeight(x, z) {
  const natural = islandHeight(x, z);
  const weight = plateauWeight(x, z);
  if (weight <= 0) return natural;
  // Inside the plateau, keep a whisper of the natural shape at the
  // edges (harbour side) but dead level on the strip itself.
  const level = AIRFIELD.elevation + clamp(natural, -4, 10) * 0.12;
  return lerp(natural, level, weight);
}

/** Surface normal estimate, used for slope shading and landing checks. */
export function terrainNormal(x, z) {
  const e = 14;
  const hx = terrainHeight(x + e, z) - terrainHeight(x - e, z);
  const hz = terrainHeight(x, z + e) - terrainHeight(x, z - e);
  return normalize([-hx / (2 * e), 1, -hz / (2 * e)]);
}

/** True when (x, z) is over the paved strip (with a small margin). */
export function overRunway(x, z, margin = 0) {
  return (
    Math.abs(x - AIRFIELD.x) <= AIRFIELD.width / 2 + margin &&
    Math.abs(z - AIRFIELD.z) <= AIRFIELD.length / 2 + margin
  );
}

// ---------------------------------------------------------------- the course

// Eight courier rings loop the home island, then the pilot turns south
// of the field and lands northbound on runway 36. `dirDeg` is the
// direction of travel through the ring.
export const RINGS = [
  { x: -200, y: 250, z: -1550, dirDeg: 8, radius: 46 },
  { x: 720, y: 330, z: -620, dirDeg: 42, radius: 44 },
  { x: 1520, y: 395, z: 720, dirDeg: 12, radius: 44 },
  { x: 950, y: 445, z: 1980, dirDeg: 318, radius: 46 },
  { x: -320, y: 470, z: 2650, dirDeg: 272, radius: 48 },
  { x: -1620, y: 415, z: 1750, dirDeg: 222, radius: 46 },
  { x: -1720, y: 345, z: 180, dirDeg: 178, radius: 44 },
  { x: -680, y: 275, z: -980, dirDeg: 128, radius: 46 },
];

export const START = { x: -260, y: 265, z: -2480, headingDeg: 6, speedKt: 132 };

// ---------------------------------------------------------------- the town

// Harbour town east of the runway: whitewashed blocks with terracotta
// roofs and lit windows, plus a church tower and a water tower so the
// pilot can recognise home from any bank angle.
function buildTown() {
  const rand = mulberry32(20261219);
  const buildings = [];
  const roofTones = ["#b3543a", "#c2603f", "#a34a36", "#cd7350"];
  const wallTones = ["#f2e4c8", "#ecd9b8", "#f6ecd6", "#e6d2ae", "#f0dfc2"];
  for (let row = 0; row < 7; row++) {
    for (let col = 0; col < 6; col++) {
      if (rand() < 0.16) continue; // little squares and gaps
      const x = 560 + col * 92 + (rand() - 0.5) * 34;
      const z = -260 + row * 118 + (rand() - 0.5) * 40;
      const w = 34 + rand() * 30;
      const d = 34 + rand() * 30;
      const h = 22 + rand() * 52 + (col === 2 ? 16 : 0);
      buildings.push({
        x, z, w, d, h,
        base: terrainHeight(x, z),
        wall: wallTones[Math.floor(rand() * wallTones.length)],
        roof: roofTones[Math.floor(rand() * roofTones.length)],
        seed: Math.floor(rand() * 1e9),
        tower: false,
      });
    }
  }
  // Church tower with a spire, the town's landmark.
  buildings.push({
    x: 742, z: 318, w: 30, d: 30, h: 118,
    base: terrainHeight(742, 318),
    wall: "#f6ecd6", roof: "#5d6f8e", seed: 777, tower: true,
  });
  // Harbour warehouses along the water on the east shore.
  for (let i = 0; i < 5; i++) {
    const x = 1130 + (rand() - 0.5) * 30;
    const z = -180 + i * 150;
    buildings.push({
      x, z, w: 58, d: 92, h: 20 + rand() * 8,
      base: Math.max(6, terrainHeight(x, z)),
      wall: "#d9c49c", roof: "#8a5a40", seed: 4000 + i, tower: false,
    });
  }
  return buildings;
}

export const TOWN = buildTown();

// ---------------------------------------------------------------- trees

// Pine forest scattered by rejection sampling: only where the ground
// is dry, not too steep, below the rocky line, and clear of the field.
function buildTrees() {
  const rand = mulberry32(918273);
  const trees = [];
  let attempts = 0;
  while (trees.length < 2400 && attempts < 26000) {
    attempts++;
    const island = ISLANDS[Math.floor(rand() * ISLANDS.length)];
    const angle = rand() * Math.PI * 2;
    const dist = Math.sqrt(rand()) * island.radius * 0.98;
    const x = island.x + Math.cos(angle) * dist;
    const z = island.z + Math.sin(angle) * dist;
    const h = terrainHeight(x, z);
    if (h < 4 || h > 210) continue;
    if (plateauWeight(x, z) > 0.55) continue;
    if (overRunway(x, z, 90)) continue;
    const slope = 1 - terrainNormal(x, z)[1];
    if (slope > 0.34) continue;
    trees.push({
      x, z, y: h,
      size: 13 + rand() * 17,
      tone: rand(),
      lean: (rand() - 0.5) * 0.08,
    });
  }
  return trees;
}

export const TREES = buildTrees();

// ---------------------------------------------------------------- sky & sea dressing

function buildClouds() {
  const rand = mulberry32(5551212);
  const clouds = [];
  for (let i = 0; i < 90; i++) {
    const angle = rand() * Math.PI * 2;
    const dist = 1400 + rand() * 7500;
    clouds.push({
      x: Math.cos(angle) * dist,
      z: Math.sin(angle) * dist,
      y: 560 + rand() * 520,
      size: 260 + rand() * 620,
      puffs: 4 + Math.floor(rand() * 5),
      seed: Math.floor(rand() * 1e9),
      drift: 2 + rand() * 4,
    });
  }
  return clouds;
}

export const CLOUDS = buildClouds();

// Sun glitter: fixed sparkle points on the water, brightened when the
// view direction lines up with the sun's reflection.
function buildGlitter() {
  const rand = mulberry32(31415926);
  const points = [];
  for (let i = 0; i < 900; i++) {
    const angle = rand() * Math.PI * 2;
    const dist = 260 + Math.pow(rand(), 0.7) * 5200;
    const x = Math.cos(angle) * dist;
    const z = Math.sin(angle) * dist;
    if (terrainHeight(x, z) > -2) continue;
    points.push({ x, z, phase: rand() * Math.PI * 2, len: 14 + rand() * 42 });
  }
  return points;
}

export const GLITTER = buildGlitter();

// Fishing boats with white sails, anchored off the harbour and islets.
export const BOATS = [
  { x: 1420, z: 240, headingDeg: 210, size: 26 },
  { x: 1560, z: -260, headingDeg: 160, size: 20 },
  { x: -1520, z: -420, headingDeg: 40, size: 24 },
  { x: 1180, z: 1180, headingDeg: 285, size: 18 },
  { x: -1180, z: 1420, headingDeg: 95, size: 22 },
  { x: 420, z: -2050, headingDeg: 330, size: 28 },
  { x: -1980, z: -1180, headingDeg: 65, size: 19 },
  { x: 2150, z: 420, headingDeg: 190, size: 23 },
];

// The lighthouse on the south-western islet: red and white bands, a
// rotating beam, and the first thing a returning pilot looks for.
export const LIGHTHOUSE = { x: -1350, z: 650, height: 74 };
LIGHTHOUSE.base = Math.max(4, terrainHeight(LIGHTHOUSE.x, LIGHTHOUSE.z));

// Windsock, hangars and fuel drums beside the apron.
export const HANGARS = [
  { x: 392, z: -330, w: 86, d: 64, h: 30, wall: "#c8b490", roof: "#7d4b38" },
  { x: 392, z: -190, w: 86, d: 64, h: 30, wall: "#d3bf9c", roof: "#8a5a40" },
  { x: 120, z: 640, w: 70, d: 52, h: 24, wall: "#bfae8d", roof: "#6e4a3a" },
];

// A tiny deterministic variation helper for terrain colouring.
export function groundVariation(x, z) {
  return hash2(Math.round(x / 55), Math.round(z / 55));
}
