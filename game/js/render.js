// Canvas renderer for Amber Courier.
//
// A small software 3D pipeline: world points are projected through a
// chase camera, terrain is a heightfield mesh painted far-to-near, and
// the aircraft is a detailed vector illustration banked with the roll
// angle. Everything is drawn with paths and gradients — no images.

import { clamp, hash2, lerp, mulberry32 } from "./rng.js";
import {
  AIRFIELD, BOATS, CLOUDS, GLITTER, HANGARS, LIGHTHOUSE, RINGS, SUN_DIR,
  TOWN, TREES, cross, dot, groundVariation, headingVector, normalize,
  rightVector, terrainHeight,
} from "./world.js";

const DEG = Math.PI / 180;

// ------------------------------------------------------------ colour tools

function hexRgb(hex) {
  return [
    parseInt(hex.slice(1, 3), 16),
    parseInt(hex.slice(3, 5), 16),
    parseInt(hex.slice(5, 7), 16),
  ];
}

function mixRgb(a, b, t) {
  return [
    Math.round(lerp(a[0], b[0], t)),
    Math.round(lerp(a[1], b[1], t)),
    Math.round(lerp(a[2], b[2], t)),
  ];
}

function css(rgb, alpha = 1) {
  return `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${alpha})`;
}

const PALETTE = {
  sand: hexRgb("#e3bd7d"),
  grassLow: hexRgb("#6f9a4b"),
  grassHigh: hexRgb("#47743f"),
  forest: hexRgb("#33583c"),
  rock: hexRgb("#8a7a68"),
  rockHigh: hexRgb("#a89a8c"),
  snow: hexRgb("#f4ead8"),
  seabed: hexRgb("#2e6f74"),
};

function terrainColour(height, slope, variation) {
  let base;
  if (height < 1.5) base = PALETTE.sand;
  else if (height < 26) base = mixRgb(PALETTE.sand, PALETTE.grassLow, (height - 1.5) / 24.5);
  else if (height < 95) base = mixRgb(PALETTE.grassLow, PALETTE.grassHigh, (height - 26) / 69);
  else if (height < 175) base = mixRgb(PALETTE.grassHigh, PALETTE.forest, (height - 95) / 80);
  else if (height < 255) base = mixRgb(PALETTE.forest, PALETTE.rock, (height - 175) / 80);
  else base = mixRgb(PALETTE.rock, PALETTE.snow, clamp((height - 255) / 110, 0, 1));
  if (slope > 0.32) {
    base = mixRgb(base, PALETTE.rockHigh, clamp((slope - 0.32) * 1.5, 0, 0.75));
  }
  const shade = 0.955 + variation * 0.09;
  return [
    clamp(Math.round(base[0] * shade), 0, 255),
    clamp(Math.round(base[1] * shade), 0, 255),
    clamp(Math.round(base[2] * shade), 0, 255),
  ];
}

// ------------------------------------------------------------ the camera

export class ChaseCamera {
  constructor(width, height) {
    this.width = width;
    this.height = height;
    this.focal = height * 1.28;
    this.pos = [0, 300, -600];
    this.forward = [0, 0, 1];
    this.right = [1, 0, 0];
    this.up = [0, 1, 0];
    this.headingDeg = 0;
  }

  /** Sit behind and above the aircraft, looking past it toward the horizon. */
  follow(plane, time) {
    const heading = plane.headingDeg * DEG;
    const fwd = headingVector(heading);
    const back = 62;
    const lift = 13;
    // A whisper of handheld sway keeps the shot alive without nausea.
    const sway = Math.sin(time * 0.7) * 0.35;
    this.pos = [
      plane.x - fwd[0] * back,
      plane.y + lift + sway,
      plane.z - fwd[2] * back,
    ];
    const camPitch = clamp(plane.pitchDeg * 0.38 - 5, -26, 22) * DEG;
    this.forward = normalize([
      Math.sin(heading) * Math.cos(camPitch),
      Math.sin(camPitch),
      Math.cos(heading) * Math.cos(camPitch),
    ]);
    this.right = rightVector(heading);
    this.up = cross(this.forward, this.right);
    this.headingDeg = plane.headingDeg;
  }

  /** Project a world point; null when behind the camera. */
  project(p) {
    const dx = p[0] - this.pos[0];
    const dy = p[1] - this.pos[1];
    const dz = p[2] - this.pos[2];
    const cz = dx * this.forward[0] + dy * this.forward[1] + dz * this.forward[2];
    if (cz < 3) return null;
    const cx = dx * this.right[0] + dy * this.right[1] + dz * this.right[2];
    const cy = dx * this.up[0] + dy * this.up[1] + dz * this.up[2];
    return {
      x: this.width / 2 + (cx / cz) * this.focal,
      y: this.height / 2 - (cy / cz) * this.focal,
      depth: cz,
      scale: this.focal / cz,
    };
  }

  /** Screen position of a far-away direction (sun, horizon). */
  projectDirection(dir) {
    return this.project([
      this.pos[0] + dir[0] * 9000,
      this.pos[1] + dir[1] * 9000,
      this.pos[2] + dir[2] * 9000,
    ]);
  }
}

