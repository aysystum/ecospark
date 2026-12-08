// Fetches NASA imagery from GIBS (Global Imagery Browse Services, public
// domain) and stitches full equirectangular mosaics.
//
//   node scripts/fetch-nasa-textures.mjs <workDir>
//
// Layers (EPSG:4326, 512px tiles; level L tiles span 288/2^L degrees):
//   day    BlueMarble_ShadedRelief_Bathymetry  L5 → 20480×10240  (Blue Marble Next Generation, topo + bathy)
//   night  VIIRS_Black_Marble (2016)           L4 → 10240×5120
//   land   OSM_Land_Mask                       L4 → 10240×5120   (ocean mask for sun glint)
//   cloud  VIIRS NOAA-20 + NOAA-21 true colour    L4 → 10240×5120   (one real day; clouds extracted later)
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";

sharp.cache(false);
const work = path.resolve(process.argv[2] ?? "../_texture_src");
const BASE = "https://gibs.earthdata.nasa.gov/wmts/epsg4326/best";
const CLOUD_DAY = process.argv[3] ?? "2026-11-29";

const LAYERS = [
  { key: "day", path: "BlueMarble_ShadedRelief_Bathymetry/default/500m", level: 5, cols: 40, rows: 20, ext: "jpeg" },
  { key: "night", path: "VIIRS_Black_Marble/default/2016-01-01/500m", level: 4, cols: 20, rows: 10, ext: "png" },
  { key: "land", path: "OSM_Land_Mask/default/250m", level: 4, cols: 20, rows: 10, ext: "png" },
  { key: "noaa21", path: `VIIRS_NOAA21_CorrectedReflectance_TrueColor/default/${CLOUD_DAY}/250m`, level: 4, cols: 20, rows: 10, ext: "jpeg" },
  { key: "noaa20", path: `VIIRS_NOAA20_CorrectedReflectance_TrueColor/default/${CLOUD_DAY}/250m`, level: 4, cols: 20, rows: 10, ext: "jpeg" },
];

async function fetchTile(url, dest, tries = 4) {
  if (existsSync(dest)) return true;
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(30_000) });
      if (res.status === 404) return false;
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      writeFileSync(dest, Buffer.from(await res.arrayBuffer()));
      return true;
    } catch (e) {
      if (i === tries - 1) throw new Error(`${url}: ${e.message}`);
      await new Promise((r) => setTimeout(r, 800 * (i + 1)));
    }
  }
  return false;
}

async function pool(items, n, fn) {
  let i = 0;
  let done = 0;
  const workers = Array.from({ length: n }, async () => {
    while (i < items.length) {
      const item = items[i++];
      await fn(item);
      done++;
      if (done % 50 === 0) process.stdout.write(`${done}/${items.length} `);
    }
  });
  await Promise.all(workers);
}

for (const layer of LAYERS) {
  const dir = path.join(work, "tiles", layer.key);
  mkdirSync(dir, { recursive: true });
  const jobs = [];
  for (let r = 0; r < layer.rows; r++) for (let c = 0; c < layer.cols; c++) jobs.push({ r, c });
  console.log(`\n${layer.key}: ${jobs.length} tiles`);
  const missing = new Set();
  await pool(jobs, 12, async ({ r, c }) => {
    const ok = await fetchTile(`${BASE}/${layer.path}/${layer.level}/${r}/${c}.${layer.ext}`, path.join(dir, `${r}_${c}.${layer.ext}`));
    if (!ok) missing.add(`${r}_${c}`);
  });

  const W = layer.cols * 512;
  const H = layer.rows * 512;
  console.log(`\nstitching ${layer.key} ${W}×${H}${missing.size ? ` (${missing.size} empty tiles)` : ""}`);
  const composites = jobs
    .filter(({ r, c }) => !missing.has(`${r}_${c}`))
    .map(({ r, c }) => ({ input: path.join(dir, `${r}_${c}.${layer.ext}`), left: c * 512, top: r * 512 }));
  const background = layer.key === "land" ? { r: 0, g: 0, b: 0 } : { r: 0, g: 0, b: 0 };
  const out = path.join(work, `${layer.key}_${W}x${H}.png`);
  await sharp({ create: { width: W, height: H, channels: 3, background }, limitInputPixels: false })
    .composite(composites)
    .png({ compressionLevel: 3 })
    .toFile(out);
  console.log(`wrote ${out}`);
}
console.log("\nall layers fetched");
