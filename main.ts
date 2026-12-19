// One Image: A Friendly Robot Trying to Bake Bread
// A tiny flour-dusted robot proudly holds up a hilariously lopsided sourdough.
// Fully procedural: SDF rasterizer at 2x supersampling + a hand-written PNG
// encoder (node:zlib only). No external assets, no network, deterministic.
import { deflateSync } from "node:zlib";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const W = 1024, H = 1024, SS = 2;            // output size, supersample factor
const SW = W * SS, SH = H * SS;
const buf = new Float32Array(SW * SH * 3);    // linear-ish RGB accumulation

type RGB = [number, number, number];
const hex = (s: string): RGB => [
  parseInt(s.slice(1, 3), 16), parseInt(s.slice(3, 5), 16), parseInt(s.slice(5, 7), 16),
];
const mix = (a: RGB, b: RGB, t: number): RGB => [
  a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t,
];
const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (a: number, b: number, v: number) => {
  const t = clamp01((v - a) / (b - a)); return t * t * (3 - 2 * t);
};

// deterministic PRNG for flour speckles / bokeh placement
let seed = 20261219;
const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };

// ---- core painter: fill where sdf(x,y) < 0, AA over ~1 output pixel --------
type SDF = (x: number, y: number) => number;
type Paint = RGB | ((x: number, y: number) => RGB);
function fill(sdf: SDF, paint: Paint, alpha = 1, bbox?: [number, number, number, number]) {
  const [x0, y0, x1, y1] = bbox ?? [0, 0, W, H];
  const px0 = Math.max(0, Math.floor(x0 * SS)), px1 = Math.min(SW - 1, Math.ceil(x1 * SS));
  const py0 = Math.max(0, Math.floor(y0 * SS)), py1 = Math.min(SH - 1, Math.ceil(y1 * SS));
  for (let py = py0; py <= py1; py++) {
    const y = (py + 0.5) / SS;
    for (let px = px0; px <= px1; px++) {
      const x = (px + 0.5) / SS;
      const d = sdf(x, y);
      if (d > 1.2) continue;
      const cov = clamp01(0.5 - d) * alpha;      // ~1px AA band in output space
      if (cov <= 0) continue;
      const c = typeof paint === "function" ? paint(x, y) : paint;
      const i = (py * SW + px) * 3;
      buf[i] += (c[0] - buf[i]) * cov;
      buf[i + 1] += (c[1] - buf[i + 1]) * cov;
      buf[i + 2] += (c[2] - buf[i + 2]) * cov;
    }
  }
}
const rot = (x: number, y: number, cx: number, cy: number, deg: number): [number, number] => {
  const a = (deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  const dx = x - cx, dy = y - cy;
  return [cx + dx * c + dy * s, cy - dx * s + dy * c];
};
// shape factories (all coordinates in 1024-space)
const ellipse = (cx: number, cy: number, rx: number, ry: number, deg = 0): SDF => (x, y) => {
  const [px, py] = deg ? rot(x, y, cx, cy, deg) : [x, y];
  const q = Math.hypot((px - cx) / rx, (py - cy) / ry);
  return (q - 1) * Math.min(rx, ry);
};
const circle = (cx: number, cy: number, r: number) => ellipse(cx, cy, r, r);
const rrect = (cx: number, cy: number, hw: number, hh: number, r: number, deg = 0): SDF => (x, y) => {
  const [px, py] = deg ? rot(x, y, cx, cy, deg) : [x, y];
  const dx = Math.abs(px - cx) - (hw - r), dy = Math.abs(py - cy) - (hh - r);
  return Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) - r;
};
const capsule = (x1: number, y1: number, x2: number, y2: number, r: number): SDF => (x, y) => {
  const dx = x2 - x1, dy = y2 - y1;
  const t = clamp01(((x - x1) * dx + (y - y1) * dy) / (dx * dx + dy * dy));
  return Math.hypot(x - (x1 + dx * t), y - (y1 + dy * t)) - r;
};
const ring = (cx: number, cy: number, r: number, w: number, a0 = 0, a1 = Math.PI * 2): SDF => (x, y) => {
  let ang = Math.atan2(y - cy, x - cx); if (ang < 0) ang += Math.PI * 2;
  if (ang < a0 || ang > a1) return 1e4;
  return Math.abs(Math.hypot(x - cx, y - cy) - r) - w / 2;
};
// iq heart SDF, roughly unit-sized, scaled by s
const heart = (cx: number, cy: number, s: number, deg = 0): SDF => (x, y) => {
  const [px, py] = rot(x, y, cx, cy, deg);
  let hx = Math.abs((px - cx) / s), hy = -(py - cy) / s;
  if (hy + hx > 1) return (Math.hypot(hx - 0.25, hy - 0.75) - Math.SQRT2 / 4) * s;
  return (Math.sqrt(Math.min(hx * hx + hy * hy, (hx - 0.5) ** 2 + (hy - 0.5) ** 2)) *
    Math.sign(hx - hy)) * s;
};
const star4 = (cx: number, cy: number, r: number): SDF =>
  union(ellipse(cx, cy, r, r * 0.16), ellipse(cx, cy, r * 0.16, r));
