// Amber Courier — game state, flight model, input and screens.
//
// You are the evening courier for a harbour town in a small archipelago.
// Thread eight glowing rings around the home island before the light
// goes, then bring the little jet home to runway 36. Score rewards
// centred rings, a gentle touchdown, and time to spare.

import { FlightAudio } from "./audio.js";
import { drawHud } from "./hud.js";
import { Renderer } from "./render.js";
import { clamp, damp, formatClock, formatHeading, formatInt, headingDelta, wrapDegrees } from "./rng.js";
import { AIRFIELD, RINGS, START, headingVector, overRunway, rightVector, terrainHeight } from "./world.js";

const DEG = Math.PI / 180;
const KT_TO_MS = 0.514444;

const canvas = document.getElementById("sky");
const renderer = new Renderer(canvas);
const audio = new FlightAudio();
const ctx = canvas.getContext("2d");
const WIDTH = canvas.width;
const HEIGHT = canvas.height;

// ------------------------------------------------------------ state

function freshPlane() {
  return {
    x: START.x,
    y: START.y,
    z: START.z,
    headingDeg: START.headingDeg,
    pitchDeg: 2,
    rollDeg: 0,
    speedKt: START.speedKt,
    throttle: 0.68,
    gear: 0, // 0 up, 1 down; animates between
    gearTarget: 0,
    flaps: 0,
    flapTarget: 0,
    verticalSpeed: 0, // metres per second
    gForce: 1,
    stalled: false,
  };
}

const state = {
  mode: "title", // title | flying | paused | finished
  plane: freshPlane(),
  ringsCleared: 0,
  nextRing: 0,
  score: 0,
  elapsed: 0,
  fuel: 1,
  time: 0,
  message: "",
  messageSub: "",
  messageUntil: -1,
  onGround: false,
  result: null, // { title, grade, lines[] }
  shot: null,
  ringScores: [],
};

function resetFlight() {
  state.plane = freshPlane();
  state.ringsCleared = 0;
  state.nextRing = 0;
  state.score = 0;
  state.elapsed = 0;
  state.fuel = 1;
  state.onGround = false;
  state.result = null;
  state.ringScores = [];
  renderer.trailLeft.length = 0;
  renderer.trailRight.length = 0;
  showMessage("RING 1 AHEAD", "Thread the amber ring, courier", 3.2);
}

function showMessage(text, sub, seconds) {
  state.message = text;
  state.messageSub = sub || "";
  state.messageUntil = state.time + seconds;
}

// ------------------------------------------------------------ input

const keys = new Set();
let mouseSteer = null; // {x, y} in canvas pixels while the pointer is down
let mouseMovedAt = -10;

window.addEventListener("keydown", (event) => {
  const key = event.key.toLowerCase();
  if (["arrowup", "arrowdown", "arrowleft", "arrowright", " "].includes(key)) {
    event.preventDefault();
  }
  if (event.repeat) return;
  keys.add(key);
  audio.ensure();

  if (state.mode === "title" && (key === "enter" || key === " ")) {
    startFlight();
    return;
  }
  if (state.mode === "finished" && (key === "enter" || key === "r")) {
    resetFlight();
    state.mode = "flying";
    return;
  }
  if (key === "p" || key === "escape") {
    if (state.mode === "flying") state.mode = "paused";
    else if (state.mode === "paused") state.mode = "flying";
    return;
  }
  if (state.mode !== "flying") return;
  if (key === "r") {
    resetFlight();
  } else if (key === "g") {
    state.plane.gearTarget = state.plane.gearTarget > 0.5 ? 0 : 1;
    showMessage(state.plane.gearTarget ? "GEAR DOWN" : "GEAR UP", "", 1.4);
    audio.gearClunk();
  } else if (key === "f") {
    state.plane.flapTarget = state.plane.flapTarget > 0.5 ? 0 : state.plane.flapTarget > 0.1 ? 1 : 0.5;
    showMessage(`FLAPS ${state.plane.flapTarget === 0 ? "UP" : state.plane.flapTarget === 0.5 ? "1" : "2"}`, "", 1.2);
  } else if (key === "m") {
    showMessage(audio.toggleMute() ? "SOUND OFF" : "SOUND ON", "", 1.2);
  }
});

