// Deterministic pseudo-random helpers for Amber Courier.
//
// The whole archipelago — trees, town windows, clouds, glitter on the
// water — is generated from fixed seeds so that every player (and every
// screenshot) sees exactly the same golden-hour world. Nothing here
// touches Math.random except where a caller explicitly asks for jitter.

/** Mulberry32: a tiny, fast, seedable generator with good-enough spread. */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Hash a pair of integers to a stable value in [0, 1). */
export function hash2(x, z) {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(z | 0, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Smooth value noise: bilinear interpolation of hashed lattice points. */
export function valueNoise(x, z, scale) {
  const gx = x / scale;
  const gz = z / scale;
  const ix = Math.floor(gx);
  const iz = Math.floor(gz);
  const fx = gx - ix;
  const fz = gz - iz;
  // Smoothstep easing keeps ridges soft instead of creased.
  const sx = fx * fx * (3 - 2 * fx);
  const sz = fz * fz * (3 - 2 * fz);
  const a = hash2(ix, iz);
  const b = hash2(ix + 1, iz);
  const c = hash2(ix, iz + 1);
  const d = hash2(ix + 1, iz + 1);
  const top = a + (b - a) * sx;
  const bottom = c + (d - c) * sx;
  return top + (bottom - top) * sz;
}

/** Two octaves of value noise, centred on zero, roughly in [-1, 1]. */
export function fbm(x, z) {
  const coarse = valueNoise(x, z, 620);
  const fine = valueNoise(x + 913, z - 471, 210);
  return (coarse * 0.72 + fine * 0.28) * 2 - 1;
}

export const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

export const lerp = (a, b, t) => a + (b - a) * t;

/** Frame-rate independent exponential approach toward a target. */
export function damp(current, target, rate, dt) {
  return lerp(current, target, 1 - Math.exp(-rate * dt));
}

/** Wrap an angle in degrees into [0, 360). */
export function wrapDegrees(deg) {
  const wrapped = deg % 360;
  return wrapped < 0 ? wrapped + 360 : wrapped;
}

/** Smallest signed difference between two headings, in degrees. */
export function headingDelta(fromDeg, toDeg) {
  let delta = wrapDegrees(toDeg) - wrapDegrees(fromDeg);
  if (delta > 180) delta -= 360;
  if (delta < -180) delta += 360;
  return delta;
}

/** Format a heading the way pilots write it: three digits, 000–359. */
export function formatHeading(deg) {
  const rounded = Math.round(wrapDegrees(deg)) % 360;
  return String(rounded).padStart(3, "0");
}

/** Thousands separators without depending on locale data. */
export function formatInt(value) {
  const sign = value < 0 ? "-" : "";
  const digits = String(Math.abs(Math.round(value)));
  let out = "";
  for (let i = 0; i < digits.length; i++) {
    const fromRight = digits.length - i;
    out += digits[i];
    if (fromRight > 1 && fromRight % 3 === 1) out += ",";
  }
  return sign + out;
}

/** Mission clock as m:ss.t */
export function formatClock(seconds) {
  const total = Math.max(0, seconds);
  const minutes = Math.floor(total / 60);
  const secs = Math.floor(total % 60);
  const tenths = Math.floor((total * 10) % 10);
  return `${minutes}:${String(secs).padStart(2, "0")}.${tenths}`;
}