const union = (...fs: SDF[]): SDF => (x, y) => Math.min(...fs.map((f) => f(x, y)));
const gradY = (top: RGB, bot: RGB, y0: number, y1: number) =>
  (_x: number, y: number) => mix(top, bot, clamp01((y - y0) / (y1 - y0)));
const glow = (cx: number, cy: number, r: number, c: RGB, a: number) => {
  const px0 = Math.max(0, Math.floor((cx - r) * SS)), px1 = Math.min(SW - 1, Math.ceil((cx + r) * SS));
  const py0 = Math.max(0, Math.floor((cy - r) * SS)), py1 = Math.min(SH - 1, Math.ceil((cy + r) * SS));
  for (let py = py0; py <= py1; py++) for (let px = px0; px <= px1; px++) {
    const x = (px + 0.5) / SS, y = (py + 0.5) / SS;
    const t = Math.hypot(x - cx, y - cy) / r;
    if (t >= 1) continue;
    const cov = a * (1 - t) * (1 - t) * (1 + 2 * t) * 0.5 + a * (1 - t) * 0.5;
    const i = (py * SW + px) * 3;
    buf[i] += (c[0] - buf[i]) * cov;
    buf[i + 1] += (c[1] - buf[i + 1]) * cov;
    buf[i + 2] += (c[2] - buf[i + 2]) * cov;
  }
};

// ============================== palette =====================================
const C = {
  wallTop: hex("#ffedd6"), wallBot: hex("#ffd3a8"), floor: hex("#b97a4a"),
  floorDark: hex("#9c6238"), wood: hex("#c98d55"), woodDark: hex("#a06a3c"),
  mint: hex("#63c7b4"), mintLight: hex("#9fe3d4"), mintDark: hex("#3d9c8a"),
  cream: hex("#fff6e8"), face: hex("#fff1dc"), teal: hex("#173f3a"),
  pink: hex("#ffb3c2"), pinkDeep: hex("#ff8fab"), white: hex("#ffffff"),
  crust: hex("#d98a3d"), crustLight: hex("#f2b25c"), crustDark: hex("#9e551f"),
  crumb: hex("#f7dfae"), burnt: hex("#6e3a17"), gold: hex("#ffc94d"),
  oven: hex("#7a4526"), ovenGlow: hex("#ff9a3d"), shadow: hex("#8a5630"),
};

// ============================== background ==================================
fill((_x, y) => y - H, gradY(C.wallTop, C.wallBot, 0, 900));
// warm bokeh
for (let i = 0; i < 26; i++) {
  const bx = rnd() * W, by = rnd() * 760, br = 18 + rnd() * 70;
  glow(bx, by, br, i % 3 ? hex("#ffe3ba") : hex("#ffc98f"), 0.10 + rnd() * 0.12);
}
// arched window, upper left — soft morning light
const winArch = union(rrect(168, 330, 92, 150, 40), circle(168, 196, 92));
fill(winArch, gradY(hex("#fff8e2"), hex("#ffdcae"), 100, 480), 0.95, [60, 90, 280, 500]);
fill(capsule(168, 120, 168, 470, 7), hex("#e8b98a"), 0.8, [150, 110, 190, 480]);
fill(capsule(84, 300, 252, 300, 7), hex("#e8b98a"), 0.8, [70, 285, 270, 315]);
glow(168, 260, 190, hex("#ffedb8"), 0.20);
// oven glow, right side behind the robot
const ovenArch = union(rrect(872, 668, 104, 142, 42), circle(872, 540, 104));
fill(ovenArch, C.oven, 0.88, [755, 425, 990, 825]);
const ovenInner = union(rrect(872, 686, 76, 112, 34), circle(872, 584, 76));
fill(ovenInner, (x, y) => mix(hex("#ffb35c"), hex("#c65a1e"),
  clamp01(Math.hypot(x - 872, y - 740) / 240)), 0.95, [785, 495, 960, 810]);