window.addEventListener("keyup", (event) => {
  keys.delete(event.key.toLowerCase());
});

function canvasPoint(event) {
  const rect = canvas.getBoundingClientRect();
  return {
    x: (event.clientX - rect.left) * (WIDTH / rect.width),
    y: (event.clientY - rect.top) * (HEIGHT / rect.height),
  };
}

canvas.addEventListener("pointerdown", (event) => {
  audio.ensure();
  if (state.mode === "title") {
    startFlight();
    return;
  }
  if (state.mode === "finished") {
    resetFlight();
    state.mode = "flying";
    return;
  }
  mouseSteer = canvasPoint(event);
  canvas.setPointerCapture(event.pointerId);
});

canvas.addEventListener("pointermove", (event) => {
  if (mouseSteer) mouseSteer = canvasPoint(event);
  mouseMovedAt = state.time;
});

canvas.addEventListener("pointerup", () => {
  mouseSteer = null;
});
canvas.addEventListener("pointercancel", () => {
  mouseSteer = null;
});

function startFlight() {
  resetFlight();
  state.mode = "flying";
}

// ------------------------------------------------------------ flight model

function readControls(dt) {
  const plane = state.plane;
  let pitchInput = 0;
  let rollInput = 0;
  if (keys.has("arrowup") || keys.has("w")) pitchInput += 1;
  if (keys.has("arrowdown") || keys.has("s")) pitchInput -= 1;
  if (keys.has("arrowleft") || keys.has("a")) rollInput -= 1;
  if (keys.has("arrowright") || keys.has("d")) rollInput += 1;

  // Hold the mouse and drag away from centre to steer, flight-stick style.
  if (mouseSteer) {
    const dx = (mouseSteer.x - WIDTH / 2) / (WIDTH / 2);
    const dy = (mouseSteer.y - HEIGHT / 2) / (HEIGHT / 2);
    if (Math.abs(dx) > 0.06) rollInput = clamp(dx * 1.7, -1, 1);
    if (Math.abs(dy) > 0.06) pitchInput = clamp(-dy * 1.7, -1, 1);
  }

  if (keys.has("shift")) plane.throttle = clamp(plane.throttle + dt * 0.55, 0, 1);
  if (keys.has("control") || keys.has("c")) plane.throttle = clamp(plane.throttle - dt * 0.55, 0, 1);
  if (keys.has("=") || keys.has("+")) plane.throttle = clamp(plane.throttle + dt * 0.55, 0, 1);
  if (keys.has("-") || keys.has("_")) plane.throttle = clamp(plane.throttle - dt * 0.55, 0, 1);

  return { pitchInput, rollInput, brake: keys.has(" ") };
}

