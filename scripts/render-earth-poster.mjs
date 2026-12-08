// Ray-traces a still of the Earth (orthographic, NASA textures, sun-lit,
// with atmosphere) for loading states, no-WebGL fallbacks and share images.
//
//   node scripts/render-earth-poster.mjs
//
// Output → public/textures/earth/poster-{640,1280}.webp (transparent background)
import path from "node:path";
import sharp from "sharp";

const root = path.resolve(import.meta.dirname, "..", "public", "textures", "earth");
const DEG = Math.PI / 180;

async function rgb(file) {
  const { data, info } = await sharp(path.join(root, file)).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data, w: info.width, h: info.height, c: info.channels };
}
async function grey(file) {
  const { data, info } = await sharp(path.join(root, file)).toColourspace("b-w").extractChannel(0).raw().toBuffer({ resolveWithObject: true });
  return { data, w: info.width, h: info.height, c: 1 };
}

const [day, night, clouds] = await Promise.all([rgb("day-4k.jpg"), rgb("night-2k.jpg"), grey("clouds-4k.jpg")]);

function sample(t, u, v, ch) {
  const x = ((u % 1) + 1) % 1 * (t.w - 1);
  const y = Math.min(Math.max(1 - v, 0), 1) * (t.h - 1);
  const x0 = Math.floor(x), y0 = Math.floor(y);
  const x1 = (x0 + 1) % t.w, y1 = Math.min(y0 + 1, t.h - 1);
  const fx = x - x0, fy = y - y0;
  const at = (xx, yy) => t.data[(yy * t.w + xx) * t.c + ch] / 255;
  return (at(x0, y0) * (1 - fx) + at(x1, y0) * fx) * (1 - fy) + (at(x0, y1) * (1 - fx) + at(x1, y1) * fx) * fy;
}
const srgbToLin = (c) => Math.pow(c, 2.2);
const linToSrgb = (c) => Math.round(Math.pow(Math.min(1, Math.max(0, c)), 1 / 2.2) * 255);
const aces = (x) => (x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14);

// View centred on India, tilted to show the northern hemisphere; sun from upper left.
const centreLat = 18 * DEG, centreLon = 76 * DEG;
const sun = (() => {
  const v = [-0.62, 0.32, 0.72];
  const n = Math.hypot(...v);
  return v.map((x) => x / n);
})();

for (const size of [640, 1280]) {
  const R = size * 0.42;
  const cx = size / 2, cy = size / 2;
  const out = Buffer.alloc(size * size * 4);
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      const dx = (px + 0.5 - cx) / R;
      const dy = (cy - (py + 0.5)) / R;
      const r2 = dx * dx + dy * dy;
      const o = (py * size + px) * 4;
      if (r2 > 1) {
        // Atmosphere glow beyond the limb.
        const d = Math.sqrt(r2) - 1;
        const g = Math.exp(-d * 22) * 0.9;
        const lit = Math.max(0, (dx * sun[0] + dy * sun[1]) / Math.sqrt(r2) * 0.6 + 0.5);
        const a = g * (0.25 + 0.75 * lit);
        out[o] = linToSrgb(0.28 * 1.6);
        out[o + 1] = linToSrgb(0.55 * 1.6);
        out[o + 2] = linToSrgb(1.0 * 1.6);
        out[o + 3] = Math.round(Math.min(1, a) * 255);
        continue;
      }
      const dz = Math.sqrt(1 - r2);
      // View-space normal → world: rotate by centre latitude, then longitude.
      const cl = Math.cos(centreLat), sl = Math.sin(centreLat);
      const nx = dx, ny = dy * cl + dz * sl, nz = -dy * sl + dz * cl;
      const lat = Math.asin(ny);
      const lon = centreLon + Math.atan2(nx, nz);
      const u = (lon / DEG + 180) / 360;
      const v = 0.5 + lat / Math.PI;
      const NdL = dx * sun[0] + dy * sun[1] + dz * sun[2];
      const dayF = Math.min(1, Math.max(0, (NdL + 0.08) / 0.3));
      const cloud = sample(clouds, u + 0.0, v, 0);
      let r = srgbToLin(sample(day, u, v, 0)), g = srgbToLin(sample(day, u, v, 1)), b = srgbToLin(sample(day, u, v, 2));
      const diff = Math.max(0, (NdL + 0.06) / 1.06) * 1.2 + 0.015;
      r = r * diff; g = g * diff; b = b * diff;
      const cl2 = cloud * (0.15 + 0.85 * dayF);
      const cloudLit = (0.05 + 1.05 * Math.max(0, NdL + 0.1)) * dayF + 0.015;
      r = r * (1 - cl2) + cloudLit * cl2; g = g * (1 - cl2) + cloudLit * cl2; b = b * (1 - cl2) + cloudLit * cl2;
      const nightF = Math.min(1, Math.max(0, (0.06 - NdL) / 0.22));
      const nr = srgbToLin(sample(night, u, v, 0)), ng = srgbToLin(sample(night, u, v, 1)), nb = srgbToLin(sample(night, u, v, 2));
      r += (nr * 0.9 + nr * nr * 4) * nightF * (1 - 0.55 * cloud);
      g += (ng * 0.9 + ng * ng * 4) * nightF * (1 - 0.55 * cloud);
      b += (nb * 0.9 + nb * nb * 4) * nightF * (1 - 0.55 * cloud);
      const rim = Math.pow(1 - dz, 2.6) * (0.08 + 0.92 * dayF) * 0.6;
      r += 0.32 * rim; g += 0.58 * rim; b += 1.0 * rim;
      out[o] = linToSrgb(aces(r * 1.06));
      out[o + 1] = linToSrgb(aces(g * 1.06));
      out[o + 2] = linToSrgb(aces(b * 1.06));
      out[o + 3] = 255;
    }
  }
  await sharp(out, { raw: { width: size, height: size, channels: 4 } }).webp({ quality: 88, alphaQuality: 90 }).toFile(path.join(root, `poster-${size}.webp`));
  console.log(`poster-${size}.webp`);
}