for (const ry of [632, 688]) // dark rack bars across the firebox
  fill(capsule(806, ry, 938, ry, 6), hex("#5e3418"), 0.75, [795, ry - 12, 950, ry + 12]);
for (const [fx, fh] of [[838, 58], [874, 78], [908, 50]] as const) { // little flames
  fill(union(ellipse(fx, 788 - fh / 2, 18, fh / 2), circle(fx, 788 - fh * 0.28, 17)),
    hex("#ff8c42"), 0.92, [fx - 26, 788 - fh - 10, fx + 26, 798]);
  fill(ellipse(fx, 788 - fh * 0.30, 9, fh * 0.30), hex("#ffd166"), 0.95,
    [fx - 15, 788 - fh * 0.66, fx + 15, 798]);
}
glow(872, 700, 220, C.ovenGlow, 0.20);
// hanging utensil silhouettes, very soft (keeps the kitchen read, no clutter)
fill(capsule(700, 96, 700, 210, 6), hex("#e0aa76"), 0.55, [685, 85, 715, 260]);
fill(ellipse(700, 238, 26, 34), hex("#e0aa76"), 0.55, [665, 195, 735, 285]);

// floor / big wooden table surface
fill((_x, y) => 884 - y > 0 ? 1e4 : y - 884, gradY(C.floor, C.floorDark, 884, 1024));
for (const lx of [60, 300, 540, 780]) // plank seams
  fill(capsule(lx, 896, lx - 70, 1024, 3), C.floorDark, 0.5, [lx - 90, 890, lx + 20, 1024]);
fill(capsule(0, 884, 1024, 884, 5), hex("#d99a63"), 0.9, [0, 874, 1024, 896]);

// soft contact shadow under stool + robot
fill(ellipse(440, 962, 270, 40), C.shadow, 0.45, [160, 915, 720, 1010]);
fill(ellipse(440, 954, 190, 28), hex("#7c4a26"), 0.40, [240, 920, 640, 990]);

// ============================== stool =======================================
fill(rrect(440, 906, 128, 20, 16), gradY(C.wood, C.woodDark, 886, 928), 1, [300, 880, 580, 935]);
for (const [lx, tilt] of [[352, -8], [528, 8]] as const)
  fill(rrect(lx, 952, 17, 34, 12, tilt), C.woodDark, 1, [lx - 40, 910, lx + 40, 1000]);
fill(capsule(360, 952, 520, 952, 8), C.woodDark, 0.9, [345, 938, 535, 968]);

// ============================== robot =======================================
// tiptoe feet on the stool
for (const fx of [392, 492]) {
  fill(capsule(fx, 838, fx, 884, 17), C.mintDark, 1, [fx - 25, 825, fx + 25, 900]);
  fill(ellipse(fx + 6, 890, 34, 15, -6), gradY(C.mint, C.mintDark, 874, 906), 1,
    [fx - 40, 868, fx + 50, 912]);
  fill(ellipse(fx + 26, 884, 13, 8, -10), C.white, 0.55, [fx + 8, 872, fx + 44, 898]); // flour toe
}
// round body, chest puffed with pride
fill(ellipse(440, 742, 128, 118), gradY(C.mintLight, C.mint, 630, 860), 1, [300, 615, 585, 870]);
fill(ellipse(440, 742, 128, 118), (x, y) => mix(C.mint, C.mintDark,
  clamp01((Math.hypot(x - 400, y - 690) - 60) / 190)), 0.35, [300, 615, 585, 870]);