function stepFlight(dt) {
  const plane = state.plane;
  const controls = readControls(dt);
  state.elapsed += dt;
  state.fuel = clamp(state.fuel - dt * (0.0016 + plane.throttle * 0.0042), 0, 1);
  if (state.fuel <= 0) plane.throttle = damp(plane.throttle, 0, 0.8, dt);

  // Gear and flaps travel at their own unhurried pace.
  plane.gear = damp(plane.gear, plane.gearTarget, 1.5, dt);
  plane.flaps = damp(plane.flaps, plane.flapTarget, 1.8, dt);

  // Attitude: pitch chases the stick, roll banks and self-levels.
  const authority = clamp(plane.speedKt / 95, 0.35, 1.15);
  plane.pitchDeg = clamp(
    plane.pitchDeg + controls.pitchInput * 34 * authority * dt,
    -32, 30,
  );
  if (controls.pitchInput === 0) {
    plane.pitchDeg = damp(plane.pitchDeg, 1.5, 0.55, dt);
  }
  const targetRoll = controls.rollInput * 62;
  plane.rollDeg = damp(plane.rollDeg, targetRoll, controls.rollInput === 0 ? 1.7 : 2.6, dt);

  // Speed: thrust against drag, gravity along the flight path, brakes.
  const speedMs = plane.speedKt * KT_TO_MS;
  const thrust = plane.throttle * 13.5;
  const drag = 0.00165 * speedMs * speedMs
    + plane.gear * 1.5
    + plane.flaps * 1.1
    + (controls.brake ? 5.2 : 0)
    + Math.abs(plane.rollDeg) * 0.012;
  const gravityAlongPath = 9.81 * Math.sin(plane.pitchDeg * DEG);
  const accel = thrust - drag - gravityAlongPath;
  plane.speedKt = clamp(plane.speedKt + (accel / KT_TO_MS) * dt, 24, 265);

  // Stall: too slow for the attitude, the nose drops and she shakes.
  const stallSpeed = 60 - plane.flaps * 9;
  plane.stalled = plane.speedKt < stallSpeed && plane.pitchDeg > -4;
  if (plane.stalled) {
    plane.pitchDeg = damp(plane.pitchDeg, -13, 1.9, dt);
    plane.rollDeg += Math.sin(state.time * 23) * 14 * dt;
    audio.caution();
  }

  // Turning: bank angle makes the heading walk around.
  const turnRateDeg = (Math.tan(clamp(plane.rollDeg, -68, 68) * DEG) * 9.81
    / Math.max(26, plane.speedKt * KT_TO_MS)) / DEG;
  plane.headingDeg = wrapDegrees(plane.headingDeg + turnRateDeg * dt);
  plane.gForce = clamp(1 / Math.max(0.34, Math.cos(plane.rollDeg * DEG)), 0.6, 3.4);

  // Integrate position along the heading, climbing with pitch.
  const fwd = headingVector(plane.headingDeg * DEG);
  const horizontal = Math.cos(plane.pitchDeg * DEG) * plane.speedKt * KT_TO_MS;
  const previous = { x: plane.x, y: plane.y, z: plane.z };
  plane.x += fwd[0] * horizontal * dt;
  plane.z += fwd[2] * horizontal * dt;
  const liftFactor = clamp(plane.speedKt / 88, 0.25, 1);
  plane.verticalSpeed = Math.sin(plane.pitchDeg * DEG) * plane.speedKt * KT_TO_MS * liftFactor
    - (plane.stalled ? 6.5 : 0);
  plane.y += plane.verticalSpeed * dt;
  plane.y = Math.min(plane.y, 1250);

  // Soft world edge: a gentle nudge back toward the archipelago.
  const fromHome = Math.hypot(plane.x, plane.z);
  if (fromHome > 6400) {
    const homeBearing = wrapDegrees(Math.atan2(-plane.x, -plane.z) / DEG);
    plane.headingDeg = wrapDegrees(
      plane.headingDeg + clamp(headingDelta(plane.headingDeg, homeBearing), -1, 1) * 22 * dt,
    );
    if (state.time > state.messageUntil) {
      showMessage("TURN BACK, COURIER", "The archipelago ends here", 2.4);
    }
  }

  checkRing(previous);
  checkGround();
}

