"use client";

import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useRef } from "react";
import * as THREE from "three";
import { earthFragment, earthVertex } from "./shaders";

/**
 * Close-orbit detail, streamed live from NASA GIBS (spec §24.3 tile streaming).
 *
 * The shipped ladder tops out at 16K (45.5 px per degree, ≈2.4 km/px). Close
 * in, the screen resolves finer than that, so Blue Marble Next Generation
 * tiles are fetched straight from NASA's WMTS — EPSG:4326, 512 px tiles:
 *   level 6 → 4.5° tiles, 114 px/deg (≈1 km/px)
 *   level 7 → 2.25° tiles, 228 px/deg (≈500 m/px, the dataset's native resolution)
 * GIBS sends `Access-Control-Allow-Origin: *`, so tiles upload as textures.
 *
 * The level comes from the pixels-per-degree the camera actually needs at the
 * centre of the view, so a standard display stops at level 6 and a high-DPI
 * one goes to 7 (with level-6 parents kept underneath, so a level change never
 * dips to the base map). Each tile is a sphere patch drawn over the base with
 * the same surface shader — lighting, glint, night lights and cloud shadows
 * all match — and fades in once decoded. Requests are nearest-first and
 * capped; tiles leaving the view are evicted least-recently-seen, disposing
 * the GPU texture and closing the bitmap, so memory stays flat however long
 * someone explores. Offline, it backs off and the 16K base carries the view.
 */

const GIBS = "https://gibs.earthdata.nasa.gov/wmts/epsg4326/best";
const DAY = `${GIBS}/BlueMarble_ShadedRelief_Bathymetry/default/500m`;
// VIIRS Black Marble at its native 500 m: close in, cities resolve into streets of light.
const NIGHT = `${GIBS}/VIIRS_Black_Marble/default/2016-01-01/500m`;
const BASE_PX_PER_DEG = 16384 / 360;
const MAX_WANTED = 40; // per level, nearest first
const MAX_RESIDENT = 64;
const MAX_INFLIGHT = 8;

interface DeepTile {
  key: string;
  level: number;
  mesh: THREE.Mesh;
  material: THREE.ShaderMaterial;
  texture: THREE.Texture | null;
  night: THREE.Texture | null;
  bitmaps: ImageBitmap[];
  loading: boolean;
  dead: boolean;
  fade: number;
  lastSeen: number;
}

const span = (level: number) => 288 / 2 ** level;
const cols = (level: number) => Math.round(360 / span(level));
const rows = (level: number) => Math.round(180 / span(level));

/** Central angle (deg) from the view centre to the frustum edge at half-angle `a`. */
function groundHalfAngle(dist: number, a: number): number {
  const s = dist * Math.sin(a);
  const rad = s >= 1 ? Math.acos(1 / dist) : Math.asin(s) - a;
  return THREE.MathUtils.radToDeg(rad);
}