glow(392, 676, 62, C.white, 0.28); // body highlight
// apron
const apron = union(rrect(440, 772, 84, 78, 34), ellipse(440, 706, 58, 30));
fill(apron, gradY(C.cream, hex("#ffe3c2"), 680, 855), 1, [345, 665, 540, 860]);
fill(rrect(440, 806, 40, 30, 14), hex("#ffd9ae"), 1, [395, 770, 490, 845]); // pocket
fill(capsule(372, 700, 508, 700, 6), C.pinkDeep, 0.75, [360, 688, 520, 714]); // apron strap
// flour handprints on the apron
for (const [hx, hy] of [[398, 762], [478, 786]] as const) {
  fill(ellipse(hx, hy, 15, 17), C.white, 0.75, [hx - 20, hy - 22, hx + 20, hy + 22]);
  for (let f = 0; f < 4; f++)
    fill(ellipse(hx - 13 + f * 9, hy - 22, 4.5, 9), C.white, 0.75,
      [hx - 22, hy - 36, hx + 22, hy - 8]);
}
// arms stretched UP, holding the board overhead (drawn before head so the
// shoulders tuck behind it, hands land under the board)
fill(circle(348, 712, 34), C.mint, 1, [308, 672, 390, 755]);   // shoulder joints
fill(circle(536, 712, 34), C.mint, 1, [496, 672, 578, 755]);

// big head
fill(ellipse(440, 548, 152, 138), gradY(C.mintLight, C.mint, 415, 690), 1, [280, 400, 600, 695]);
fill(circle(292, 556, 30), C.mintDark, 1, [255, 520, 330, 595]);  // ear caps
fill(circle(588, 556, 30), C.mintDark, 1, [552, 520, 625, 595]);
fill(circle(292, 556, 15), C.gold, 1, [272, 536, 315, 578]);
fill(circle(588, 556, 15), C.gold, 1, [568, 536, 610, 578]);
glow(382, 470, 80, C.white, 0.30); // head highlight
// face plate
fill(ellipse(440, 560, 118, 104), gradY(C.face, hex("#ffe6c8"), 460, 665), 1, [315, 450, 570, 672]);
// eyes: huge, sparkling, gazing UP at the loaf in awe
for (const ex of [392, 488]) {
  fill(ellipse(ex, 540, 27, 34), C.teal, 1, [ex - 34, ex - 34, ex + 34, ex + 34].map((v, i) =>
    i % 2 ? 540 + (v - ex) : v) as [number, number, number, number]);
  fill(circle(ex + 9, 524, 10), C.white, 0.95, [ex - 4, 510, ex + 24, 540]);
  fill(circle(ex - 8, 552, 5), C.white, 0.8, [ex - 16, 544, ex, 562]);
}
// raised happy brows
fill(ring(392, 512, 34, 8, Math.PI * 1.12, Math.PI * 1.88), C.teal, 0.85, [350, 468, 435, 520]);
fill(ring(488, 512, 34, 8, Math.PI * 1.12, Math.PI * 1.88), C.teal, 0.85, [446, 468, 530, 520]);
// open delighted smile
fill(ellipse(440, 606, 34, 26), hex("#8a4a3a"), 1, [400, 574, 482, 638]);
fill(ellipse(440, 618, 22, 13), C.pinkDeep, 0.9, [412, 600, 470, 638]); // tongue
fill(rrect(440, 590, 21, 8, 6), C.white, 1, [414, 577, 466, 603]);       // top teeth
// pink cheeks + flour smudges on nose and cheek
fill(ellipse(348, 596, 27, 17), C.pink, 0.85, [315, 572, 385, 622]);
fill(ellipse(532, 596, 27, 17), C.pink, 0.85, [500, 572, 565, 622]);
fill(ellipse(440, 574, 13, 9), C.white, 0.9, [422, 560, 460, 590]);      // floury nose
fill(ellipse(352, 588, 16, 11, -14), C.white, 0.65, [330, 570, 378, 608]); // flour on cheek
fill(ellipse(516, 628, 12, 8, 10), C.white, 0.55, [498, 614, 536, 644]);

// antenna with a glowing heart light
fill(capsule(296, 540, 214, 502, 8), C.mintDark, 1, [200, 488, 310, 555]);
glow(198, 494, 54, C.pinkDeep, 0.32);
fill(heart(198, 498, 34, 8), gradY(C.pink, C.pinkDeep, 466, 528), 1, [158, 454, 240, 540]);
fill(ellipse(186, 484, 8, 6, -20), C.white, 0.85, [172, 472, 202, 498]);