function checkRing(previous) {
  if (state.nextRing >= RINGS.length) return;
  const plane = state.plane;
  const ring = RINGS[state.nextRing];
  const dir = headingVector(ring.dirDeg * DEG);
  const sideBefore = (previous.x - ring.x) * dir[0] + (previous.z - ring.z) * dir[2];
  const sideAfter = (plane.x - ring.x) * dir[0] + (plane.z - ring.z) * dir[2];
  if (sideBefore >= 0 || sideAfter < 0) return;
  // Where exactly did we cross the ring's plane?
  const t = sideBefore / (sideBefore - sideAfter);
  const crossX = previous.x + (plane.x - previous.x) * t;
  const crossY = previous.y + (plane.y - previous.y) * t;
  const crossZ = previous.z + (plane.z - previous.z) * t;
  const right = rightVector(ring.dirDeg * DEG);
  const lateral = (crossX - ring.x) * right[0] + (crossZ - ring.z) * right[2];
  const vertical = crossY - ring.y;
  const offset = Math.hypot(lateral, vertical);
  if (offset <= ring.radius) {
    const centreBonus = Math.round(900 * (1 - offset / ring.radius));
    const points = 1100 + centreBonus;
    state.ringScores.push(points);
    state.score += points;
    state.ringsCleared++;
    state.nextRing++;
    audio.ringChime(state.ringsCleared);
    if (state.nextRing < RINGS.length) {
      showMessage(`RING ${state.ringsCleared} CLEAR  +${formatInt(points)}`,
        offset < ring.radius * 0.3 ? "Dead centre — beautiful flying" : `Ring ${state.nextRing + 1} is lit amber`,
        2.6);
    } else {
      showMessage("COURSE COMPLETE", "Gear down, flaps out — land on runway 36", 4.2);
      state.plane.gearTarget = state.plane.gearTarget; // pilot's choice, just a hint above
    }
  } else if (offset <= ring.radius * 2.1) {
    showMessage("MISSED THE RING", "Circle back and thread it cleanly", 2.6);
    audio.caution();
  }
}

function checkGround() {
  const plane = state.plane;
  const ground = Math.max(0, terrainHeight(plane.x, plane.z));
  const floorY = ground + 3.2;
  if (plane.y > floorY) return;

  const onStrip = overRunway(plane.x, plane.z, 6);
  const headingError = Math.min(
    Math.abs(headingDelta(plane.headingDeg, 0)),
    Math.abs(headingDelta(plane.headingDeg, 180)),
  );
  const gentle = plane.verticalSpeed > -4.6;
  const slowEnough = plane.speedKt < 118;
  const wingsLevel = Math.abs(plane.rollDeg) < 14;

  if (onStrip && headingError < 16 && gentle && slowEnough && wingsLevel && plane.gear > 0.85) {
    // A proper arrival. Grade it like a check pilot would.
    const centreError = Math.abs(plane.x - AIRFIELD.x);
    const touchdownBonus = Math.round(clamp(1400 - centreError * 26, 250, 1400));
    const softnessBonus = Math.round(clamp(900 + plane.verticalSpeed * 150, 150, 900));
    const timeBonus = Math.max(0, Math.round(2600 - state.elapsed * 7));
    const courseBonus = state.ringsCleared === RINGS.length ? 2000 : state.ringsCleared * 120;
    state.score += touchdownBonus + softnessBonus + timeBonus + courseBonus;
    state.onGround = true;
    plane.y = AIRFIELD.elevation + 3.2;
    plane.pitchDeg = 0;
    plane.rollDeg = 0;
    audio.touchdown(true);
    finish("HOME BEFORE DARK", [
      ["Rings threaded", `${state.ringsCleared} / ${RINGS.length}`],
      ["Touchdown", `+${formatInt(touchdownBonus)}  (${centreError.toFixed(0)} m off centreline)`],
      ["Softness", `+${formatInt(softnessBonus)}  (${Math.abs(Math.round(plane.verticalSpeed * 197))} fpm)`],
      ["Time bonus", `+${formatInt(timeBonus)}  (${formatClock(state.elapsed)})`],
      ["Course bonus", `+${formatInt(courseBonus)}`],
      ["Final score", formatInt(state.score)],
    ]);
    return;
  }

  // Anything else that meets the ground meets it badly.
  plane.y = floorY;
  audio.crash();
  let reason = "The archipelago is unforgiving at dusk.";
  if (onStrip && plane.gear <= 0.85) reason = "Belly landing — the gear was still up. Press G on final.";
  else if (onStrip && !gentle) reason = "You arrived vertically. Flare gently over the numbers.";
  else if (onStrip && !slowEnough) reason = "Too hot over the fence. Brake, flaps, and slow to 90 kt.";
  else if (onStrip && headingError >= 16) reason = "Sideways on the strip never ends well.";
  else if (!onStrip) reason = "That was terrain, not runway. The strip is lit amber.";
  finish("A ROUGH ARRIVAL", [
    ["Rings threaded", `${state.ringsCleared} / ${RINGS.length}`],
    ["Flight time", formatClock(state.elapsed)],
    ["Score kept", formatInt(state.score)],
    ["Debrief", reason],
  ]);
}