export function DeepTiles({ baseUniforms }: { baseUniforms: Record<string, THREE.IUniform> }) {
  const group = useRef<THREE.Group>(null);
  const { camera, gl, size } = useThree();
  const tiles = useRef(new Map<string, DeepTile>());
  const net = useRef({ inflight: 0, failures: 0, backoffUntil: 0 });
  const local = useRef(new THREE.Vector3());
  const inv = useRef(new THREE.Matrix4());
  // Hysteresis on the level boundaries: without it, a camera settling on one
  // (or a dpr change) flips the level every few frames and every tile's fade
  // target with it — the whole visible patch flickers.
  const levelRef = useRef(0);

  useEffect(() => {
    const map = tiles.current;
    return () => {
      for (const t of map.values()) release(t, null);
      map.clear();
    };
  }, []);

  useFrame((state, delta) => {
    const g = group.current;
    if (!g) return;
    const now = state.clock.elapsedTime;
    const cam = camera as THREE.PerspectiveCamera;
    const dist = cam.position.length();
    const halfV = THREE.MathUtils.degToRad(cam.fov / 2);
    const halfH = Math.atan(Math.tan(halfV) * cam.aspect);

    // Pixels per degree of ground at the view centre (OrbitControls always looks at the core).
    const pxPerRadView = (size.height * gl.getPixelRatio()) / 2 / Math.tan(halfV);
    const pxPerDeg = (pxPerRadView / Math.max(dist - 1, 1e-3)) * (Math.PI / 180);
    // Enter a level only 15% past its boundary, leave it 15% before the
    // next, so noise in pxPerDeg never toggles the pyramid.
    const level = levelHysteresis(levelRef.current, pxPerDeg);
    levelRef.current = level;

    if (level) {
      inv.current.copy(g.matrixWorld).invert();
      const p = local.current.copy(cam.position).applyMatrix4(inv.current).normalize();
      const lat = 90 - THREE.MathUtils.radToDeg(Math.acos(THREE.MathUtils.clamp(p.y, -1, 1)));
      const lon = THREE.MathUtils.radToDeg(Math.atan2(p.z, -p.x)) - 180;
      const latHalf = groundHalfAngle(dist, halfV);
      const lonHalf = groundHalfAngle(dist, halfH) / Math.max(0.2, Math.cos(THREE.MathUtils.degToRad(lat)));
      const levels = level === 7 ? [6, 7] : [6];
      for (const L of levels) want(L, lat, lon, latHalf, lonHalf, now, g);
    }

    let loaded = 0;
    for (const t of tiles.current.values()) {
      const target = t.texture && t.lastSeen === now ? 1 : 0;
      t.fade += (target - t.fade) * Math.min(1, delta * 3);
      t.material.uniforms.uTileFade.value = t.fade;
      t.mesh.visible = t.fade > 0.01;
      if (!t.loading) loaded++;
    }
    if (loaded > MAX_RESIDENT) {
      const stale = [...tiles.current.values()]
        .filter((t) => !t.loading && t.fade <= 0.01 && t.lastSeen !== now)
        .sort((a, b) => a.lastSeen - b.lastSeen);
      for (const t of stale.slice(0, loaded - MAX_RESIDENT)) {
        release(t, g);
        tiles.current.delete(t.key);
      }
    }
  });

  function want(L: number, lat: number, lon: number, latHalf: number, lonHalf: number, now: number, g: THREE.Group) {
    const s = span(L);
    const C = cols(L);
    const R = rows(L);
    const r0 = Math.min(R - 1, Math.max(0, Math.floor((90 - lat) / s)));
    const c0 = ((Math.floor((lon + 180) / s) % C) + C) % C;
    const radR = Math.ceil(latHalf / s) + 1;
    const radC = Math.min(Math.floor(C / 2), Math.ceil(lonHalf / s) + 1);
    const cosLat = Math.max(0.2, Math.cos(THREE.MathUtils.degToRad(lat)));
    const list: [number, number, number][] = [];
    for (let dr = -radR; dr <= radR; dr++) {
      const r = r0 + dr;
      if (r < 0 || r >= R) continue;
      for (let dc = -radC; dc <= radC; dc++) {
        const c = (((c0 + dc) % C) + C) % C;
        list.push([r, c, dr * dr + (dc * cosLat) ** 2]);
      }
    }
    list.sort((a, b) => a[2] - b[2]);
    const n = net.current;
    for (let i = 0; i < list.length; i++) {
      const [r, c] = list[i];
      const key = `${L}/${r}/${c}`;
      let t = tiles.current.get(key);
      if (!t) {
        // New requests are nearest-first and capped; refreshes are not — an
        // already-loaded tile inside the frustum must keep its fade target at
        // 1 however far it sits from the view centre, or visible ground would
        // blink off whenever the cap is smaller than the frustum.
        if (i >= MAX_WANTED || n.inflight >= MAX_INFLIGHT || now < n.backoffUntil) continue;
        t = create(L, r, c, baseUniforms);
        tiles.current.set(key, t);
        g.add(t.mesh);
        load(t, r, c, n, now);
      }
      t.lastSeen = now;
    }
  }

  return <group ref={group} />;
}

/** Boundary-crossing needs ~15% of overshoot before the level changes. */
const MARGIN = 0.15;