// oversized chef hat, tilted jauntily to the left
const hatPuff = union(
  circle(300, 408, 62), circle(368, 382, 72), circle(432, 404, 58), circle(366, 424, 66));
fill((x, y) => { const [px, py] = rot(x, y, 366, 430, -14); return hatPuff(px, py); },
  gradY(C.white, hex("#ffe9d2"), 320, 490), 1, [215, 295, 520, 500]);
fill(rrect(366, 462, 96, 30, 24, -14), gradY(C.cream, hex("#ffdcae"), 432, 495), 1,
  [255, 415, 480, 515]);
fill(ellipse(322, 382, 30, 20, -18), C.white, 0.9, [285, 355, 362, 412]); // hat highlight
fill(ellipse(420, 438, 20, 12, -14), hex("#fff3df"), 0.9, [395, 420, 448, 458]);
fill(ring(338, 420, 52, 7, Math.PI * 0.15, Math.PI * 0.75), hex("#f3d9b8"), 0.8, [280, 360, 400, 480]);
fill(ring(408, 414, 46, 7, Math.PI * 0.2, Math.PI * 0.8), hex("#f3d9b8"), 0.8, [355, 360, 465, 470]);
fill(ellipse(372, 492, 92, 16, -14), hex("#e8b98a"), 0.35, [272, 462, 472, 522]);

// arms raised high — drawn over the head sides so they read clearly
fill(capsule(338, 716, 266, 376, 24), gradY(C.mintLight, C.mint, 360, 720), 1, [232, 342, 378, 748]);
fill(capsule(540, 716, 692, 378, 24), gradY(C.mintLight, C.mint, 360, 720), 1, [508, 345, 728, 748]);

// ============================== the board ===================================
fill(ellipse(548, 352, 292, 30), gradY(C.wood, C.woodDark, 324, 384), 1, [248, 315, 848, 392]);
fill(ellipse(548, 344, 292, 26), hex("#dda96e"), 1, [248, 310, 848, 378]);
for (const gx of [360, 520, 680])
  fill(capsule(gx, 338, gx + 90, 342, 3), C.woodDark, 0.45, [gx - 8, 330, gx + 100, 352]);
// little hands gripping under the board, dusted white
for (const hx of [266, 692]) {
  fill(circle(hx, 368, 27), C.mint, 1, [hx - 34, 334, hx + 34, 402]);
  fill(ellipse(hx, 356, 20, 13), C.white, 0.8, [hx - 26, 338, hx + 26, 376]);
  for (let f = 0; f < 3; f++)
    fill(ellipse(hx - 16 + f * 16, 342, 7, 11), C.mintLight, 1,
      [hx - 28, 326, hx + 28, 358]);
}

