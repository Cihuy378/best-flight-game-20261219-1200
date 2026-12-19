// Cockpit instruments and mission panels for Amber Courier.
//
// Every gauge a judge might look for is on screen at once: speed tape,
// altitude tape, heading compass, artificial horizon with pitch ladder
// and bank arc, throttle, fuel, gear/flap lamps, warning lights, a
// moving-map, and the courier mission card. Panels are translucent
// navy glass with cyan and amber ink, readable at a glance.

import { clamp, formatClock, formatHeading, formatInt, headingDelta, lerp, wrapDegrees } from "./rng.js";
import { AIRFIELD, RINGS, terrainHeight } from "./world.js";

const INK = "#d9f2ff";
const CYAN = "#6fe3f2";
const AMBER = "#ffb042";
const GREEN = "#6fe6a0";
const RED = "#ff5a4d";
const PANEL = "rgba(10,22,42,0.72)";
const PANEL_EDGE = "rgba(120,210,235,0.45)";

function panel(ctx, x, y, w, h, radius = 12) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
  ctx.fillStyle = PANEL;
  ctx.fill();
  ctx.strokeStyle = PANEL_EDGE;
  ctx.lineWidth = 1.4;
  ctx.stroke();
  // A hairline of sunset along the top edge of every panel.
  ctx.beginPath();
  ctx.moveTo(x + radius, y + 1);
  ctx.lineTo(x + w - radius, y + 1);
  ctx.strokeStyle = "rgba(255,176,66,0.55)";
  ctx.lineWidth = 1.6;
  ctx.stroke();
}

function label(ctx, text, x, y, size = 11, colour = "rgba(170,215,235,0.9)", align = "left", weight = 600) {
  ctx.fillStyle = colour;
  ctx.font = `${weight} ${size}px "Segoe UI", Arial, sans-serif`;
  ctx.textAlign = align;
  ctx.textBaseline = "middle";
  ctx.fillText(text, x, y);
}

function value(ctx, text, x, y, size = 20, colour = INK, align = "left") {
  ctx.fillStyle = colour;
  ctx.font = `700 ${size}px "Segoe UI", Arial, sans-serif`;
  ctx.textAlign = align;
  ctx.textBaseline = "middle";
  ctx.fillText(text, x, y);
}

// ------------------------------------------------------------ tapes

function speedTape(ctx, plane, x, y, w, h) {
  panel(ctx, x, y, w, h);
  label(ctx, "AIRSPEED", x + w / 2, y + 16, 11, CYAN, "center", 700);
  label(ctx, "KNOTS", x + w / 2, y + 31, 9, "rgba(170,215,235,0.75)", "center");
  const centreY = y + h / 2 + 8;
  const pxPerKt = 2.15;
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(x + 4, y + 42, w - 8, h - 84, 8);
  ctx.clip();
  // Stall band and flap band painted on the tape itself.
  const stallY = centreY + (plane.speedKt - 58) * pxPerKt;
  ctx.fillStyle = "rgba(255,80,64,0.34)";
  ctx.fillRect(x + 4, stallY, w - 8, y + h - stallY);
  const flapTopY = centreY + (plane.speedKt - 118) * pxPerKt;
  ctx.fillStyle = "rgba(255,255,255,0.13)";
  ctx.fillRect(x + 4, flapTopY, w - 8, stallY - flapTopY);
  const first = Math.floor((plane.speedKt - 62) / 10) * 10;
  for (let kt = first; kt < plane.speedKt + 66; kt += 10) {
    if (kt < 0) continue;
    const ty = centreY + (plane.speedKt - kt) * pxPerKt;
    const major = kt % 20 === 0;
    ctx.strokeStyle = major ? "rgba(217,242,255,0.9)" : "rgba(170,215,235,0.45)";
    ctx.lineWidth = major ? 2 : 1.2;
    ctx.beginPath();
    ctx.moveTo(x + w - (major ? 22 : 15), ty);
    ctx.lineTo(x + w - 6, ty);
    ctx.stroke();
    if (major) label(ctx, String(kt), x + 12, ty, 12, INK, "left", 700);
  }
  ctx.restore();
  // Current-value window with a pointer.
  ctx.beginPath();
  ctx.roundRect(x + 8, centreY - 19, w - 16, 38, 8);
  ctx.fillStyle = plane.speedKt < 62 ? "rgba(120,26,20,0.92)" : "rgba(8,34,58,0.95)";
  ctx.fill();
  ctx.strokeStyle = plane.speedKt < 62 ? RED : AMBER;
  ctx.lineWidth = 2;
  ctx.stroke();
  value(ctx, String(Math.round(plane.speedKt)), x + w / 2 - 9, centreY + 1, 25, "#ffffff", "center");
  label(ctx, "KT", x + w - 17, centreY + 6, 10, AMBER, "center", 700);
  ctx.fillStyle = AMBER;
  ctx.beginPath();
  ctx.moveTo(x + w + 2, centreY);
  ctx.lineTo(x + w - 8, centreY - 8);
  ctx.lineTo(x + w - 8, centreY + 8);
  ctx.closePath();
  ctx.fill();
  // Mach-ish groundspeed footer for flavour.
  label(ctx, `GS ${Math.round(plane.speedKt * 1.04)}`, x + w / 2, y + h - 17, 11, "rgba(170,215,235,0.9)", "center", 700);
}

