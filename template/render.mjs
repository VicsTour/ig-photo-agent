// Node side of the carousel template: renders slides with the same code the Studio page uses.
//   node template/render.mjs job.json
// job.json: { "photos": [{"file": "...jpg", "label": "..."}], "spec": {...}, "out": "dir", "bg_file": "...jpg" (optional) }
// Writes <out>/slide-01.jpg … and <out>/strip.jpg (a small preview of all slides side by side).
import { createRequire } from "node:module";
import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const { createCanvas, loadImage, GlobalFonts } = require("@napi-rs/canvas");
const T = require("./render.js");

GlobalFonts.registerFromPath(join(here, "fonts", "Caveat.ttf"), "Caveat");

const job = JSON.parse(readFileSync(process.argv[2], "utf8"));
const photos = [];
for (const p of job.photos) {
  const img = await loadImage(p.file);
  photos.push({ img, w: img.width, h: img.height, label: p.label || "" });
}
let extras = {};
if (job.bg_file) {
  const bimg = await loadImage(job.bg_file);
  extras.bgImage = { img: bimg, w: bimg.width, h: bimg.height };
}
const res = T.render((w, h) => createCanvas(w, h), photos, job.spec, extras);
mkdirSync(job.out, { recursive: true });
const files = [];
for (let i = 0; i < res.slides; i++) {
  const c = createCanvas(T.SLIDE_W, T.SLIDE_H);
  c.getContext("2d").drawImage(res.canvas, i * T.SLIDE_W, 0, T.SLIDE_W, T.SLIDE_H, 0, 0, T.SLIDE_W, T.SLIDE_H);
  const name = `slide-${String(i + 1).padStart(2, "0")}.jpg`;
  writeFileSync(join(job.out, name), await c.encode("jpeg", 92));
  files.push(name);
}
// preview strip with thin gaps between slides, like swiping
const s = 0.3, gap = 14, pw = Math.round(T.SLIDE_W * s), ph = Math.round(T.SLIDE_H * s);
const strip = createCanvas(res.slides * pw + (res.slides - 1) * gap, ph);
const sc = strip.getContext("2d");
sc.fillStyle = "#ffffff"; sc.fillRect(0, 0, strip.width, ph);
for (let i = 0; i < res.slides; i++)
  sc.drawImage(res.canvas, i * T.SLIDE_W, 0, T.SLIDE_W, T.SLIDE_H, i * (pw + gap), 0, pw, ph);
writeFileSync(join(job.out, "strip.jpg"), await strip.encode("jpeg", 85));
console.log(JSON.stringify({ slides: files, spec: res.spec }));
