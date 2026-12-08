// Tone-maps NASA SVS Deep Star Maps 2020 (8K OpenEXR, J2000 equatorial,
// equirectangular) to 8-bit sRGB for the globe's sky.
//
//   node scripts/build-starmap.mjs <path/to/starmap_2020_8k.exr>
//
// Output → public/textures/sky/stars-{4k,8k}.jpg
import { mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import * as THREE from "three";
import { EXRLoader } from "three/examples/jsm/loaders/EXRLoader.js";

const file = path.resolve(process.argv[2]);
const out = path.resolve(import.meta.dirname, "..", "public", "textures", "sky");
mkdirSync(out, { recursive: true });

const buf = readFileSync(file);
const loader = new EXRLoader();
loader.setDataType(THREE.FloatType);
const exr = loader.parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
const { width: W, height: H, data } = exr;
const channels = data.length / (W * H);
console.log(`decoded ${W}×${H}, ${channels} channels`);

// Luminance distribution → exposure. Map the 99.97th percentile (bright
// stars) near white and let the diffuse Milky Way sit low and soft.
const sample = new Float32Array(Math.floor((W * H) / 16));
for (let i = 0, j = 0; j < sample.length; i += 16, j++) {
  const p = i * channels;
  sample[j] = 0.2126 * data[p] + 0.7152 * data[p + 1] + 0.0722 * data[p + 2];
}
sample.sort();
const pct = (q) => sample[Math.min(sample.length - 1, Math.floor(q * sample.length))];
const p50 = pct(0.5);
const p999 = pct(0.9997);
console.log(`luminance p50=${p50.toExponential(3)} p99.97=${p999.toExponential(3)}`);
const exposure = 2.2 / Math.max(p999, 1e-9);

const rgb = Buffer.alloc(W * H * 3);
const tone = (v) => {
  const x = 1 - Math.exp(-Math.max(0, v) * exposure); // soft shoulder
  return Math.round(Math.pow(x, 1 / 2.2) * 255);
};
// EXRLoader returns rows bottom-up (GL convention); images are top-down.
for (let y = 0; y < H; y++) {
  const srcRow = H - 1 - y;
  for (let x = 0; x < W; x++) {
    const p = (srcRow * W + x) * channels;
    const q = (y * W + x) * 3;
    rgb[q] = tone(data[p]);
    rgb[q + 1] = tone(data[p + 1]);
    rgb[q + 2] = tone(data[p + 2]);
  }
}

const img = sharp(rgb, { raw: { width: W, height: H, channels: 3 }, limitInputPixels: false });
await img.clone().jpeg({ quality: 92, mozjpeg: true, chromaSubsampling: "4:4:4" }).toFile(path.join(out, "stars-8k.jpg"));
await img.clone().resize(4096, 2048, { kernel: "lanczos3" }).jpeg({ quality: 92, mozjpeg: true, chromaSubsampling: "4:4:4" }).toFile(path.join(out, "stars-4k.jpg"));
await img.clone().resize(1600, 800).jpeg({ quality: 82 }).toFile(path.join(path.dirname(file), "preview_stars.jpg"));
console.log("wrote stars-8k.jpg, stars-4k.jpg");