function levelHysteresis(current: number, pxPerDeg: number): number {
  const b06 = BASE_PX_PER_DEG * 1.3;
  const b67 = 125;
  if (current === 0) {
    if (pxPerDeg <= b06 * (1 + MARGIN)) return 0;
    return pxPerDeg > b67 * (1 + MARGIN) ? 7 : 6;
  }
  if (current === 6) {
    if (pxPerDeg < b06 * (1 - MARGIN)) return 0;
    return pxPerDeg > b67 * (1 + MARGIN) ? 7 : 6;
  }
  // current === 7
  if (pxPerDeg >= b67 * (1 - MARGIN)) return 7;
  return pxPerDeg < b06 * (1 - MARGIN) ? 0 : 6;
}

function create(level: number, r: number, c: number, base: Record<string, THREE.IUniform>): DeepTile {
  const s = THREE.MathUtils.degToRad(span(level));
  // Patches follow three's SphereGeometry layout (phi = lon + 180°, theta = 90° − lat),
  // the same as the base sphere and the 16K patches.
  const geo = new THREE.SphereGeometry(1 + 0.0002 * level, 12, 12, c * s, s, r * s, s);
  const material = new THREE.ShaderMaterial({
    vertexShader: earthVertex,
    fragmentShader: earthFragment,
    uniforms: { ...base, uDay: { value: null }, uNight: { value: base.uNight.value }, uTile: { value: 1 }, uTileFade: { value: 0 }, uTileNight: { value: 0 } },
    transparent: true,
    depthWrite: false,
  });
  const mesh = new THREE.Mesh(geo, material);
  mesh.visible = false;
  mesh.renderOrder = 1 + level / 10; // above the 16K patches, finer levels on top, below clouds
  return { key: `${level}/${r}/${c}`, level, mesh, material, texture: null, night: null, bitmaps: [], loading: true, dead: false, fade: 0, lastSeen: 0 };
}

async function fetchBitmap(url: string, signal: AbortSignal): Promise<ImageBitmap> {
  const res = await fetch(url, { signal, mode: "cors", credentials: "omit" });
  if (!res.ok) throw new Error(String(res.status));
  return createImageBitmap(await res.blob(), { imageOrientation: "flipY", premultiplyAlpha: "none", colorSpaceConversion: "none" });
}

function toTexture(bitmap: ImageBitmap): THREE.Texture {
  const tex = new THREE.Texture(bitmap as unknown as HTMLImageElement);
  tex.flipY = false; // flipped during decode
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

function load(t: DeepTile, r: number, c: number, n: { inflight: number; failures: number; backoffUntil: number }, now: number) {
  n.inflight++;
  const ctrl = new AbortController();
  const timer = window.setTimeout(() => ctrl.abort(), 15_000);
  const path = `${t.level}/${r}/${c}`;
  // Day is required; night is a bonus (a failed night tile falls back to the 4K lights).
  Promise.all([fetchBitmap(`${DAY}/${path}.jpeg`, ctrl.signal), fetchBitmap(`${NIGHT}/${path}.png`, ctrl.signal).catch(() => null)])
    .then(([day, night]) => {
      if (t.dead) {
        day.close();
        night?.close();
        return;
      }
      t.texture = toTexture(day);
      t.bitmaps.push(day);
      t.material.uniforms.uDay.value = t.texture;
      if (night) {
        t.night = toTexture(night);
        t.bitmaps.push(night);
        t.material.uniforms.uNight.value = t.night;
        t.material.uniforms.uTileNight.value = 1;
      }
      n.failures = 0;
    })
    .catch(() => {
      // Offline or blocked: back off for a while; the 16K base keeps the view intact.
      if (++n.failures >= 4) n.backoffUntil = now + 30;
    })
    .finally(() => {
      window.clearTimeout(timer);
      t.loading = false;
      n.inflight--;
    });
}

function release(t: DeepTile, g: THREE.Group | null) {
  t.dead = true;
  g?.remove(t.mesh);
  t.mesh.geometry.dispose();
  t.material.dispose();
  t.texture?.dispose();
  t.night?.dispose();
  for (const b of t.bitmaps) b.close();
  t.texture = null;
  t.night = null;
  t.bitmaps = [];
}