// ------------------------------------------------------------ the renderer

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.width = canvas.width;
    this.height = canvas.height;
    this.camera = new ChaseCamera(this.width, this.height);
    this.trailLeft = [];
    this.trailRight = [];
  }

  polygon(points, fill, stroke = null, lineWidth = 1) {
    const ctx = this.ctx;
    ctx.beginPath();
    ctx.moveTo(points[0].x, points[0].y);
    for (let i = 1; i < points.length; i++) ctx.lineTo(points[i].x, points[i].y);
    ctx.closePath();
    if (fill) {
      ctx.fillStyle = fill;
      ctx.fill();
    }
    if (stroke) {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = lineWidth;
      ctx.stroke();
    }
  }

  /**
   * Draw one frame.
   * state: { plane, ringsCleared, nextRing, time, message }
   */
  draw(state) {
    const { plane, time } = state;
    this.camera.follow(plane, time);
    this.drawSky(time);
    this.drawClouds(time, true);
    this.drawSea(time);
    this.drawTerrain();
    this.drawRunway(time, plane);
    this.drawGlitter(time);
    this.drawBoats(time);
    this.drawTownAndTrees();
    this.drawLighthouse(time);
    this.drawRings(state);
    this.updateTrails(plane);
    this.drawTrails();
    this.drawShadow(plane);
    this.drawAircraft(plane, time, state);
    this.drawBirds(time);
    this.drawGrade();
  }

  // ---------------------------------------------------------- sky and sea

  horizonY() {
    const fwd = headingVector(this.camera.headingDeg * DEG);
    const point = this.camera.project([
      this.camera.pos[0] + fwd[0] * 9000,
      0,
      this.camera.pos[2] + fwd[2] * 9000,
    ]);
    return point ? point.y : this.height * 0.52;
  }

  drawSky(time) {
    const ctx = this.ctx;
    const horizon = this.horizonY();
    const sky = ctx.createLinearGradient(0, 0, 0, Math.max(horizon, 1));
    sky.addColorStop(0, "#1d2c55");
    sky.addColorStop(0.34, "#3d4a7d");
    sky.addColorStop(0.62, "#9a6a7e");
    sky.addColorStop(0.85, "#e08a52");
    sky.addColorStop(1, "#f7b267");
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, this.width, this.height);

    // Early stars pricking through the indigo up top.
    ctx.fillStyle = "rgba(255,244,214,0.8)";
    const rand = mulberry32(4242);
    for (let i = 0; i < 110; i++) {
      const x = rand() * this.width;
      const y = Math.pow(rand(), 1.8) * horizon * 0.55;
      const twinkle = 0.35 + 0.65 * Math.abs(Math.sin(time * 1.3 + i));
      ctx.globalAlpha = twinkle * (1 - y / (horizon * 0.6));
      ctx.fillRect(x, y, 1.6, 1.6);
    }
    ctx.globalAlpha = 1;

    // The sun: layered glow, then the disc itself.
    const sun = this.camera.projectDirection(SUN_DIR);
    if (sun && sun.x > -260 && sun.x < this.width + 260) {
      const glow = ctx.createRadialGradient(sun.x, sun.y, 0, sun.x, sun.y, 340);
      glow.addColorStop(0, "rgba(255,214,140,0.95)");
      glow.addColorStop(0.16, "rgba(255,170,84,0.55)");
      glow.addColorStop(0.55, "rgba(240,120,70,0.16)");
      glow.addColorStop(1, "rgba(240,120,70,0)");
      ctx.fillStyle = glow;
      ctx.fillRect(sun.x - 340, sun.y - 340, 680, 680);
      ctx.beginPath();
      ctx.arc(sun.x, sun.y, 34, 0, Math.PI * 2);
      ctx.fillStyle = "#ffe3ae";
      ctx.fill();
      ctx.beginPath();
      ctx.arc(sun.x, sun.y, 27, 0, Math.PI * 2);
      ctx.fillStyle = "#fff3d4";
      ctx.fill();
      this.sunScreen = sun;
    } else {
      this.sunScreen = null;
    }
  }

  drawSea(time) {
    const ctx = this.ctx;
    const horizon = this.horizonY();
    const sea = ctx.createLinearGradient(0, horizon, 0, this.height);
    sea.addColorStop(0, "#8a7f96");
    sea.addColorStop(0.12, "#4f6f8e");
    sea.addColorStop(0.45, "#2c5a78");
    sea.addColorStop(1, "#173d5c");
    ctx.fillStyle = sea;
    ctx.fillRect(0, Math.max(0, horizon), this.width, this.height);

    // The sun's glitter path: a widening amber lane toward the viewer.
    if (this.sunScreen) {
      const sx = this.sunScreen.x;
      const lane = ctx.createLinearGradient(0, horizon, 0, this.height);
      lane.addColorStop(0, "rgba(255,190,110,0.5)");
      lane.addColorStop(1, "rgba(255,150,80,0.05)");
      ctx.fillStyle = lane;
      ctx.beginPath();
      ctx.moveTo(sx - 26, horizon);
      ctx.lineTo(sx + 26, horizon);
      ctx.lineTo(sx + 190, this.height);
      ctx.lineTo(sx - 190, this.height);
      ctx.closePath();
      ctx.fill();
    }

    // Slow swell lines so the water reads as moving, not painted.
    ctx.strokeStyle = "rgba(190,220,235,0.05)";
    ctx.lineWidth = 1.4;
    for (let i = 0; i < 16; i++) {
      const t = (i / 16 + (time * 0.008) % (1 / 16)) % 1;
      const y = horizon + Math.pow(t, 1.9) * (this.height - horizon);
      const wobble = Math.sin(time * 0.6 + i * 1.7) * 14;
      ctx.beginPath();
      ctx.moveTo(-20, y);
      ctx.bezierCurveTo(
        this.width * 0.3, y + wobble,
        this.width * 0.7, y - wobble,
        this.width + 20, y,
      );
      ctx.stroke();
    }
  }

  drawGlitter(time) {
    const ctx = this.ctx;
    ctx.lineCap = "round";
    for (const point of GLITTER) {
      const p = this.camera.project([point.x, 0.6, point.z]);
      if (!p || p.x < -40 || p.x > this.width + 40 || p.y < 0 || p.y > this.height) continue;
      const sparkle = 0.5 + 0.5 * Math.sin(time * 2.6 + point.phase);
      if (sparkle < 0.55) continue;
      const len = clamp(point.len * p.scale * 0.8, 3, 38);
      ctx.strokeStyle = `rgba(255,205,130,${0.22 + sparkle * 0.5})`;
      ctx.lineWidth = clamp(p.scale * 1.6, 0.8, 2.6);
      ctx.beginPath();
      ctx.moveTo(p.x - len / 2, p.y);
      ctx.lineTo(p.x + len / 2, p.y);
      ctx.stroke();
    }
  }

  drawClouds(time, farLayer) {
    const ctx = this.ctx;
    const sorted = CLOUDS
      .map((cloud) => ({ cloud, dist: Math.hypot(cloud.x - this.camera.pos[0], cloud.z - this.camera.pos[2]) }))
      .sort((a, b) => b.dist - a.dist);
    for (const { cloud, dist } of sorted) {
      if (farLayer && dist < 2600) continue;
      if (!farLayer && dist >= 2600) continue;
      const driftX = ((time * cloud.drift) % 400) - 200;
      const p = this.camera.project([cloud.x + driftX, cloud.y, cloud.z]);
      if (!p) continue;
      const w = Math.min(cloud.size * p.scale, 470);
      if (w < 26 || p.x < -w || p.x > this.width + w || p.y < -w * 0.5 || p.y > this.height) continue;
      const rand = mulberry32(cloud.seed);
      const alpha = clamp(0.95 - dist / 9000, 0.28, 0.66);
      // Mauve bellies first, cream tops, then a lit amber rim.
      for (const layer of [
        { dy: 0.10, colour: `rgba(122,92,120,${alpha * 0.75})` },
        { dy: 0.0, colour: `rgba(250,226,196,${alpha})` },
        { dy: -0.07, colour: `rgba(255,240,216,${alpha * 0.9})` },
      ]) {
        ctx.fillStyle = layer.colour;
        const local = mulberry32(cloud.seed);
        for (let i = 0; i < cloud.puffs; i++) {
          const px = p.x + (local() - 0.5) * w * 0.86;
          const py = p.y + (local() - 0.5) * w * 0.16 + w * layer.dy;
          const rx = w * (0.16 + local() * 0.2);
          const ry = rx * 0.42;
          ctx.beginPath();
          ctx.ellipse(px, py, rx, ry, 0, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      void rand;
    }
  }

  // ---------------------------------------------------------- terrain

  drawTerrain() {
    const ctx = this.ctx;
    const plane = this.camera.pos;
    const step = 118;
    const radius = 2550;
    const centreX = Math.round(plane[0] / step) * step;
    const centreZ = Math.round(plane[2] / step) * step;
    const quads = [];
    for (let gx = -radius; gx < radius; gx += step) {
      for (let gz = -radius; gz < radius; gz += step) {
        const x0 = centreX + gx;
        const z0 = centreZ + gz;
        const corners = [
          [x0, z0], [x0 + step, z0], [x0 + step, z0 + step], [x0, z0 + step],
        ];
        const heights = corners.map(([x, z]) => terrainHeight(x, z));
        const avg = (heights[0] + heights[1] + heights[2] + heights[3]) / 4;
        if (avg < -3 && Math.max(...heights) < 0.4) continue; // open water
        const midX = x0 + step / 2;
        const midZ = z0 + step / 2;
        const dist = Math.hypot(midX - plane[0], midZ - plane[2]);
        if (dist > radius + step) continue;
        const points = corners.map(([x, z], i) =>
          this.camera.project([x, Math.max(heights[i], -1.5), z]));
        if (points.some((p) => p === null)) continue;
        if (points.every((p) => p.x < -80 || p.x > this.width + 80 || p.y < -80 || p.y > this.height + 80)) continue;
        const slope = clamp(
          (Math.max(...heights) - Math.min(...heights)) / step, 0, 1);
        // Warm key light from the west: west-facing slopes glow.
        const westness = clamp((heights[1] + heights[2] - heights[0] - heights[3]) / (step * 0.9), -1, 1);
        quads.push({ points, avg, slope, dist, midX, midZ, westness });
      }
    }
    quads.sort((a, b) => b.dist - a.dist);
    for (const quad of quads) {
      const variation = groundVariation(quad.midX, quad.midZ);
      let colour = terrainColour(quad.avg, quad.slope, variation);
      // Golden-hour wash, stronger far away (aerial perspective).
      const haze = clamp(quad.dist / 3400, 0, 0.62);
      colour = mixRgb(colour, [232, 164, 116], haze * 0.55);
      const lit = 1 + quad.westness * 0.14;
      colour = colour.map((c) => clamp(Math.round(c * lit), 0, 255));
      this.polygon(quad.points, css(colour), css(colour), 1);
      // Foam fringe where land meets the sea.
      if (quad.avg > -2 && quad.avg < 3.2) {
        this.polygon(quad.points, null, "rgba(255,240,214,0.35)", 1.6);
      }
    }
  }

  // ---------------------------------------------------------- airfield

  drawRunway(time, plane) {
    const ctx = this.ctx;
    const { x: cx, z: cz, length, width, elevation } = AIRFIELD;
    const y = elevation + 0.6;
    const z0 = cz - length / 2;
    const z1 = cz + length / 2;
    const quad = (x0, zz0, x1, zz1, yy = y) => {
      const points = [
        this.camera.project([x0, yy, zz0]),
        this.camera.project([x1, yy, zz0]),
        this.camera.project([x1, yy, zz1]),
        this.camera.project([x0, yy, zz1]),
      ];
      return points.some((p) => p === null) ? null : points;
    };

    // Apron and taxiway first, so the strip paints over their joins.
    const apron = quad(cx + width / 2, cz - 430, cx + 210, cz - 60, y - 0.15);
    if (apron) this.polygon(apron, "#5d6068");
    const taxi = quad(cx, cz - 300, cx + 150, cz - 262, y - 0.1);
    if (taxi) this.polygon(taxi, "#565a63");

    // Grass shoulder, then asphalt.
    const shoulder = quad(cx - width / 2 - 16, z0 - 26, cx + width / 2 + 16, z1 + 26, y - 0.2);
    if (shoulder) this.polygon(shoulder, "#6d8a4e");
    const strip = quad(cx - width / 2, z0, cx + width / 2, z1);
    if (!strip) return;
    const asphalt = ctx.createLinearGradient(strip[0].x, strip[0].y, strip[2].x, strip[2].y);
    asphalt.addColorStop(0, "#3c4048");
    asphalt.addColorStop(1, "#2e323a");
    this.polygon(strip, asphalt);

    // Edge lines.
    for (const side of [-1, 1]) {
      const a = this.camera.project([cx + side * (width / 2 - 2.4), y + 0.1, z0 + 8]);
      const b = this.camera.project([cx + side * (width / 2 - 2.4), y + 0.1, z1 - 8]);
      if (a && b) {
        ctx.strokeStyle = "rgba(246,240,220,0.85)";
        ctx.lineWidth = clamp(a.scale * 1.1, 1, 3);
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
      }
    }

    // Threshold piano keys at both ends.
    for (const endZ of [z0 + 16, z1 - 62]) {
      for (let i = 0; i < 8; i++) {
        const x = cx - width / 2 + 6 + i * ((width - 12) / 8);
        const key = quad(x, endZ, x + 3.4, endZ + 46, y + 0.12);
        if (key) this.polygon(key, "rgba(250,246,230,0.95)");
      }
    }

    // Centreline dashes.
    for (let z = z0 + 96; z < z1 - 96; z += 62) {
      const dash = quad(cx - 1.1, z, cx + 1.1, z + 34, y + 0.12);
      if (dash) this.polygon(dash, "rgba(250,246,230,0.9)");
    }

    // Touchdown-zone bars.
    for (const side of [-1, 1]) {
      for (let i = 0; i < 3; i++) {
        const bar = quad(
          cx + side * 13 - 2, z0 + 150 + i * 56,
          cx + side * 13 + 2, z0 + 182 + i * 56, y + 0.12);
        if (bar) this.polygon(bar, "rgba(250,246,230,0.8)");
      }
    }

    // Edge lights: warm beads marching into the dusk.
    for (let z = z0; z <= z1; z += 85) {
      for (const side of [-1, 1]) {
        const p = this.camera.project([cx + side * (width / 2 + 4), y + 1.2, z]);
        if (!p) continue;
        const r = clamp(p.scale * 2.2, 1.2, 5);
        const glow = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, r * 3.4);
        glow.addColorStop(0, "rgba(255,224,150,0.95)");
        glow.addColorStop(1, "rgba(255,190,90,0)");
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.arc(p.x, p.y, r * 3.4, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = "#ffe9b0";
        ctx.beginPath();
        ctx.arc(p.x, p.y, r * 0.55, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Approach light gantry south of the threshold: a ladder of white
    // strobes running toward the arriving pilot, sequenced like rain.
    for (let i = 1; i <= 7; i++) {
      const z = z0 - i * 62;
      const p = this.camera.project([cx, y + 2.5, z]);
      if (!p) continue;
      const flash = Math.pow(0.5 + 0.5 * Math.sin(time * 5.2 - i * 0.9), 3);
      const r = clamp(p.scale * (2 + flash * 5), 1.4, 9);
      ctx.fillStyle = `rgba(255,252,235,${0.35 + flash * 0.65})`;
      ctx.beginPath();
      ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
      ctx.fill();
      const barL = this.camera.project([cx - 13, y + 2.5, z]);
      const barR = this.camera.project([cx + 13, y + 2.5, z]);
      if (barL && barR && i % 2 === 0) {
        ctx.strokeStyle = `rgba(255,240,200,${0.25 + flash * 0.5})`;
        ctx.lineWidth = clamp(p.scale * 1.4, 1, 3);
        ctx.beginPath();
        ctx.moveTo(barL.x, barL.y);
        ctx.lineTo(barR.x, barR.y);
        ctx.stroke();
      }
    }

    // PAPI lights beside the touchdown zone, red/white by glidepath.
    const glide = plane ? Math.atan2(plane.y - y, Math.max(60, z0 + 220 - plane.z)) / DEG : 3;
    for (let i = 0; i < 4; i++) {
      const p = this.camera.project([cx - width / 2 - 14 - i * 7, y + 1.6, z0 + 220]);
      if (!p) continue;
      const white = glide > 2.4 + i * 0.45;
      ctx.fillStyle = white ? "#fff6dd" : "#ff4a3d";
      const r = clamp(p.scale * 2.6, 1.6, 6);
      ctx.beginPath();
      ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
      ctx.fill();
    }

    // Windsock: pole, orange cone streaming in the evening breeze.
    const sockBase = this.camera.project([cx + 74, y, cz - 210]);
    const sockTop = this.camera.project([cx + 74, y + 17, cz - 210]);
    if (sockBase && sockTop) {
      ctx.strokeStyle = "#e8e2d2";
      ctx.lineWidth = clamp(sockTop.scale * 1.6, 1, 3);
      ctx.beginPath();
      ctx.moveTo(sockBase.x, sockBase.y);
      ctx.lineTo(sockTop.x, sockTop.y);
      ctx.stroke();
      const wave = Math.sin(time * 3.1) * 3;
      const s = clamp(sockTop.scale, 0.2, 2.4);
      ctx.fillStyle = "#f07830";
      ctx.beginPath();
      ctx.moveTo(sockTop.x, sockTop.y - 3 * s);
      ctx.lineTo(sockTop.x + 26 * s, sockTop.y + wave * s);
      ctx.lineTo(sockTop.x, sockTop.y + 4 * s);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = "#fdf6e3";
      ctx.beginPath();
      ctx.moveTo(sockTop.x + 9 * s, sockTop.y - 1.8 * s);
      ctx.lineTo(sockTop.x + 16 * s, sockTop.y + wave * 0.6 * s);
      ctx.lineTo(sockTop.x + 9 * s, sockTop.y + 2.6 * s);
      ctx.closePath();
      ctx.fill();
    }
  }

  // ---------------------------------------------------------- town, trees, boats

  drawBox(building) {
    const ctx = this.ctx;
    const { x, z, w, d, h, base } = building;
    const x0 = x - w / 2;
    const x1 = x + w / 2;
    const z0 = z - d / 2;
    const z1 = z + d / 2;
    const top = base + h;
    const corner = (cx, cy, cz) => this.camera.project([cx, cy, cz]);
    const roof = [corner(x0, top, z0), corner(x1, top, z0), corner(x1, top, z1), corner(x0, top, z1)];
    if (roof.some((p) => p === null)) return;
    const cam = this.camera.pos;
    const faces = [];
    if (cam[2] < z) faces.push({ pts: [corner(x0, base, z0), corner(x1, base, z0), corner(x1, top, z0), corner(x0, top, z0)], shade: 0.82, axis: "z", fixed: z0 });
    else faces.push({ pts: [corner(x1, base, z1), corner(x0, base, z1), corner(x0, top, z1), corner(x1, top, z1)], shade: 0.96, axis: "z", fixed: z1 });
    if (cam[0] < x) faces.push({ pts: [corner(x0, base, z1), corner(x0, base, z0), corner(x0, top, z0), corner(x0, top, z1)], shade: 1.08, axis: "x", fixed: x0 });
    else faces.push({ pts: [corner(x1, base, z0), corner(x1, base, z1), corner(x1, top, z1), corner(x1, top, z0)], shade: 0.7, axis: "x", fixed: x1 });

    for (const face of faces) {
      if (face.pts.some((p) => p === null)) continue;
      const wall = hexRgb(building.wall).map((c) => clamp(Math.round(c * face.shade), 0, 255));
      this.polygon(face.pts, css(wall));
      // Lit windows: a seeded grid interpolated across the face.
      const cols = Math.max(2, Math.floor((face.axis === "z" ? w : d) / 13));
      const rows = Math.max(1, Math.floor(h / 15));
      const scale = roof[0].scale;
      if (scale < 0.24) continue;
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const lit = hash2(building.seed + r * 31, c * 17 + (face.axis === "x" ? 7 : 0));
          if (lit < 0.34) continue;
          const u = (c + 0.5) / cols;
          const v = (r + 0.55) / rows;
          const bottom = {
            x: lerp(face.pts[0].x, face.pts[1].x, u),
            y: lerp(face.pts[0].y, face.pts[1].y, u),
          };
          const topP = {
            x: lerp(face.pts[3].x, face.pts[2].x, u),
            y: lerp(face.pts[3].y, face.pts[2].y, u),
          };
          const wx = lerp(bottom.x, topP.x, v);
          const wy = lerp(bottom.y, topP.y, v);
          const size = clamp(scale * 6.2, 1.8, 9);
          ctx.fillStyle = lit > 0.82 ? "rgba(255,214,140,0.98)" : "rgba(255,196,110,0.85)";
          ctx.fillRect(wx - size / 2, wy - size * 0.7, size, size * 1.4);
        }
      }
    }

    // Roof slab with a slight overhang shadow line.
    this.polygon(roof, building.roof, "rgba(70,40,30,0.35)", 1);
    if (building.tower) {
      const apex = corner(x, top + 44, z);
      if (apex) {
        this.polygon([roof[0], roof[1], apex], "#4d5f7d");
        this.polygon([roof[1], roof[2], apex], "#5d6f8e");
        this.polygon([roof[2], roof[3], apex], "#42536f");
        ctx.fillStyle = "#ffd98a";
        ctx.beginPath();
        ctx.arc(apex.x, apex.y, clamp(apex.scale * 3, 1.6, 5), 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  drawTownAndTrees() {
    const ctx = this.ctx;
    const cam = this.camera.pos;
    const drawables = [];
    for (const building of [...TOWN, ...HANGARS.map((hgr) => ({
      ...hgr, base: AIRFIELD.elevation, seed: 9000 + hgr.z, tower: false,
    }))]) {
      const dist = Math.hypot(building.x - cam[0], building.z - cam[2]);
      if (dist < 4200) drawables.push({ kind: "building", item: building, dist });
    }
    for (const tree of TREES) {
      const dx = tree.x - cam[0];
      const dz = tree.z - cam[2];
      const dist = Math.hypot(dx, dz);
      if (dist > 2500 || dist < 24) continue;
      drawables.push({ kind: "tree", item: tree, dist });
    }
    drawables.sort((a, b) => b.dist - a.dist);
    for (const entry of drawables) {
      if (entry.kind === "building") {
        this.drawBox(entry.item);
        continue;
      }
      const tree = entry.item;
      const base = this.camera.project([tree.x, tree.y, tree.z]);
      if (!base || base.x < -30 || base.x > this.width + 30 || base.y < -40 || base.y > this.height + 30) continue;
      const hPx = tree.size * base.scale;
      if (hPx < 3) continue;
      const wPx = hPx * 0.42;
      const lean = tree.lean * hPx;
      const greens = ["#2c5238", "#356040", "#406e45", "#4c7a4a"];
      const green = greens[Math.floor(tree.tone * greens.length) % greens.length];
      ctx.fillStyle = "#5a4230";
      ctx.fillRect(base.x - hPx * 0.03, base.y - hPx * 0.16, hPx * 0.06, hPx * 0.16);
      // Three stacked skirts of pine, warm rim on the sun side.
      for (let tier = 0; tier < 3; tier++) {
        const t = tier / 3;
        const tierBaseY = base.y - hPx * (0.12 + t * 0.5);
        const tierTopY = base.y - hPx * (0.52 + t * 0.42);
        const tierW = wPx * (1 - t * 0.34);
        ctx.fillStyle = green;
        ctx.beginPath();
        ctx.moveTo(base.x - tierW / 2, tierBaseY);
        ctx.lineTo(base.x + lean + tierW * 0.08, tierTopY);
        ctx.lineTo(base.x + tierW / 2, tierBaseY);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = "rgba(255,178,102,0.20)";
        ctx.beginPath();
        ctx.moveTo(base.x - tierW / 2, tierBaseY);
        ctx.lineTo(base.x + lean + tierW * 0.08, tierTopY);
        ctx.lineTo(base.x - tierW * 0.08, tierBaseY);
        ctx.closePath();
        ctx.fill();
      }
    }
  }

  drawBoats(time) {
    const ctx = this.ctx;
    for (const boat of BOATS) {
      const bob = Math.sin(time * 0.9 + boat.x * 0.01) * 0.7;
      const base = this.camera.project([boat.x, bob, boat.z]);
      if (!base || base.scale < 0.05) continue;
      const s = boat.size * base.scale;
      if (s < 4) continue;
      // Hull.
      ctx.fillStyle = "#6e4a38";
      ctx.beginPath();
      ctx.moveTo(base.x - s * 0.62, base.y);
      ctx.lineTo(base.x + s * 0.62, base.y);
      ctx.lineTo(base.x + s * 0.4, base.y + s * 0.2);
      ctx.lineTo(base.x - s * 0.4, base.y + s * 0.2);
      ctx.closePath();
      ctx.fill();
      // Mast and two sails catching the last light.
      ctx.strokeStyle = "#4a3828";
      ctx.lineWidth = Math.max(1, s * 0.045);
      ctx.beginPath();
      ctx.moveTo(base.x, base.y);
      ctx.lineTo(base.x, base.y - s * 1.55);
      ctx.stroke();
      ctx.fillStyle = "rgba(253,244,222,0.96)";
      ctx.beginPath();
      ctx.moveTo(base.x + s * 0.05, base.y - s * 1.5);
      ctx.lineTo(base.x + s * 0.05, base.y - s * 0.08);
      ctx.lineTo(base.x + s * 0.58, base.y - s * 0.1);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = "rgba(244,220,188,0.92)";
      ctx.beginPath();
      ctx.moveTo(base.x - s * 0.05, base.y - s * 1.34);
      ctx.lineTo(base.x - s * 0.05, base.y - s * 0.08);
      ctx.lineTo(base.x - s * 0.46, base.y - s * 0.1);
      ctx.closePath();
      ctx.fill();
      // Wake shimmer.
      ctx.strokeStyle = "rgba(220,238,244,0.35)";
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.ellipse(base.x, base.y + s * 0.26, s * 0.8, s * 0.1, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  drawLighthouse(time) {
    const ctx = this.ctx;
    const { x, z, base, height } = LIGHTHOUSE;
    const bottom = this.camera.project([x, base, z]);
    const top = this.camera.project([x, base + height, z]);
    if (!bottom || !top || bottom.scale < 0.04) return;
    const w = clamp(height * 0.16 * bottom.scale, 2, 26);
    // Rotating beam, drawn under the lamp so it sweeps the water.
    const beamAngle = time * 0.55;
    const beamEnd = this.camera.project([
      x + Math.cos(beamAngle) * 1500,
      base + height - 26,
      z + Math.sin(beamAngle) * 1500,
    ]);
    if (beamEnd) {
      const beam = ctx.createLinearGradient(top.x, top.y, beamEnd.x, beamEnd.y);
      beam.addColorStop(0, "rgba(255,236,180,0.5)");
      beam.addColorStop(1, "rgba(255,236,180,0)");
      ctx.fillStyle = beam;
      ctx.beginPath();
      ctx.moveTo(top.x, top.y);
      ctx.lineTo(beamEnd.x, beamEnd.y - 34);
      ctx.lineTo(beamEnd.x, beamEnd.y + 34);
      ctx.closePath();
      ctx.fill();
    }
    // Banded tower.
    const bands = 5;
    for (let i = 0; i < bands; i++) {
      const t0 = i / bands;
      const t1 = (i + 1) / bands;
      const y0 = lerp(bottom.y, top.y, t0);
      const y1 = lerp(bottom.y, top.y, t1);
      const w0 = w * (1 - t0 * 0.36);
      const w1 = w * (1 - t1 * 0.36);
      ctx.fillStyle = i % 2 === 0 ? "#c84a3c" : "#f6ecd8";
      ctx.beginPath();
      ctx.moveTo(bottom.x - w0 / 2, y0);
      ctx.lineTo(bottom.x + w0 / 2, y0);
      ctx.lineTo(bottom.x + w1 / 2, y1);
      ctx.lineTo(bottom.x - w1 / 2, y1);
      ctx.closePath();
      ctx.fill();
    }
    // Lamp room and glow.
    ctx.fillStyle = "#33415c";
    ctx.fillRect(top.x - w * 0.42, top.y - w * 0.5, w * 0.84, w * 0.55);
    const lampGlow = ctx.createRadialGradient(top.x, top.y - w * 0.22, 0, top.x, top.y - w * 0.22, w * 2.6);
    lampGlow.addColorStop(0, "rgba(255,240,190,0.95)");
    lampGlow.addColorStop(1, "rgba(255,220,150,0)");
    ctx.fillStyle = lampGlow;
    ctx.beginPath();
    ctx.arc(top.x, top.y - w * 0.22, w * 2.6, 0, Math.PI * 2);
    ctx.fill();
  }

  // ---------------------------------------------------------- rings

  ringPoints(ring, segments = 44) {
    const dir = headingVector(ring.dirDeg * DEG);
    const right = rightVector(ring.dirDeg * DEG);
    const up = cross(dir, right);
    const points = [];
    for (let i = 0; i < segments; i++) {
      const a = (i / segments) * Math.PI * 2;
      const px = ring.x + (right[0] * Math.cos(a) + up[0] * Math.sin(a)) * ring.radius;
      const py = ring.y + (right[1] * Math.cos(a) + up[1] * Math.sin(a)) * ring.radius;
      const pz = ring.z + (right[2] * Math.cos(a) + up[2] * Math.sin(a)) * ring.radius;
      points.push(this.camera.project([px, py, pz]));
    }
    return points;
  }

  drawRings(state) {
    const ctx = this.ctx;
    const cam = this.camera.pos;
    const order = RINGS
      .map((ring, index) => ({ ring, index, dist: Math.hypot(ring.x - cam[0], ring.z - cam[2]) }))
      .sort((a, b) => b.dist - a.dist);
    for (const { ring, index, dist } of order) {
      if (dist > 5200) continue;
      if (index < state.ringsCleared && dist > 1500) continue;
      if (index > state.nextRing + 2) continue;
      const centre = this.camera.project([ring.x, ring.y, ring.z]);
      if (!centre) continue;
      const cleared = index < state.ringsCleared;
      const isNext = index === state.nextRing;
      const pulse = isNext ? 0.5 + 0.5 * Math.sin(state.time * 3.4) : 0;
      const points = this.ringPoints(ring);
      if (points.some((p) => p === null)) continue;
      const colour = cleared
        ? "110,230,160"
        : isNext
          ? "255,176,66"
          : "96,214,232";
      const baseAlpha = cleared ? 0.32 : isNext ? 0.95 : 0.62;

      // Beacon column under the next ring so it can be found in a bank.
      if (isNext) {
        const ground = this.camera.project([ring.x, Math.max(0, terrainHeight(ring.x, ring.z)), ring.z]);
        if (ground) {
          const beamGrad = ctx.createLinearGradient(centre.x, centre.y, ground.x, ground.y);
          beamGrad.addColorStop(0, `rgba(${colour},${0.20 + pulse * 0.12})`);
          beamGrad.addColorStop(1, `rgba(${colour},0)`);
          ctx.fillStyle = beamGrad;
          const halfW = clamp(ring.radius * centre.scale * 0.5, 4, 90);
          ctx.beginPath();
          ctx.moveTo(centre.x - halfW, centre.y);
          ctx.lineTo(centre.x + halfW, centre.y);
          ctx.lineTo(ground.x + halfW * 0.4, ground.y);
          ctx.lineTo(ground.x - halfW * 0.4, ground.y);
          ctx.closePath();
          ctx.fill();
        }
      }

      // Glassy disc, then layered glowing rim.
      ctx.beginPath();
      points.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
      ctx.closePath();
      ctx.fillStyle = `rgba(${colour},${cleared ? 0.04 : isNext ? 0.10 + pulse * 0.05 : 0.06})`;
      ctx.fill();
      const rimWidth = clamp(centre.scale * (isNext ? 7.5 : 5), 1.6, 15);
      for (const pass of [
        { width: rimWidth * 2.6, alpha: baseAlpha * 0.18 },
        { width: rimWidth * 1.5, alpha: baseAlpha * 0.4 },
        { width: rimWidth, alpha: baseAlpha },
        { width: Math.max(1, rimWidth * 0.38), alpha: Math.min(1, baseAlpha + 0.25) },
      ]) {
        ctx.beginPath();
        points.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
        ctx.closePath();
        ctx.strokeStyle = `rgba(${colour},${pass.alpha})`;
        ctx.lineWidth = pass.width;
        ctx.stroke();
      }

      // Chevrons on the rim pointing the way through.
      if (!cleared && centre.scale > 0.16) {
        ctx.fillStyle = `rgba(${colour},0.95)`;
        for (let k = 0; k < 4; k++) {
          const p = points[Math.floor((k / 4) * points.length + points.length / 8) % points.length];
          const s = clamp(centre.scale * 9, 3, 13);
          ctx.beginPath();
          ctx.moveTo(p.x, p.y - s);
          ctx.lineTo(p.x + s * 0.8, p.y + s * 0.7);
          ctx.lineTo(p.x - s * 0.8, p.y + s * 0.7);
          ctx.closePath();
          ctx.fill();
        }
      }

      // Number badge at the top of the ring.
      const top = points[Math.floor(points.length / 4)];
      if (top && centre.scale > 0.12 && index <= state.nextRing + 1) {
        const r = clamp(centre.scale * 15, 9, 19);
        ctx.beginPath();
        ctx.arc(top.x, top.y - r * 0.4, r, 0, Math.PI * 2);
        ctx.fillStyle = cleared ? "rgba(24,80,52,0.9)" : isNext ? "rgba(146,78,10,0.92)" : "rgba(16,70,92,0.88)";
        ctx.fill();
        ctx.strokeStyle = `rgba(${colour},0.95)`;
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.fillStyle = "#fff7e6";
        ctx.font = `700 ${Math.round(r * 1.05)}px "Segoe UI", Arial, sans-serif`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(cleared ? "✓" : String(index + 1), top.x, top.y - r * 0.38);
      }
    }
  }

  // ---------------------------------------------------------- aircraft

  updateTrails(plane) {
    const heading = plane.headingDeg * DEG;
    const right = rightVector(heading);
    const roll = plane.rollDeg * DEG;
    for (const [trail, side] of [[this.trailLeft, -1], [this.trailRight, 1]]) {
      const tip = [
        plane.x + right[0] * side * 17 * Math.cos(roll),
        plane.y - Math.sin(roll) * side * 17 + 0.4,
        plane.z + right[2] * side * 17 * Math.cos(roll),
      ];
      trail.push(tip);
      if (trail.length > 90) trail.shift();
    }
  }

  drawTrails() {
    const ctx = this.ctx;
    for (const trail of [this.trailLeft, this.trailRight]) {
      for (let i = 1; i < trail.length; i++) {
        const a = this.camera.project(trail[i - 1]);
        const b = this.camera.project(trail[i]);
        if (!a || !b) continue;
        const t = i / trail.length;
        ctx.strokeStyle = `rgba(255,244,226,${t * 0.34})`;
        ctx.lineWidth = 1 + t * 5;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
      }
    }
  }

  drawShadow(plane) {
    const ctx = this.ctx;
    const groundY = Math.max(0.5, terrainHeight(plane.x, plane.z) + 0.8);
    const altitude = plane.y - groundY;
    if (altitude > 520) return;
    const p = this.camera.project([plane.x, groundY, plane.z]);
    if (!p) return;
    const alpha = clamp(0.34 - altitude / 1600, 0.05, 0.34);
    const w = clamp(46 * p.scale, 8, 120);
    ctx.fillStyle = `rgba(16,26,40,${alpha})`;
    ctx.beginPath();
    ctx.ellipse(p.x, p.y, w, w * 0.24, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(p.x, p.y, w * 0.3, w * 0.42, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  /**
   * The courier jet, drawn from behind and above: cream fuselage,
   * amber cheatline, swept wings with orange tips, twin nacelles,
   * glass canopy, blinking nav lights and a registration on the wing.
   */
  drawAircraft(plane, time, state = {}) {
    const ctx = this.ctx;
    const centre = this.camera.project([plane.x, plane.y, plane.z]);
    if (!centre) return;
    const cx = centre.x;
    const cy = centre.y + (state.mode === "title" ? 122 : 10); // title card sits above the jet
    const roll = plane.rollDeg * DEG;
    const bob = Math.sin(time * 2.1) * 1.6;
    const scale = 0.94;

    ctx.save();
    ctx.translate(cx, cy + bob);
    ctx.rotate(roll);
    ctx.scale(scale, scale);

    const wing = (side) => {
      // Swept wing with a gentle dihedral break.
      const grad = ctx.createLinearGradient(0, -20, side * 185, 55);
      grad.addColorStop(0, "#f4e8d2");
      grad.addColorStop(0.55, "#e9d7b8");
      grad.addColorStop(1, "#d9bd94");
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(side * 24, -26);
      ctx.quadraticCurveTo(side * 105, -2, side * 182, 26);
      ctx.lineTo(side * 188, 40);
      ctx.quadraticCurveTo(side * 110, 44, side * 28, 40);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = "rgba(120,84,50,0.45)";
      ctx.lineWidth = 1.4;
      ctx.stroke();
      // Orange tip cap.
      ctx.fillStyle = "#e86a2e";
      ctx.beginPath();
      ctx.moveTo(side * 158, 17);
      ctx.lineTo(side * 182, 26);
      ctx.lineTo(side * 188, 40);
      ctx.lineTo(side * 162, 41);
      ctx.closePath();
      ctx.fill();
      // Aileron and flap hinge lines.
      ctx.strokeStyle = "rgba(120,84,50,0.5)";
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(side * 66, 38);
      ctx.quadraticCurveTo(side * 118, 40, side * 166, 38);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(side * 104, 8);
      ctx.lineTo(side * 108, 39);
      ctx.stroke();
      // Winglet flicking up at the tip.
      ctx.fillStyle = "#d95f26";
      ctx.beginPath();
      ctx.moveTo(side * 182, 26);
      ctx.lineTo(side * 196, 6);
      ctx.lineTo(side * 198, 22);
      ctx.lineTo(side * 188, 40);
      ctx.closePath();
      ctx.fill();
    };
    wing(-1);
    wing(1);

    // Registration on the right wing, readable in the cover shot.
    ctx.save();
    ctx.translate(96, 24);
    ctx.rotate(0.1);
    ctx.fillStyle = "rgba(74,52,36,0.82)";
    ctx.font = "700 17px \"Segoe UI\", Arial, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("AC-07", 0, 0);
    ctx.restore();

    // Courier emblem on the left wing: a ring with a chevron wing.
    ctx.save();
    ctx.translate(-98, 22);
    ctx.strokeStyle = "#c65a28";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(0, 0, 15, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = "#c65a28";
    ctx.beginPath();
    ctx.moveTo(-11, 4);
    ctx.lineTo(0, -7);
    ctx.lineTo(11, 4);
    ctx.lineTo(4, 4);
    ctx.lineTo(0, -1);
    ctx.lineTo(-4, 4);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    // Twin engine nacelles slung under the wings.
    for (const side of [-1, 1]) {
      const ex = side * 74;
      const bodyGrad = ctx.createLinearGradient(ex - 13, -34, ex + 13, 48);
      bodyGrad.addColorStop(0, "#efe0c4");
      bodyGrad.addColorStop(0.6, "#dec9a4");
      bodyGrad.addColorStop(1, "#c3a87e");
      ctx.fillStyle = bodyGrad;
      ctx.beginPath();
      ctx.moveTo(ex - 12, -30);
      ctx.quadraticCurveTo(ex, -42, ex + 12, -30);
      ctx.lineTo(ex + 13, 34);
      ctx.quadraticCurveTo(ex, 46, ex - 13, 34);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = "rgba(120,84,50,0.5)";
      ctx.lineWidth = 1.2;
      ctx.stroke();
      // Intake lip and dark fan face.
      ctx.fillStyle = "#8a6a4c";
      ctx.beginPath();
      ctx.ellipse(ex, -31, 11.5, 6.5, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#22262e";
      ctx.beginPath();
      ctx.ellipse(ex, -31, 8.6, 4.6, 0, 0, Math.PI * 2);
      ctx.fill();
      // Exhaust glow breathing with the throttle.
      const glow = 0.35 + plane.throttle * 0.65;
      const flicker = 0.9 + 0.1 * Math.sin(time * 31 + side);
      const exhaust = ctx.createRadialGradient(ex, 42, 0, ex, 42, 20 * glow * flicker);
      exhaust.addColorStop(0, `rgba(255,214,150,${0.9 * glow})`);
      exhaust.addColorStop(0.45, `rgba(255,140,60,${0.55 * glow})`);
      exhaust.addColorStop(1, "rgba(255,110,40,0)");
      ctx.fillStyle = exhaust;
      ctx.beginPath();
      ctx.ellipse(ex, 46, 11, 17 * glow * flicker, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#3a3f47";
      ctx.beginPath();
      ctx.ellipse(ex, 38, 9.5, 5.4, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    // Horizontal stabiliser at the tail.
    for (const side of [-1, 1]) {
      const grad = ctx.createLinearGradient(0, 66, side * 84, 96);
      grad.addColorStop(0, "#efdfc2");
      grad.addColorStop(1, "#d3b98f");
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(side * 10, 68);
      ctx.lineTo(side * 82, 86);
      ctx.lineTo(side * 86, 97);
      ctx.lineTo(side * 12, 92);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = "rgba(120,84,50,0.45)";
      ctx.lineWidth = 1.2;
      ctx.stroke();
      ctx.fillStyle = "#e86a2e";
      ctx.beginPath();
      ctx.moveTo(side * 68, 82);
      ctx.lineTo(side * 82, 86);
      ctx.lineTo(side * 86, 97);
      ctx.lineTo(side * 70, 94);
      ctx.closePath();
      ctx.fill();
    }

    // Fuselage: a long cream teardrop, nose away from the viewer.
    const fuselage = ctx.createLinearGradient(-30, 0, 30, 0);
    fuselage.addColorStop(0, "#d8c096");
    fuselage.addColorStop(0.28, "#f6ead0");
    fuselage.addColorStop(0.52, "#fff6e0");
    fuselage.addColorStop(0.78, "#eedcb9");
    fuselage.addColorStop(1, "#c9ab7e");
    ctx.fillStyle = fuselage;
    ctx.beginPath();
    ctx.moveTo(0, -118);
    ctx.bezierCurveTo(17, -104, 27, -66, 28, -18);
    ctx.bezierCurveTo(28, 34, 20, 78, 9, 102);
    ctx.quadraticCurveTo(0, 110, -9, 102);
    ctx.bezierCurveTo(-20, 78, -28, 34, -28, -18);
    ctx.bezierCurveTo(-27, -66, -17, -104, 0, -118);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = "rgba(120,84,50,0.5)";
    ctx.lineWidth = 1.4;
    ctx.stroke();

    // Amber cheatlines sweeping nose to tail.
    for (const side of [-1, 1]) {
      ctx.strokeStyle = "#e86a2e";
      ctx.lineWidth = 5;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(side * 13, -96);
      ctx.bezierCurveTo(side * 24, -52, side * 24, 6, side * 15, 74);
      ctx.stroke();
      ctx.strokeStyle = "#2e6f7e";
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.moveTo(side * 18, -88);
      ctx.bezierCurveTo(side * 27, -46, side * 27, 10, side * 18, 70);
      ctx.stroke();
    }

    // Cabin windows: a dotted line of warm portholes.
    ctx.fillStyle = "rgba(38,64,84,0.9)";
    for (let i = 0; i < 7; i++) {
      const y = -38 + i * 15;
      const spread = 21 - Math.abs(i - 2) * 1.1;
      for (const side of [-1, 1]) {
        ctx.beginPath();
        ctx.ellipse(side * spread, y, 3.1, 4.4, side * 0.22, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Glass canopy with a sunset streak across it.
    const canopy = ctx.createLinearGradient(-16, -92, 16, -34);
    canopy.addColorStop(0, "#7fb6c4");
    canopy.addColorStop(0.35, "#2e5a6e");
    canopy.addColorStop(0.72, "#18384a");
    canopy.addColorStop(1, "#e8905a");
    ctx.fillStyle = canopy;
    ctx.beginPath();
    ctx.moveTo(0, -98);
    ctx.bezierCurveTo(14, -90, 18, -64, 15, -42);
    ctx.quadraticCurveTo(0, -32, -15, -42);
    ctx.bezierCurveTo(-18, -64, -14, -90, 0, -98);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = "rgba(240,220,190,0.75)";
    ctx.lineWidth = 1.6;
    ctx.stroke();
    ctx.strokeStyle = "rgba(255,236,200,0.85)";
    ctx.lineWidth = 3;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(-8, -88);
    ctx.quadraticCurveTo(-3, -66, -6, -48);
    ctx.stroke();
    // Canopy frame spine.
    ctx.strokeStyle = "rgba(30,48,62,0.8)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, -97);
    ctx.lineTo(0, -36);
    ctx.stroke();

    // Vertical fin rising toward the viewer, courier colours.
    const fin = ctx.createLinearGradient(-8, 30, 10, 104);
    fin.addColorStop(0, "#f2e2c2");
    fin.addColorStop(0.55, "#e8a05c");
    fin.addColorStop(1, "#d95f26");
    ctx.fillStyle = fin;
    ctx.beginPath();
    ctx.moveTo(0, 18);
    ctx.quadraticCurveTo(9, 52, 8, 96);
    ctx.quadraticCurveTo(0, 104, -8, 96);
    ctx.quadraticCurveTo(-9, 52, 0, 18);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = "rgba(120,64,36,0.55)";
    ctx.lineWidth = 1.3;
    ctx.stroke();
    ctx.fillStyle = "rgba(255,248,230,0.95)";
    ctx.font = "700 13px \"Segoe UI\", Arial, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("AC", 0, 72);

    // Landing gear: struts and wheels when the gear is down.
    if (plane.gear > 0.04) {
      const drop = plane.gear;
      ctx.strokeStyle = "#4c525c";
      ctx.lineWidth = 4;
      for (const side of [-1, 1]) {
        ctx.beginPath();
        ctx.moveTo(side * 40, 34);
        ctx.lineTo(side * 48, 34 + 30 * drop);
        ctx.stroke();
        ctx.fillStyle = "#22262c";
        ctx.beginPath();
        ctx.ellipse(side * 48, 40 + 30 * drop, 8, 11, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = "#9aa2ac";
        ctx.beginPath();
        ctx.ellipse(side * 48, 40 + 30 * drop, 3.4, 5, 0, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.beginPath();
      ctx.moveTo(0, -66);
      ctx.lineTo(0, -66 + 26 * drop);
      ctx.stroke();
      ctx.fillStyle = "#22262c";
      ctx.beginPath();
      ctx.ellipse(0, -58 + 26 * drop, 6.4, 9.4, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    // Flaps drooping when selected.
    if (plane.flaps > 0.04) {
      ctx.fillStyle = "rgba(190,150,105,0.95)";
      for (const side of [-1, 1]) {
        ctx.beginPath();
        ctx.moveTo(side * 30, 40);
        ctx.lineTo(side * 96, 42);
        ctx.lineTo(side * 96, 42 + 13 * plane.flaps);
        ctx.lineTo(side * 30, 40 + 15 * plane.flaps);
        ctx.closePath();
        ctx.fill();
      }
    }

    // Navigation lights: red port, green starboard, white tail,
    // double-flash strobes, and the slow red anti-collision beacon.
    const light = (x, y, colour, r, alpha) => {
      const g = ctx.createRadialGradient(x, y, 0, x, y, r * 3.2);
      g.addColorStop(0, colour.replace("A", String(alpha)));
      g.addColorStop(1, colour.replace("A", "0"));
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(x, y, r * 3.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = colour.replace("A", "1");
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    };
    light(-190, 34, "rgba(255,70,60,A)", 4.4, 0.95);
    light(190, 34, "rgba(80,255,150,A)", 4.4, 0.95);
    light(0, 106, "rgba(255,250,235,A)", 3.6, 0.9);
    const strobePhase = (time * 1.15) % 1;
    if (strobePhase < 0.05 || (strobePhase > 0.11 && strobePhase < 0.16)) {
      light(-196, 16, "rgba(255,255,255,A)", 5.5, 1);
      light(196, 16, "rgba(255,255,255,A)", 5.5, 1);
    }
    const beacon = 0.5 + 0.5 * Math.sin(time * 4.4);
    light(0, 6, "rgba(255,60,50,A)", 3.8, 0.35 + beacon * 0.65);

    ctx.restore();
  }

  drawBirds(time) {
    const ctx = this.ctx;
    const flocks = [
      { x: -900, y: 330, z: 900, r: 420, speed: 0.05, n: 7 },
      { x: 1500, y: 430, z: 1500, r: 520, speed: 0.04, n: 9 },
      { x: 300, y: 280, z: -1500, r: 380, speed: 0.06, n: 6 },
    ];
    ctx.strokeStyle = "rgba(40,36,52,0.55)";
    ctx.lineCap = "round";
    for (const flock of flocks) {
      for (let i = 0; i < flock.n; i++) {
        const a = time * flock.speed + i * 0.16;
        const bx = flock.x + Math.cos(a) * flock.r - i * 26;
        const bz = flock.z + Math.sin(a) * flock.r - i * 18;
        const by = flock.y + Math.sin(time * 0.8 + i) * 7;
        const p = this.camera.project([bx, by, bz]);
        if (!p || p.scale < 0.06) continue;
        const wing = clamp(p.scale * 10, 2, 9);
        const flap = Math.sin(time * 9 + i * 1.3) * wing * 0.55;
        ctx.lineWidth = clamp(p.scale * 2.4, 1, 2.6);
        ctx.beginPath();
        ctx.moveTo(p.x - wing, p.y - flap);
        ctx.quadraticCurveTo(p.x - wing * 0.4, p.y + wing * 0.18, p.x, p.y);
        ctx.quadraticCurveTo(p.x + wing * 0.4, p.y + wing * 0.18, p.x + wing, p.y - flap);
        ctx.stroke();
      }
    }
  }

  /** Warm vignette so the frame feels like a photograph, not a diagram. */
  drawGrade() {
    const ctx = this.ctx;
    const vignette = ctx.createRadialGradient(
      this.width / 2, this.height * 0.46, this.height * 0.42,
      this.width / 2, this.height * 0.5, this.height * 0.98,
    );
    vignette.addColorStop(0, "rgba(30,18,40,0)");
    vignette.addColorStop(1, "rgba(26,16,38,0.34)");
    ctx.fillStyle = vignette;
    ctx.fillRect(0, 0, this.width, this.height);
    const warmth = ctx.createLinearGradient(0, 0, 0, this.height);
    warmth.addColorStop(0, "rgba(70,60,140,0.06)");
    warmth.addColorStop(0.55, "rgba(255,160,80,0.03)");
    warmth.addColorStop(1, "rgba(40,30,80,0.08)");
    ctx.fillStyle = warmth;
    ctx.fillRect(0, 0, this.width, this.height);
  }
}