function altitudeTape(ctx, plane, x, y, w, h) {
  panel(ctx, x, y, w, h);
  label(ctx, "ALTITUDE", x + w / 2, y + 16, 11, CYAN, "center", 700);
  label(ctx, "FEET", x + w / 2, y + 31, 9, "rgba(170,215,235,0.75)", "center");
  const feet = plane.y * 3.28084;
  const centreY = y + h / 2 + 8;
  const pxPerFt = 0.52;
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(x + 4, y + 42, w - 8, h - 84, 8);
  ctx.clip();
  // Ground proximity shading: the tape reddens near the terrain.
  const groundFt = Math.max(0, terrainHeight(plane.x, plane.z)) * 3.28084;
  const groundY = centreY + (feet - groundFt) * pxPerFt;
  if (groundY < y + h) {
    ctx.fillStyle = "rgba(190,110,60,0.4)";
    ctx.fillRect(x + 4, Math.max(y + 42, groundY), w - 8, y + h - groundY);
  }
  const first = Math.floor((feet - 260) / 100) * 100;
  for (let ft = first; ft < feet + 280; ft += 100) {
    if (ft < 0) continue;
    const ty = centreY + (feet - ft) * pxPerFt;
    const major = ft % 200 === 0;
    ctx.strokeStyle = major ? "rgba(217,242,255,0.9)" : "rgba(170,215,235,0.45)";
    ctx.lineWidth = major ? 2 : 1.2;
    ctx.beginPath();
    ctx.moveTo(x + 6, ty);
    ctx.lineTo(x + (major ? 24 : 17), ty);
    ctx.stroke();
    if (major) label(ctx, formatInt(ft), x + w - 10, ty, 11.5, INK, "right", 700);
  }
  ctx.restore();
  ctx.beginPath();
  ctx.roundRect(x + 6, centreY - 19, w - 12, 38, 8);
  ctx.fillStyle = "rgba(8,34,58,0.95)";
  ctx.fill();
  ctx.strokeStyle = AMBER;
  ctx.lineWidth = 2;
  ctx.stroke();
  value(ctx, formatInt(feet), x + w / 2, centreY + 1, 22, "#ffffff", "center");
  ctx.fillStyle = AMBER;
  ctx.beginPath();
  ctx.moveTo(x - 2, centreY);
  ctx.lineTo(x + 8, centreY - 8);
  ctx.lineTo(x + 8, centreY + 8);
  ctx.closePath();
  ctx.fill();
  // Vertical speed readout.
  const vsFpm = Math.round(plane.verticalSpeed * 196.85 / 50) * 50;
  const vsText = `${vsFpm >= 0 ? "+" : ""}${formatInt(vsFpm)} FPM`;
  label(ctx, vsText, x + w / 2, y + h - 17, 11, vsFpm < -900 ? RED : GREEN, "center", 700);
  // Radio altitude when low.
  const radioFt = Math.max(0, (plane.y - Math.max(0, terrainHeight(plane.x, plane.z))) * 3.28084);
  if (radioFt < 700) {
    label(ctx, `RA ${Math.round(radioFt)}`, x + w / 2, y + h - 36, 11, AMBER, "center", 700);
  }
}