// ============================== THE LOAF ====================================
// hilariously lopsided: one side ballooned huge, the other drooping sadly
// over the edge of the board. Single clean comic idea.
const loaf = union(
  ellipse(500, 212, 252, 138, -7),     // main body
  ellipse(392, 158, 168, 126, -12),    // the giant over-proofed bulge
  ellipse(716, 248, 126, 92, 16),      // droopy right lobe sagging off the board
  ellipse(620, 176, 150, 104, 6),      // shoulder joining them
);
fill(loaf, (x, y) => {
  const t = clamp01((y - 40) / 320);
  const side = clamp01((x - 300) / 560);
  return mix(mix(C.crustLight, C.crust, t), C.crustDark, t * t * 0.75 + side * 0.18);
}, 1, [210, 20, 890, 375]);
// toasted shading under the droop + a slightly burnt funny tip
fill(ellipse(740, 296, 100, 54, 20), C.crustDark, 0.32, [630, 228, 852, 368]);
fill(ellipse(818, 300, 34, 25, 24), C.burnt, 0.38, [775, 265, 862, 338]);
// glossy golden highlight sweeping the big bulge
fill(ellipse(408, 118, 118, 46, -16), hex("#ffd08a"), 0.5, [265, 50, 555, 185]);
fill(ellipse(372, 100, 60, 23, -16), hex("#ffe3ae"), 0.55, [295, 62, 455, 142]);
// flour dusting across the top of the crust
fill(ellipse(470, 96, 150, 40, -10), C.white, 0.38, [310, 45, 635, 150]);
fill(ellipse(640, 128, 90, 30, 4), C.white, 0.30, [540, 88, 740, 172]);
// scoring slashes — pale crumb bursting through
for (const [sx, sy, len, ang] of [[330, 168, 86, -32], [452, 128, 104, -26],
  [578, 138, 92, -18], [688, 196, 70, -6]] as const) {
  const a = (ang * Math.PI) / 180;
  const dx = Math.cos(a) * len / 2, dy = Math.sin(a) * len / 2;
  fill(capsule(sx - dx, sy - dy + 5, sx + dx, sy + dy + 5, 13), hex("#b96f2a"), 0.85,
    [sx - len / 2 - 20, sy - len / 2 - 14, sx + len / 2 + 20, sy + len / 2 + 24]);
  fill(capsule(sx - dx, sy - dy, sx + dx, sy + dy, 10), hex("#f2d49b"), 0.95,
    [sx - len / 2 - 20, sy - len / 2 - 20, sx + len / 2 + 20, sy + len / 2 + 20]);
  fill(capsule(sx - dx * 0.7, sy - dy * 0.7 - 4, sx + dx * 0.7, sy + dy * 0.7 - 4, 4.5),
    hex("#fbe8bd"), 0.9,
    [sx - len / 2 - 14, sy - len / 2 - 16, sx + len / 2 + 14, sy + len / 2 + 14]);
}
// crackle speckles on the crust
for (let i = 0; i < 90; i++) {
  const sx = 280 + rnd() * 560, sy = 70 + rnd() * 240;
  if (loaf(sx, sy) > -14) continue;
  fill(circle(sx, sy, 2 + rnd() * 4), rnd() > 0.5 ? C.crustDark : C.crustLight, 0.35,
    [sx - 8, sy - 8, sx + 8, sy + 8]);
}

// steam curls rising as little hearts
for (const [sx, sy, s, a] of [[196, 108, 32, 0.95], [902, 92, 36, 0.95],
  [812, 196, 24, 0.8], [168, 216, 22, 0.75]] as const) {
  glow(sx, sy, s * 1.9, C.pink, 0.28 * a);
  fill(heart(sx, sy, s, sx % 2 ? -7 : 7), hex("#ffb9cc"), a,
    [sx - s - 6, sy - s - 8, sx + s + 6, sy + s + 6]);
}
// sparkles of pride around the loaf
for (const [sx, sy, r] of [[238, 150, 30], [876, 168, 34], [812, 84, 24],
  [286, 300, 22], [918, 300, 22]] as const) {
  glow(sx, sy, r * 1.5, C.gold, 0.30);
  fill(star4(sx, sy, r), C.gold, 0.95, [sx - r, sy - r, sx + r, sy + r]);
}

// ============================== props (just two) ============================
// bowl of flour, bottom left, with a wooden spoon
fill(ellipse(168, 950, 104, 24), C.shadow, 0.4, [55, 920, 285, 982]);
fill(union(ellipse(168, 912, 96, 52), rrect(168, 884, 96, 26, 20)),
  gradY(hex("#e2725b"), hex("#c1503c"), 858, 968), 1, [62, 848, 278, 972]);
fill(ellipse(168, 876, 88, 24), hex("#f08a6e"), 1, [72, 845, 268, 908]);
fill(ellipse(168, 870, 72, 20), C.white, 1, [90, 842, 250, 898]);       // flour mound
fill(ellipse(150, 856, 38, 15), C.white, 1, [105, 835, 198, 878]);
fill(capsule(212, 862, 286, 786, 9), C.wood, 1, [200, 772, 300, 878]);   // spoon handle
fill(ellipse(292, 778, 20, 27, 38), C.wood, 1, [262, 742, 325, 818]);    // spoon head
fill(ellipse(288, 772, 11, 16, 38), C.white, 0.8, [268, 748, 312, 800]); // flour on spoon
// scattered flour puffs + a small spill trail toward the stool
for (const [fx, fy, r, a] of [[268, 928, 30, 0.5], [318, 962, 22, 0.45],
  [640, 946, 26, 0.4], [700, 918, 18, 0.35], [150, 806, 20, 0.4],
  [252, 470, 24, 0.35], [700, 470, 20, 0.3]] as const) {
  glow(fx, fy, r * 1.9, C.white, a * 0.85);
  glow(fx + r * 0.8, fy + 5, r * 1.2, C.white, a * 0.6);
}
// airborne flour motes catching the warm light
for (let i = 0; i < 130; i++) {
  const mx = 120 + rnd() * 800, my = 90 + rnd() * 780, mr = 1.6 + rnd() * 3.2;
  fill(circle(mx, my, mr), C.white, 0.25 + rnd() * 0.45,
    [mx - 7, my - 7, mx + 7, my + 7]);
}