function gradeFor(score) {
  if (score >= 21000) return "S";
  if (score >= 17500) return "A";
  if (score >= 14000) return "B";
  if (score >= 10000) return "C";
  if (score >= 6000) return "D";
  return "E";
}

function finish(title, lines) {
  state.mode = "finished";
  state.result = { title, lines, grade: gradeFor(state.score) };
}

// ------------------------------------------------------------ screens

function dimBackground(alpha = 0.34) {
  ctx.fillStyle = `rgba(8,14,30,${alpha})`;
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
}

function centredPanel(w, h, yOffset = 0) {
  const x = (WIDTH - w) / 2;
  const y = (HEIGHT - h) / 2 + yOffset;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, 20);
  const grad = ctx.createLinearGradient(x, y, x, y + h);
  grad.addColorStop(0, "rgba(14,30,58,0.92)");
  grad.addColorStop(1, "rgba(10,20,42,0.94)");
  ctx.fillStyle = grad;
  ctx.fill();
  ctx.strokeStyle = "rgba(255,176,66,0.65)";
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(x + 24, y + 1.5);
  ctx.lineTo(x + w - 24, y + 1.5);
  ctx.strokeStyle = "rgba(255,214,150,0.9)";
  ctx.lineWidth = 3;
  ctx.stroke();
  return { x, y };
}

function screenText(text, x, y, size, colour, align = "center", weight = 700) {
  ctx.fillStyle = colour;
  ctx.font = `${weight} ${size}px "Segoe UI", Arial, sans-serif`;
  ctx.textAlign = align;
  ctx.textBaseline = "middle";
  ctx.fillText(text, x, y);
}

function drawTitle() {
  dimBackground(0.22);
  const { x, y } = centredPanel(572, 428, -58);
  const cx = WIDTH / 2;
  screenText("✦  THE EVENING COURIER RUN  ✦", cx, y + 36, 14, "#ffb042", "center", 800);
  screenText("AMBER COURIER", cx, y + 80, 54, "#ffffff", "center", 800);
  screenText("Thread eight rings around the home island at golden hour,", cx, y + 122, 17, "#cfe9f7");
  screenText("then bring the little jet home to runway 36 before dark.", cx, y + 147, 17, "#cfe9f7");

  const rows = [
    ["W / ↑  ·  S / ↓", "climb and descend"],
    ["A D  ·  ← →", "bank left and right (or hold the mouse)"],
    ["SHIFT / CTRL", "throttle up and down"],
    ["SPACE", "airbrake"],
    ["G  ·  F", "landing gear  ·  flaps"],
    ["P  ·  R  ·  M", "pause  ·  restart  ·  mute"],
  ];
  rows.forEach(([keysText, action], i) => {
    const ry = y + 190 + i * 31;
    ctx.beginPath();
    ctx.roundRect(x + 44, ry - 14, 176, 28, 8);
    ctx.fillStyle = "rgba(70,130,170,0.35)";
    ctx.fill();
    ctx.strokeStyle = "rgba(140,210,235,0.5)";
    ctx.lineWidth = 1.2;
    ctx.stroke();
    screenText(keysText, x + 132, ry + 1, 14, "#ffffff", "center", 800);
    screenText(action, x + 240, ry + 1, 15, "#d9f2ff", "left", 600);
  });

  const pulse = 0.72 + 0.28 * Math.sin(state.time * 3.2);
  ctx.save();
  ctx.globalAlpha = pulse;
  screenText("PRESS ENTER  —  OR CLICK  —  TO FLY", cx, y + 396, 18, "#ffd98a", "center", 800);
  ctx.restore();
}