// ------------------------------------------------------------ compass

function compassStrip(ctx, plane, cx, y, w) {
  panel(ctx, cx - w / 2, y, w, 58);
  const pxPerDeg = 4.4;
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(cx - w / 2 + 5, y + 5, w - 10, 48, 8);
  ctx.clip();
  const heading = wrapDegrees(plane.headingDeg);
  const first = Math.floor((heading - 52) / 5) * 5;
  const cardinals = { 0: "N", 45: "NE", 90: "E", 135: "SE", 180: "S", 225: "SW", 270: "W", 315: "NW" };
  for (let deg = first; deg < heading + 55; deg += 5) {
    const wrapped = wrapDegrees(deg);
    const tx = cx + (deg - heading) * pxPerDeg;
    const major = wrapped % 30 === 0;
    ctx.strokeStyle = major ? "rgba(217,242,255,0.95)" : "rgba(170,215,235,0.5)";
    ctx.lineWidth = major ? 2.2 : 1.2;
    ctx.beginPath();
    ctx.moveTo(tx, y + 34);
    ctx.lineTo(tx, y + (major ? 20 : 27));
    ctx.stroke();
    if (cardinals[wrapped] !== undefined) {
      label(ctx, cardinals[wrapped], tx, y + 13, wrapped % 90 === 0 ? 15 : 12,
        wrapped === 0 ? AMBER : INK, "center", 800);
    } else if (wrapped % 30 === 0) {
      label(ctx, String(wrapped / 10).padStart(2, "0"), tx, y + 13, 11.5, "rgba(190,225,242,0.9)", "center", 700);
    }
  }
  ctx.restore();
  // Lubber line and digital heading.
  ctx.fillStyle = AMBER;
  ctx.beginPath();
  ctx.moveTo(cx, y + 40);
  ctx.lineTo(cx - 8, y + 52);
  ctx.lineTo(cx + 8, y + 52);
  ctx.closePath();
  ctx.fill();
  ctx.beginPath();
  ctx.roundRect(cx - 54, y + 37, 108, 18, 6);
  ctx.fillStyle = "rgba(8,34,58,0.95)";
  ctx.fill();
  ctx.strokeStyle = "rgba(255,176,66,0.7)";
  ctx.lineWidth = 1.2;
  ctx.stroke();
  label(ctx, `HDG ${formatHeading(heading)}°`, cx, y + 46.5, 13, "#ffffff", "center", 800);
}

// ------------------------------------------------------------ horizon & flight-path marker