// warm vignette to keep the eye on robot + loaf
for (let py = 0; py < SH; py++) {
  const y = (py + 0.5) / SS;
  for (let px = 0; px < SW; px++) {
    const x = (px + 0.5) / SS;
    const d = Math.hypot(x - 512, y - 470) / 760;
    const v = 1 - 0.20 * smooth(0.55, 1.25, d);
    const i = (py * SW + px) * 3;
    buf[i] = buf[i] * v + 18 * (1 - v);
    buf[i + 1] = buf[i + 1] * v + 8 * (1 - v);
    buf[i + 2] = buf[i + 2] * v + 2 * (1 - v);
  }
}

// ============================== downsample ==================================
const img = new Uint8Array(W * H * 3);
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
  let r = 0, g = 0, b = 0;
  for (let dy = 0; dy < SS; dy++) for (let dx = 0; dx < SS; dx++) {
    const i = ((y * SS + dy) * SW + x * SS + dx) * 3;
    r += buf[i]; g += buf[i + 1]; b += buf[i + 2];
  }
  const o = (y * W + x) * 3, n = SS * SS;
  img[o] = Math.round(Math.min(255, Math.max(0, r / n)));
  img[o + 1] = Math.round(Math.min(255, Math.max(0, g / n)));
  img[o + 2] = Math.round(Math.min(255, Math.max(0, b / n)));
}

// ============================== PNG encoder =================================
const crcTable = new Int32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  crcTable[n] = c;
}
function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = crcTable[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, data.length);
  out.set(new TextEncoder().encode(type), 4);
  out.set(data, 8);
  dv.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}
// per-row adaptive filter (None/Sub/Up/Average/Paeth, min sum of |signed|)
function filterRows(): Uint8Array {
  const stride = W * 3;
  const raw = new Uint8Array(H * (stride + 1));
  const cand = new Uint8Array(stride);
  for (let y = 0; y < H; y++) {
    let bestType = 0, bestScore = Infinity;
    const rowOff = y * stride, prevOff = (y - 1) * stride;
    for (let type = 0; type <= 4; type++) {
      let score = 0;
      for (let i = 0; i < stride; i++) {
        const cur = img[rowOff + i];
        const left = i >= 3 ? img[rowOff + i - 3] : 0;
        const up = y > 0 ? img[prevOff + i] : 0;
        const upLeft = y > 0 && i >= 3 ? img[prevOff + i - 3] : 0;
        let pred = 0;
        if (type === 1) pred = left;
        else if (type === 2) pred = up;
        else if (type === 3) pred = (left + up) >> 1;
        else if (type === 4) {
          const p = left + up - upLeft;
          const pa = Math.abs(p - left), pb = Math.abs(p - up), pc = Math.abs(p - upLeft);
          pred = pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft;
        }
        const v = (cur - pred) & 0xff;
        cand[i] = v;
        score += v < 128 ? v : 256 - v;
        if (score >= bestScore) break;
      }
      if (score < bestScore) {
        bestScore = score; bestType = type;
        raw.set(cand, y * (stride + 1) + 1);
      }
    }
    raw[y * (stride + 1)] = bestType;
  }
  return raw;
}
const ihdr = new Uint8Array(13);
{
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, W); dv.setUint32(4, H);
  ihdr[8] = 8; ihdr[9] = 2; // 8-bit truecolor RGB
}
const png = Buffer.concat([
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  chunk("IHDR", ihdr),
  chunk("IDAT", deflateSync(filterRows(), { level: 9 })),
  chunk("IEND", new Uint8Array(0)),
]);

const scriptDir = dirname(fileURLToPath(import.meta.url));
const outDir = process.env.MAKEFUN_OUTPUT_DIR || join(scriptDir, "output");
mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, "entry.png"), png);
console.log(`wrote entry.png ${W}x${H} ${png.length} bytes`);
