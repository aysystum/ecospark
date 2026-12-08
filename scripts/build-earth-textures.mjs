// Builds the globe's texture ladder from the NASA GIBS mosaics produced by
// fetch-nasa-textures.mjs.
//
//   node scripts/build-earth-textures.mjs <workDir>
//
// Output → public/textures/earth/
//   day-{1k,2k,4k,8k}.jpg       Blue Marble NG, shaded relief + bathymetry
//   day16k/{row}-{col}.jpg      8×4 tiles of 2048² (45°×45°) — 16K-equivalent detail, streamed on zoom
//   night-{1k,2k,4k,8k}.jpg     VIIRS Black Marble 2016
//   water-{2k,4k}.png           ocean mask (255 = water) for sun glint
//   clouds-{2k,4k,8k}.jpg       real clouds from one day of NOAA-20/21 VIIRS, extracted against the
//                               cloud-free Blue Marble (brighter + whiter than clear surface = cloud)
import { mkdirSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";

sharp.cache(false);
sharp.concurrency(4);
const work = path.resolve(process.argv[2] ?? "../_texture_src");
const out = path.resolve(import.meta.dirname, "..", "public", "textures", "earth");
mkdirSync(path.join(out, "day16k"), { recursive: true });

const SIZES = { "1k": 1024, "2k": 2048, "4k": 4096, "8k": 8192 };
const src = (f) => sharp(path.join(work, f), { limitInputPixels: false });

async function ladder(file, name, keys, quality) {
  for (const k of keys) {
    const w = SIZES[k];
    await src(file)
      .resize(w, w / 2, { kernel: "lanczos3" })
      .jpeg({ quality, mozjpeg: true, progressive: true, chromaSubsampling: k === "8k" ? "4:4:4" : "4:2:0" })
      .toFile(path.join(out, `${name}-${k}.jpg`));
    console.log(`  ${name}-${k}.jpg`);
  }
}

const ONLY_CLOUDS = process.argv.includes("--clouds");
// ── Day ─────────────────────────────────────────────────────────────────
if (!ONLY_CLOUDS) {
console.log("day");
await ladder("day_20480x10240.png", "day", ["1k", "2k", "4k", "8k"], 88);
const day16 = await src("day_20480x10240.png").resize(16384, 8192, { kernel: "lanczos3" }).raw().toBuffer({ resolveWithObject: true });
for (let row = 0; row < 4; row++) {
  for (let col = 0; col < 8; col++) {
    await sharp(day16.data, { raw: day16.info, limitInputPixels: false })
      .extract({ left: col * 2048, top: row * 2048, width: 2048, height: 2048 })
      .jpeg({ quality: 86, mozjpeg: true, progressive: true })
      .toFile(path.join(out, "day16k", `${row}-${col}.jpg`));
  }
}
console.log("  day16k/ (32 tiles)");

// ── Night ───────────────────────────────────────────────────────────────
console.log("night");
await ladder("night_10240x5120.png", "night", ["1k", "2k", "4k", "8k"], 86);

// ── Water mask ──────────────────────────────────────────────────────────
console.log("water");
for (const k of ["2k", "4k"]) {
  const w = SIZES[k];
  await src("land_10240x5120.png")
    .greyscale()
    .threshold(20)
    .negate()
    .resize(w, w / 2, { kernel: "cubic" })
    .blur(0.6)
    .png({ compressionLevel: 9, palette: false })
    .toFile(path.join(out, `water-${k}.png`));
  console.log(`  water-${k}.png`);
}

}
// ── Clouds ──────────────────────────────────────────────────────────────
console.log("clouds (extracting)");
const W = 10240;
const H = 5120;
const load = (f) => src(f).resize(W, H).removeAlpha().raw().toBuffer();
const [a, b, ref, land] = await Promise.all([
  load("noaa20_10240x5120.png"),
  load("noaa21_10240x5120.png"),
  load("day_20480x10240.png"),
  src("land_10240x5120.png").resize(W, H).toColourspace("b-w").extractChannel(0).raw().toBuffer(),
]);

const alpha = Buffer.alloc(W * H);
const smooth = (e0, e1, x) => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};
// Cloud likelihood for one satellite pass: brighter and whiter than the
// cloud-free Blue Marble at the same spot. Returns −1 where there's no data.
function cloudiness(img, p, Lb) {
  const r = img[p], g = img[p + 1], bl = img[p + 2];
  if (r + g + bl < 18) return -1;
  const max = Math.max(r, g, bl);
  const min = Math.min(r, g, bl);
  const L = (0.2126 * r + 0.7152 * g + 0.0722 * bl) / 255;
  const sat = max === 0 ? 0 : (max - min) / max;
  const d = L - Lb;
  return smooth(0.07, 0.72, d) * (1 - 0.85 * smooth(0.14, 0.4, sat));
}

const hasData = new Uint8Array(W * H);
for (let y = 0; y < H; y++) {
  for (let x = 0; x < W; x++) {
    const i = y * W + x;
    const p = i * 3;
    const Lb = (0.2126 * ref[p] + 0.7152 * ref[p + 1] + 0.0722 * ref[p + 2]) / 255;
    const ca = cloudiness(a, p, Lb);
    const cb = cloudiness(b, p, Lb);
    // NOAA-20 and NOAA-21 pass ~50 minutes apart: clouds barely move, but
    // each satellite's sun-glint stripes sit at different longitudes. The
    // minimum keeps clouds and cancels glint; a single pass fills swath gaps.
    let v = ca < 0 && cb < 0 ? -1 : ca < 0 ? cb : cb < 0 ? ca : Math.min(ca, cb);
    if (v < 0) continue;
    hasData[i] = 1;
    // Over open water any residual low-contrast haze is glint or aerosol.
    if (land[i] < 10 && v < 0.18) v *= 0.4;
    alpha[i] = Math.round(Math.pow(v, 1.15) * 255);
  }
}