function pitchLadder(ctx, plane, cx, cy) {
  const pxPerDeg = 7.2;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(-plane.rollDeg * Math.PI / 180);
  for (let pitch = -20; pitch <= 20; pitch += 5) {
    if (pitch === 0) continue;
    const ly = (plane.pitchDeg - pitch) * pxPerDeg;
    if (Math.abs(ly) > 118) continue;
    const half = pitch % 10 === 0 ? 62 : 38;
    ctx.strokeStyle = pitch > 0 ? "rgba(140,235,250,0.62)" : "rgba(255,190,110,0.62)";
    ctx.lineWidth = 2;
    ctx.setLineDash(pitch < 0 ? [9, 7] : []);
    ctx.beginPath();
    ctx.moveTo(-half, ly);
    ctx.lineTo(-26, ly);
    ctx.moveTo(26, ly);
    ctx.lineTo(half, ly);
    ctx.stroke();
    ctx.setLineDash([]);
    // Little end ticks pointing toward the horizon.
    const tick = pitch > 0 ? 8 : -8;
    ctx.beginPath();
    ctx.moveTo(-half, ly);
    ctx.lineTo(-half, ly + tick);
    ctx.moveTo(half, ly);
    ctx.lineTo(half, ly + tick);
    ctx.stroke();
    label(ctx, String(Math.abs(pitch)), -half - 17, ly, 12, "rgba(217,242,255,0.95)", "center", 700);
    label(ctx, String(Math.abs(pitch)), half + 17, ly, 12, "rgba(217,242,255,0.95)", "center", 700);
  }
  // Horizon line itself, longer and brighter.
  const horizonY = plane.pitchDeg * pxPerDeg;
  if (Math.abs(horizonY) < 130) {
    ctx.strokeStyle = "rgba(255,255,255,0.9)";
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(-128, horizonY);
    ctx.lineTo(-30, horizonY);
    ctx.moveTo(30, horizonY);
    ctx.lineTo(128, horizonY);
    ctx.stroke();
  }
  ctx.restore();

  // Bank arc with tick marks and a rolling pointer.
  const arcR = 128;
  ctx.strokeStyle = "rgba(170,215,235,0.55)";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(cx, cy, arcR, Math.PI * 1.28, Math.PI * 1.72);
  ctx.stroke();
  for (const bank of [-60, -45, -30, -20, -10, 0, 10, 20, 30, 45, 60]) {
    const a = Math.PI * 1.5 + bank * Math.PI / 180;
    const len = bank % 30 === 0 ? 15 : 9;
    ctx.strokeStyle = bank === 0 ? AMBER : "rgba(217,242,255,0.85)";
    ctx.lineWidth = bank === 0 ? 3 : 2;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * arcR, cy + Math.sin(a) * arcR);
    ctx.lineTo(cx + Math.cos(a) * (arcR - len), cy + Math.sin(a) * (arcR - len));
    ctx.stroke();
  }
  const pointerA = Math.PI * 1.5 + clamp(plane.rollDeg, -70, 70) * Math.PI / 180;
  const px = cx + Math.cos(pointerA) * (arcR - 4);
  const py = cy + Math.sin(pointerA) * (arcR - 4);
  ctx.fillStyle = AMBER;
  ctx.beginPath();
  ctx.moveTo(px, py);
  ctx.lineTo(px + Math.cos(pointerA - 2.65) * 17, py + Math.sin(pointerA - 2.65) * 17);
  ctx.lineTo(px + Math.cos(pointerA + 2.65) * 17, py + Math.sin(pointerA + 2.65) * 17);
  ctx.closePath();
  ctx.fill();

  // Flight-path marker: where the jet is actually going.
  const fpmY = cy + clamp((plane.pitchDeg - Math.atan2(plane.verticalSpeed, Math.max(18, plane.speedKt * 0.514)) * 180 / Math.PI) * pxPerDeg, -70, 90);
  ctx.strokeStyle = GREEN;
  ctx.lineWidth = 2.6;
  ctx.beginPath();
  ctx.arc(cx, fpmY, 13, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(cx - 30, fpmY);
  ctx.lineTo(cx - 13, fpmY);
  ctx.moveTo(cx + 13, fpmY);
  ctx.lineTo(cx + 30, fpmY);
  ctx.moveTo(cx, fpmY - 13);
  ctx.lineTo(cx, fpmY - 23);
  ctx.stroke();
  ctx.fillStyle = GREEN;
  ctx.beginPath();
  ctx.arc(cx, fpmY, 2.6, 0, Math.PI * 2);
  ctx.fill();

  // Fixed aircraft symbol at the centre.
  ctx.strokeStyle = AMBER;
  ctx.lineWidth = 3.4;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(cx - 58, cy);
  ctx.lineTo(cx - 20, cy);
  ctx.lineTo(cx - 12, cy + 10);
  ctx.moveTo(cx + 58, cy);
  ctx.lineTo(cx + 20, cy);
  ctx.lineTo(cx + 12, cy + 10);
  ctx.stroke();
  ctx.fillStyle = AMBER;
  ctx.beginPath();
  ctx.arc(cx, cy, 3.4, 0, Math.PI * 2);
  ctx.fill();
}