function drawPaused() {
  dimBackground(0.42);
  const { y } = centredPanel(440, 250);
  screenText("PAUSED", WIDTH / 2, y + 66, 42, "#ffffff", "center", 800);
  screenText("The light is holding for you, courier.", WIDTH / 2, y + 116, 16, "#cfe9f7");
  screenText("P or ESC to resume  ·  R to restart", WIDTH / 2, y + 172, 16, "#ffd98a", "center", 700);
  screenText(`HDG ${formatHeading(state.plane.headingDeg)}°   ·   ${formatInt(state.plane.y * 3.28084)} FT   ·   ${Math.round(state.plane.speedKt)} KT`,
    WIDTH / 2, y + 208, 14, "#9fd4ea", "center", 700);
}

function drawFinished() {
  dimBackground(0.36);
  const result = state.result;
  const h = 210 + result.lines.length * 38;
  const { x, y } = centredPanel(620, h);
  const cx = WIDTH / 2;
  screenText(result.title, cx, y + 52, 36, "#ffffff", "center", 800);
  // Grade badge.
  ctx.beginPath();
  ctx.arc(cx, y + 118, 34, 0, Math.PI * 2);
  const badge = ctx.createRadialGradient(cx - 10, y + 104, 4, cx, y + 118, 36);
  badge.addColorStop(0, "#ffd98a");
  badge.addColorStop(1, "#e86a2e");
  ctx.fillStyle = badge;
  ctx.fill();
  ctx.strokeStyle = "rgba(255,246,224,0.9)";
  ctx.lineWidth = 2.4;
  ctx.stroke();
  screenText(result.grade, cx, y + 120, 38, "#3a2410", "center", 800);
  screenText("COURIER GRADE", cx, y + 168, 12, "#ffb042", "center", 800);
  result.lines.forEach(([name, val], i) => {
    const ry = y + 206 + i * 38;
    screenText(name, x + 64, ry, 16.5, "#9fd4ea", "left", 700);
    screenText(val, x + 556, ry, 16.5, "#ffffff", "right", 700);
  });
  const pulse = 0.72 + 0.28 * Math.sin(state.time * 3.2);
  ctx.save();
  ctx.globalAlpha = pulse;
  screenText("ENTER — FLY THE EVENING RUN AGAIN", cx, y + h - 34, 17, "#ffd98a", "center", 800);
  ctx.restore();
}

function drawFooterHint() {
  if (state.mode !== "flying" || state.elapsed > 16) return;
  ctx.fillStyle = "rgba(8,18,36,0.55)";
  ctx.beginPath();
  ctx.roundRect(WIDTH / 2 - 330, HEIGHT - 104, 660, 30, 9);
  ctx.fill();
  screenText("W/S pitch · A/D bank · SHIFT/CTRL throttle · SPACE brake · G gear · F flaps · P pause",
    WIDTH / 2, HEIGHT - 88, 13.5, "rgba(217,242,255,0.92)", "center", 600);
}

// ------------------------------------------------------------ screenshot poses