// Polar night leaves the Arctic with no visible-light data in late November.
// Fill it with seamless fractal cloud generated in 3D on the sphere (no pole
// pinching, no seam at the antimeridian), stretched along the circumpolar
// flow, and feather it into the real data over ~4° of latitude.
const perm = new Uint8Array(512);
{
  let s = 1337;
  const p = Array.from({ length: 256 }, (_, i) => i);
  for (let i = 255; i > 0; i--) {
    s = (s * 16807) % 2147483647;
    const j = s % (i + 1);
    [p[i], p[j]] = [p[j], p[i]];
  }
  for (let i = 0; i < 512; i++) perm[i] = p[i & 255];
}
const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);
const lerp = (a2, b2, t) => a2 + (b2 - a2) * t;
function grad(h, x, y, z) {
  const g = h & 15;
  const u = g < 8 ? x : y;
  const v = g < 4 ? y : g === 12 || g === 14 ? x : z;
  return ((g & 1) === 0 ? u : -u) + ((g & 2) === 0 ? v : -v);
}
function noise3(x, y, z) {
  const X = Math.floor(x) & 255, Y = Math.floor(y) & 255, Z = Math.floor(z) & 255;
  x -= Math.floor(x); y -= Math.floor(y); z -= Math.floor(z);
  const u = fade(x), v = fade(y), w = fade(z);
  const A = perm[X] + Y, AA = perm[A] + Z, AB = perm[A + 1] + Z;
  const B = perm[X + 1] + Y, BA = perm[B] + Z, BB = perm[B + 1] + Z;
  return lerp(
    lerp(lerp(grad(perm[AA], x, y, z), grad(perm[BA], x - 1, y, z), u), lerp(grad(perm[AB], x, y - 1, z), grad(perm[BB], x - 1, y - 1, z), u), v),
    lerp(lerp(grad(perm[AA + 1], x, y, z - 1), grad(perm[BA + 1], x - 1, y, z - 1), u), lerp(grad(perm[AB + 1], x, y - 1, z - 1), grad(perm[BB + 1], x - 1, y - 1, z - 1), u), v),
    w,
  );
}
function fbm(x, y, z) {
  let sum = 0, amp = 0.5, f = 1;
  for (let o = 0; o < 6; o++) {
    sum += amp * noise3(x * f, y * f, z * f);
    f *= 2.03;
    amp *= 0.5;
  }
  return sum;
}
const feather = Math.round((4 / 180) * H);
let filled = 0;
for (let x = 0; x < W; x++) {
  // First row with real data, scanning down from the north pole.
  let edge = 0;
  while (edge < H / 2 && !hasData[edge * W + x]) edge++;
  if (edge === 0) continue;
  const lon = (x / W) * Math.PI * 2;
  for (let y = 0; y < Math.min(H, edge + feather); y++) {
    const theta = ((y + 0.5) / H) * Math.PI;
    const sx = Math.sin(theta) * Math.cos(lon), sz = Math.sin(theta) * Math.sin(lon), sy = Math.cos(theta);
    // Domain-warped fBm; the warp swirls the field around the pole.
    const wx = fbm(sx * 2.1 + 5.2, sy * 2.1, sz * 2.1) * 0.9;
    const wz = fbm(sx * 2.1, sy * 2.1 + 1.7, sz * 2.1 - 3.3) * 0.9;
    const n = fbm(sx * 3.2 + wx, sy * 3.2, sz * 3.2 + wz);
    const synth = smooth(-0.08, 0.32, n);
    const i = y * W + x;
    const t = y < edge ? 1 : 1 - (y - edge) / feather;
    const real = alpha[i] / 255;
    alpha[i] = Math.round(Math.pow(lerp(real, synth, t), 1) * 255);
    filled++;
  }
}
console.log(`  synthesized ${filled.toLocaleString()} polar-night pixels`);
// sharp promotes 1-channel raw to 3 channels on blur; pin it back to one.
const cloudBuf = await sharp(alpha, { raw: { width: W, height: H, channels: 1 }, limitInputPixels: false })
  .blur(0.7)
  .toColourspace("b-w")
  .extractChannel(0)
  .raw()
  .toBuffer();
if (cloudBuf.length !== W * H) throw new Error(`cloud buffer has ${cloudBuf.length / (W * H)} channels`);
for (const k of ["2k", "4k", "8k"]) {
  const w = SIZES[k];
  await sharp(cloudBuf, { raw: { width: W, height: H, channels: 1 }, limitInputPixels: false })
    .resize(w, w / 2, { kernel: "lanczos3" })
    .jpeg({ quality: 86, mozjpeg: true, progressive: true })
    .toFile(path.join(out, `clouds-${k}.jpg`));
  console.log(`  clouds-${k}.jpg`);
}
await sharp(cloudBuf, { raw: { width: W, height: H, channels: 1 }, limitInputPixels: false })
  .resize(1600, 800)
  .jpeg({ quality: 80 })
  .toFile(path.join(work, "preview_clouds.jpg"));
console.log("done");