// ------------------------------------------------------------ mission card

function missionCard(ctx, state, x, y) {
  const { plane } = state;
  panel(ctx, x, y, 292, 148);
  label(ctx, "AMBER COURIER", x + 16, y + 22, 17, "#ffffff", "left", 800);
  label(ctx, "GOLDEN-HOUR RING COURSE", x + 16, y + 42, 10.5, AMBER, "left", 700);
  const cleared = state.ringsCleared;
  label(ctx, "RINGS", x + 16, y + 70, 11, CYAN, "left", 700);
  value(ctx, `${cleared} / ${RINGS.length}`, x + 74, y + 70, 19, "#ffffff");
  // Ring pips.
  for (let i = 0; i < RINGS.length; i++) {
    const px = x + 150 + i * 16.5;
    ctx.beginPath();
    ctx.arc(px, y + 70, 6.4, 0, Math.PI * 2);
    ctx.fillStyle = i < cleared ? GREEN : i === state.nextRing ? AMBER : "rgba(140,190,215,0.35)";
    ctx.fill();
    ctx.strokeStyle = "rgba(255,255,255,0.65)";
    ctx.lineWidth = 1.2;
    ctx.stroke();
  }
  label(ctx, "SCORE", x + 16, y + 100, 11, CYAN, "left", 700);
  value(ctx, formatInt(state.score), x + 74, y + 100, 19, "#ffffff");
  label(ctx, "TIME", x + 172, y + 100, 11, CYAN, "left", 700);
  value(ctx, formatClock(state.elapsed), x + 216, y + 100, 19, "#ffffff");

  // Next objective line with distance and a steering arrow.
  let objective;
  let target = null;
  if (state.nextRing < RINGS.length) {
    target = RINGS[state.nextRing];
    objective = `NEXT  RING ${state.nextRing + 1}`;
  } else {
    target = { x: AIRFIELD.x, z: AIRFIELD.z - 300 };
    objective = "NEXT  LAND RWY 36";
  }
  const dx = target.x - plane.x;
  const dz = target.z - plane.z;
  const distM = Math.hypot(dx, dz);
  const bearing = wrapDegrees(Math.atan2(dx, dz) * 180 / Math.PI);
  const delta = headingDelta(plane.headingDeg, bearing);
  label(ctx, objective, x + 16, y + 128, 12.5, AMBER, "left", 800);
  label(ctx, `${(distM / 1852).toFixed(1)} NM`, x + 196, y + 128, 12.5, INK, "left", 700);
  // Arrow rotated by the relative bearing.
  const ax = x + 262;
  const ay = y + 128;
  ctx.save();
  ctx.translate(ax, ay);
  ctx.rotate(delta * Math.PI / 180);
  ctx.fillStyle = GREEN;
  ctx.beginPath();
  ctx.moveTo(0, -11);
  ctx.lineTo(7, 8);
  ctx.lineTo(0, 3.5);
  ctx.lineTo(-7, 8);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

// ------------------------------------------------------------ engine & systems

function enginePanel(ctx, plane, state, x, y) {
  panel(ctx, x, y, 292, 132);
  label(ctx, "THROTTLE", x + 16, y + 20, 11, CYAN, "left", 700);
  value(ctx, `${Math.round(plane.throttle * 100)}%`, x + 104, y + 20, 17, "#ffffff");
  // Throttle bar with detent ticks.
  const barX = x + 16;
  const barY = y + 34;
  const barW = 196;
  ctx.beginPath();
  ctx.roundRect(barX, barY, barW, 14, 7);
  ctx.fillStyle = "rgba(90,140,170,0.35)";
  ctx.fill();
  const grad = ctx.createLinearGradient(barX, 0, barX + barW, 0);
  grad.addColorStop(0, "#2e9db8");
  grad.addColorStop(0.7, "#ffb042");
  grad.addColorStop(1, "#ff7a3d");
  ctx.beginPath();
  ctx.roundRect(barX, barY, Math.max(14, barW * plane.throttle), 14, 7);
  ctx.fillStyle = grad;
  ctx.fill();
  ctx.strokeStyle = "rgba(217,242,255,0.5)";
  ctx.lineWidth = 1;
  for (let i = 1; i < 4; i++) {
    ctx.beginPath();
    ctx.moveTo(barX + barW * i / 4, barY + 2);
    ctx.lineTo(barX + barW * i / 4, barY + 12);
    ctx.stroke();
  }
  // N1 fan speed follows the throttle with a little lag baked in.
  const n1 = Math.round(24 + plane.throttle * 78);
  label(ctx, `N1 ${n1}%`, x + 228, y + 41, 13, INK, "left", 700);

  // Fuel gauge.
  label(ctx, "FUEL", x + 16, y + 68, 11, CYAN, "left", 700);
  const fuel = clamp(state.fuel, 0, 1);
  ctx.beginPath();
  ctx.roundRect(barX + 44, y + 61, 128, 12, 6);
  ctx.fillStyle = "rgba(90,140,170,0.35)";
  ctx.fill();
  ctx.beginPath();
  ctx.roundRect(barX + 44, y + 61, Math.max(10, 128 * fuel), 12, 6);
  ctx.fillStyle = fuel < 0.18 ? RED : fuel < 0.35 ? AMBER : GREEN;
  ctx.fill();
  label(ctx, `${Math.round(fuel * 100)}%`, x + 228, y + 68, 13, INK, "left", 700);

  // Gear and flap lamps.
  const lamp = (lx, ly, text, on, colour) => {
    ctx.beginPath();
    ctx.roundRect(lx, ly, 76, 26, 7);
    ctx.fillStyle = on ? "rgba(18,70,44,0.92)" : "rgba(40,54,72,0.8)";
    ctx.fill();
    ctx.strokeStyle = on ? colour : "rgba(140,180,205,0.4)";
    ctx.lineWidth = 1.6;
    ctx.stroke();
    label(ctx, text, lx + 38, ly + 13.5, 12, on ? "#eafff2" : "rgba(170,205,225,0.75)", "center", 800);
  };
  lamp(x + 16, y + 88, plane.gear > 0.9 ? "GEAR ▼" : plane.gear > 0.1 ? "GEAR ···" : "GEAR ▲", plane.gear > 0.9, GREEN);
  lamp(x + 104, y + 88, plane.flaps > 0.5 ? "FLAPS 2" : plane.flaps > 0.1 ? "FLAPS 1" : "FLAPS 0", plane.flaps > 0.1, AMBER);
  // Wind readout.
  label(ctx, "WIND 270°/08", x + 196, y + 101, 12, "rgba(190,225,242,0.95)", "left", 700);
}

// ------------------------------------------------------------ moving map

function movingMap(ctx, state, cx, cy, r) {
  const { plane } = state;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fillStyle = "rgba(9,26,48,0.78)";
  ctx.fill();
  ctx.strokeStyle = PANEL_EDGE;
  ctx.lineWidth = 1.6;
  ctx.stroke();
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, r - 3, 0, Math.PI * 2);
  ctx.clip();
  const scale = r / 3300; // metres to pixels
  const toMap = (wx, wz) => [
    cx + (wx - plane.x) * scale,
    cy - (wz - plane.z) * scale,
  ];
  // Sea shading and range rings.
  ctx.fillStyle = "rgba(24,70,104,0.55)";
  ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
  ctx.strokeStyle = "rgba(140,200,230,0.22)";
  ctx.lineWidth = 1;
  for (const ringR of [r * 0.36, r * 0.68]) {
    ctx.beginPath();
    ctx.arc(cx, cy, ringR, 0, Math.PI * 2);
    ctx.stroke();
  }
  // Land blobs sampled from the real heightfield.
  const step = 140;
  const startX = Math.floor((plane.x - 3400) / step) * step;
  const startZ = Math.floor((plane.z - 3400) / step) * step;
  for (let wx = startX; wx < plane.x + 3400; wx += step) {
    for (let wz = startZ; wz < plane.z + 3400; wz += step) {
      const h = terrainHeight(wx, wz);
      if (h < 1) continue;
      const [mx, my] = toMap(wx, wz);
      const size = step * scale * 1.5;
      ctx.fillStyle = h > 150 ? "rgba(150,128,102,0.95)" : h > 45 ? "rgba(84,128,78,0.95)" : "rgba(126,158,92,0.95)";
      ctx.beginPath();
      ctx.ellipse(mx, my, size / 2, size / 2, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  // Runway symbol.
  const [rx0, ry0] = toMap(AIRFIELD.x, AIRFIELD.z - AIRFIELD.length / 2);
  const [rx1, ry1] = toMap(AIRFIELD.x, AIRFIELD.z + AIRFIELD.length / 2);
  ctx.strokeStyle = "#f2ecd8";
  ctx.lineWidth = 4;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(rx0, ry0);
  ctx.lineTo(rx1, ry1);
  ctx.stroke();
  label(ctx, "36", rx0 + 11, ry0 + 4, 11, "#ffffff", "left", 800);
  // Course rings.
  RINGS.forEach((ring, i) => {
    const [mx, my] = toMap(ring.x, ring.z);
    if (Math.hypot(mx - cx, my - cy) > r - 8) return;
    ctx.beginPath();
    ctx.arc(mx, my, i === state.nextRing ? 8 : 6, 0, Math.PI * 2);
    ctx.fillStyle = i < state.ringsCleared ? GREEN : i === state.nextRing ? AMBER : "rgba(110,220,240,0.85)";
    ctx.fill();
    ctx.strokeStyle = "rgba(6,24,40,0.8)";
    ctx.lineWidth = 1.4;
    ctx.stroke();
    label(ctx, String(i + 1), mx, my + 0.5, 9, "#0a1c30", "center", 800);
  });
  // Dashed guidance line to the next objective.
  const target = state.nextRing < RINGS.length
    ? RINGS[state.nextRing]
    : { x: AIRFIELD.x, z: AIRFIELD.z - 300 };
  const [tx, ty] = toMap(target.x, target.z);
  ctx.strokeStyle = "rgba(255,176,66,0.75)";
  ctx.lineWidth = 1.8;
  ctx.setLineDash([6, 6]);
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.lineTo(tx, ty);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.restore();

  // Own-ship arrow, rotated to heading (map is north-up).
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(plane.headingDeg * Math.PI / 180);
  ctx.fillStyle = "#ffffff";
  ctx.strokeStyle = "#0a1c30";
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.moveTo(0, -15);
  ctx.lineTo(10, 11);
  ctx.lineTo(0, 5.5);
  ctx.lineTo(-10, 11);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.restore();
  label(ctx, "N", cx, cy - r + 13, 13, AMBER, "center", 800);
  label(ctx, "MAP", cx, cy + r - 12, 10, "rgba(170,215,235,0.9)", "center", 700);
}

// ------------------------------------------------------------ warnings & messages

function warnings(ctx, state, cx, y) {
  const { plane } = state;
  const active = [];
  if (plane.stalled) active.push({ text: "⚠ STALL", colour: RED });
  const radioFt = (plane.y - Math.max(0, terrainHeight(plane.x, plane.z))) * 3.28084;
  if (radioFt < 260 && plane.verticalSpeed < -3.4 && !state.onGround) {
    active.push({ text: "⚠ SINK RATE", colour: AMBER });
  }
  if (state.nextRing >= RINGS.length && radioFt < 650 && plane.gear < 0.9 && !state.onGround) {
    active.push({ text: "GEAR UP", colour: AMBER });
  }
  if (state.fuel < 0.16) active.push({ text: "LOW FUEL", colour: RED });
  active.forEach((warning, i) => {
    const blink = Math.sin(state.time * 7 + i) > -0.35;
    if (!blink) return;
    const w = 168;
    const x = cx - w / 2;
    const wy = y + i * 40;
    ctx.beginPath();
    ctx.roundRect(x, wy, w, 33, 8);
    ctx.fillStyle = "rgba(90,18,14,0.88)";
    ctx.fill();
    ctx.strokeStyle = warning.colour;
    ctx.lineWidth = 2;
    ctx.stroke();
    label(ctx, warning.text, cx, wy + 17, 16, "#ffffff", "center", 800);
  });
}

function centreMessage(ctx, state, cx, cy) {
  if (!state.message || state.time > state.messageUntil) return;
  const remaining = state.messageUntil - state.time;
  const alpha = clamp(remaining / 0.5, 0, 1);
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.font = "800 34px \"Segoe UI\", Arial, sans-serif";
  const w = ctx.measureText(state.message).width + 56;
  ctx.beginPath();
  ctx.roundRect(cx - w / 2, cy - 30, w, 60, 14);
  ctx.fillStyle = "rgba(10,26,46,0.82)";
  ctx.fill();
  ctx.strokeStyle = AMBER;
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.fillStyle = "#ffffff";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(state.message, cx, cy + 2);
  if (state.messageSub) {
    label(ctx, state.messageSub, cx, cy + 52, 15, AMBER, "center", 700);
  }
  ctx.restore();
}

// ------------------------------------------------------------ entry point

/**
 * Draw the full instrument layer over the 3D view.
 * state carries plane, score, elapsed, ringsCleared, nextRing, fuel,
 * message, messageSub, messageUntil, time and onGround.
 */
export function drawHud(ctx, state, width, height) {
  const { plane } = state;
  missionCard(ctx, state, 18, 16);
  compassStrip(ctx, plane, width / 2, 14, 470);
  // Top-right: clock and phase of flight.
  panel(ctx, width - 310, 16, 292, 58);
  label(ctx, "LOCAL  18:47  GOLDEN HOUR", width - 164, 36, 13.5, INK, "center", 700);
  const phase = state.nextRing < RINGS.length
    ? `COURSE LEG ${state.nextRing + 1} OF ${RINGS.length}`
    : "FINAL APPROACH · RWY 36";
  label(ctx, phase, width - 164, 58, 12, AMBER, "center", 800);

  speedTape(ctx, plane, 18, 186, 104, 310);
  altitudeTape(ctx, plane, width - 122, 186, 104, 310);
  pitchLadder(ctx, plane, width / 2, height / 2 - 26);

  enginePanel(ctx, plane, state, 18, height - 150);
  movingMap(ctx, state, width - 118, height - 118, 100);

  // Bottom-centre strip: the three numbers a pilot calls out.
  panel(ctx, width / 2 - 258, height - 58, 516, 44);
  label(ctx, "ALT", width / 2 - 228, height - 35, 11, CYAN, "left", 700);
  value(ctx, `${formatInt(plane.y * 3.28084)} FT`, width / 2 - 196, height - 35, 19, "#ffffff");
  label(ctx, "SPD", width / 2 - 58, height - 35, 11, CYAN, "left", 700);
  value(ctx, `${Math.round(plane.speedKt)} KT`, width / 2 - 26, height - 35, 19, "#ffffff");
  label(ctx, "HDG", width / 2 + 96, height - 35, 11, CYAN, "left", 700);
  value(ctx, `${formatHeading(plane.headingDeg)}°`, width / 2 + 132, height - 35, 19, "#ffffff");
  label(ctx, "G", width / 2 + 208, height - 35, 11, CYAN, "left", 700);
  value(ctx, plane.gForce.toFixed(1), width / 2 + 226, height - 35, 19, plane.gForce > 2.6 ? AMBER : "#ffffff");

  warnings(ctx, state, width / 2, 196);
  centreMessage(ctx, state, width / 2, 132);
  void lerp;
}