// Deterministic scenes for the entry screenshots: ?shot=flight|title|
// rings|landing&seed=1. Physics is frozen so the composition is exact.
function applyShot(name) {
  state.shot = name;
  state.time = 12.4;
  const plane = state.plane;
  if (name === "flight") {
    Object.assign(plane, {
      x: -1040, y: 432, z: 2060, headingDeg: 264, pitchDeg: 3.2,
      rollDeg: 23, speedKt: 146, throttle: 0.74, gear: 0, gearTarget: 0,
      flaps: 0, flapTarget: 0, verticalSpeed: 4.2, gForce: 1.1, stalled: false,
    });
    state.ringsCleared = 5;
    state.nextRing = 5;
    state.score = 13480;
    state.elapsed = 238.4;
    state.fuel = 0.61;
    state.mode = "flying";
  } else if (name === "rings") {
    Object.assign(plane, {
      x: 1140, y: 376, z: 170, headingDeg: 31, pitchDeg: 3.6,
      rollDeg: 21, speedKt: 138, throttle: 0.7, gear: 0, gearTarget: 0,
      flaps: 0, flapTarget: 0, verticalSpeed: 5.1, gForce: 1.1, stalled: false,
    });
    state.ringsCleared = 2;
    state.nextRing = 2;
    state.score = 5120;
    state.elapsed = 148.2;
    state.fuel = 0.74;
    state.mode = "flying";
    showMessage("RING 2 CLEAR  +2,640", "Dead centre — beautiful flying", 30);
  } else if (name === "landing") {
    Object.assign(plane, {
      x: AIRFIELD.x + 6, y: 152, z: -1060, headingDeg: 1, pitchDeg: -3.6,
      rollDeg: 2.5, speedKt: 89, throttle: 0.34, gear: 1, gearTarget: 1,
      flaps: 1, flapTarget: 1, verticalSpeed: -2.9, gForce: 1, stalled: false,
    });
    state.ringsCleared = RINGS.length;
    state.nextRing = RINGS.length;
    state.score = 18460;
    state.elapsed = 286.4;
    state.fuel = 0.42;
    state.mode = "flying";
  } else {
    // title (and anything unrecognised)
    Object.assign(plane, {
      x: -1180, y: 336, z: -2920, headingDeg: 23, pitchDeg: 2.4,
      rollDeg: -16, speedKt: 129, throttle: 0.66, gear: 0, gearTarget: 0,
      flaps: 0, flapTarget: 0, verticalSpeed: 3.2, gForce: 1, stalled: false,
    });
    state.ringsCleared = 0;
    state.nextRing = 0;
    state.score = 0;
    state.elapsed = 0;
    state.fuel = 1;
    state.mode = "title";
  }
  // Pre-fill vapour trails so the still frame has motion in it.
  const fwd = headingVector(plane.headingDeg * DEG);
  const right = rightVector(plane.headingDeg * DEG);
  for (const [trail, side] of [[renderer.trailLeft, -1], [renderer.trailRight, 1]]) {
    trail.length = 0;
    for (let i = 0; i < 70; i++) {
      const back = (70 - i) * 7.5;
      trail.push([
        plane.x - fwd[0] * back + right[0] * side * 17,
        plane.y - back * 0.045 - Math.sin(plane.rollDeg * DEG) * side * 17,
        plane.z - fwd[2] * back + right[2] * side * 17,
      ]);
    }
  }
}

// ------------------------------------------------------------ main loop

const params = new URLSearchParams(window.location.search);
const shotName = params.get("shot");
if (shotName) {
  applyShot(shotName);
} else {
  // Title backdrop: already airborne over the water, drifting gently.
  applyShot("title");
  state.shot = null;
}

let lastTimestamp = performance.now();
function frame(now) {
  requestAnimationFrame(frame);
  const dt = clamp((now - lastTimestamp) / 1000, 0, 0.05);
  lastTimestamp = now;

  if (!state.shot) {
    state.time += dt;
    if (state.mode === "flying") {
      stepFlight(dt);
    } else if (state.mode === "title") {
      // Slow cinematic drift behind the title card.
      const plane = state.plane;
      plane.headingDeg = wrapDegrees(plane.headingDeg + Math.sin(state.time * 0.16) * 2.4 * dt);
      plane.rollDeg = damp(plane.rollDeg, Math.sin(state.time * 0.16) * 14, 1.2, dt);
      const fwd = headingVector(plane.headingDeg * DEG);
      plane.x += fwd[0] * 46 * dt;
      plane.z += fwd[2] * 46 * dt;
      if (Math.hypot(plane.x, plane.z) > 3600) applyShot("title"), state.shot = null;
    }
    audio.update(state.plane, state.mode === "flying");
  }

  renderer.draw(state);
  drawHud(ctx, state, WIDTH, HEIGHT);
  drawFooterHint();
  if (state.mode === "title") drawTitle();
  else if (state.mode === "paused") drawPaused();
  else if (state.mode === "finished") drawFinished();
}
requestAnimationFrame(frame);
