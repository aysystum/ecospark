"use client";

import { useFrame, useThree } from "@react-three/fiber";
import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef } from "react";
import * as THREE from "three";
import type { QualityTier } from "@/lib/three/quality";
import { atmosphereFragment, atmosphereVertex, cloudFragment, cloudVertex, earthFragment, earthVertex } from "./shaders";
import { dropTexture, loadTexture, setMaxAnisotropy, type EarthMaps } from "./textures";
import { DeepTiles } from "./DeepTiles";

export const CLOUD_RADIUS = 1.0065;
export const ATMOS_RADIUS = 1.028;

export interface EarthHandle {
  /** The spinning, Earth-fixed group — markers and pulses mount inside it. */
  earth: THREE.Group | null;
  /** Current sun direction in world space. */
  sun: THREE.Vector3;
}

interface Props {
  maps: EarthMaps;
  tier: QualityTier;
  sun: THREE.Vector3; // world space, mutated by the parent each frame
  spin: number; // rad/s; 0 in live mode
  initialSpin: number; // rad
  clouds: boolean;
  lights: boolean;
  reducedMotion: boolean;
  detailTiles: boolean;
  children?: React.ReactNode;
}

// Vertex cost is negligible next to the fragment work, and a coarse sphere shows
// facets on the limb when zoomed, so only software renderers get fewer.
const SEGMENTS: Record<QualityTier, [number, number]> = {
  low: [128, 96],
  medium: [256, 192],
  high: [256, 192],
  ultra: [320, 240],
};

export const Earth = forwardRef<EarthHandle, Props>(function Earth(
  { maps, tier, sun, spin, initialSpin, clouds, lights, reducedMotion, detailTiles, children },
  ref,
) {
  const { gl, camera } = useThree();
  const earthGroup = useRef<THREE.Group>(null);
  const cloudMesh = useRef<THREE.Mesh>(null);
  const axis = useMemo(() => new THREE.Vector3(0, 1, 0), []);
  const cloudOffset = useMemo(() => new THREE.Vector2(0, 0), []);

  useImperativeHandle(ref, () => ({ earth: earthGroup.current, sun }), [sun]);

  useEffect(() => {
    setMaxAnisotropy(gl.capabilities.getMaxAnisotropy());
  }, [gl]);

  const uniforms = useMemo(
    () => ({
      uDay: { value: maps.day },
      uNight: { value: maps.night },
      uWater: { value: maps.water },
      uClouds: { value: maps.clouds },
      uSunDir: { value: sun },
      uAxis: { value: axis },
      uCloudOffset: { value: cloudOffset },
      uNightIntensity: { value: lights ? 1 : 0 },
      uCloudShadows: { value: clouds ? 1 : 0 },
      uTile: { value: 0 },
      uTileFade: { value: 1 },
      uTileNight: { value: 0 },
    }),
    // Texture swaps are applied below without rebuilding the material.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  const cloudUniforms = useMemo(
    () => ({
      uClouds: { value: maps.clouds },
      uSunDir: { value: sun },
      uCloudOffset: { value: cloudOffset },
      uOpacity: { value: 1 },
      uCloudSize: { value: new THREE.Vector2(2048, 1024) },
      uCubic: { value: 0 },
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  useEffect(() => {
    uniforms.uDay.value = maps.day;
    uniforms.uNight.value = maps.night;
    uniforms.uWater.value = maps.water;
    uniforms.uClouds.value = maps.clouds;
    cloudUniforms.uClouds.value = maps.clouds;
    const img = maps.clouds.image as { width?: number; height?: number } | null;
    if (img?.width && img.height) cloudUniforms.uCloudSize.value.set(img.width, img.height);
  });
  useEffect(() => {
    uniforms.uNightIntensity.value = lights ? 1 : 0;
  }, [lights, uniforms]);

  const atmosUniforms = useMemo(() => ({ uSunDir: { value: sun }, uIntensity: { value: 1 } }), [sun]);

  // Materials are constructed here, not via <shaderMaterial uniforms>: fiber copies
  // a `uniforms` prop into the material's own objects, which would detach the
  // objects we update (texture upgrades, toggles) from what the GPU actually reads.
  const earthMat = useMemo(() => new THREE.ShaderMaterial({ vertexShader: earthVertex, fragmentShader: earthFragment, uniforms }), [uniforms]);
  const cloudMat = useMemo(
    () => new THREE.ShaderMaterial({ vertexShader: cloudVertex, fragmentShader: cloudFragment, uniforms: cloudUniforms, transparent: true, depthWrite: false }),
    [cloudUniforms],
  );
  const atmosMat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: atmosphereVertex,
        fragmentShader: atmosphereFragment,
        uniforms: atmosUniforms,
        side: THREE.BackSide,
        blending: THREE.AdditiveBlending,
        transparent: true,
        depthWrite: false,
      }),
    [atmosUniforms],
  );
  useEffect(() => () => earthMat.dispose(), [earthMat]);
  useEffect(() => () => cloudMat.dispose(), [cloudMat]);
  useEffect(() => () => atmosMat.dispose(), [atmosMat]);

  const [ws, hs] = SEGMENTS[tier];
  const earthGeo = useMemo(() => new THREE.SphereGeometry(1, ws, hs), [ws, hs]);
  const cloudGeo = useMemo(() => new THREE.SphereGeometry(CLOUD_RADIUS, Math.max(96, ws / 2), Math.max(72, hs / 2)), [ws, hs]);
  const atmosGeo = useMemo(() => new THREE.SphereGeometry(ATMOS_RADIUS, 96, 72), []);
  useEffect(() => () => earthGeo.dispose(), [earthGeo]);
  useEffect(() => () => cloudGeo.dispose(), [cloudGeo]);
  useEffect(() => () => atmosGeo.dispose(), [atmosGeo]);

  useEffect(() => {
    if (earthGroup.current) earthGroup.current.rotation.y = initialSpin;
  }, [initialSpin]);

  useFrame((_, delta) => {
    const g = earthGroup.current;
    if (!g) return;
    if (!reducedMotion && spin !== 0) g.rotation.y += spin * Math.min(delta, 0.1);
    // World-space axis of the spinning frame, for the cloud-shadow tangent basis.
    axis.set(0, 1, 0).applyQuaternion(g.getWorldQuaternion(tmpQ)).normalize();
    // Clouds drift slowly against the surface — real weather moves.
    if (!reducedMotion) cloudOffset.x = (cloudOffset.x + delta * 0.0009) % 1;
    // Descending toward the surface, the cloud deck thins (as in orbital
    // imagery viewers) so the 16K ground detail reads, and switches to bicubic
    // sampling once its texels would be magnified.
    const d = camera.position.length();
    const deck = THREE.MathUtils.lerp(0.28, 1, THREE.MathUtils.smoothstep(d, 1.32, 2.05));
    cloudUniforms.uOpacity.value = deck;
    cloudUniforms.uCubic.value = d < 2.4 ? 1 : 0;
    uniforms.uCloudShadows.value = clouds ? deck : 0;
  });

  return (
    <group ref={earthGroup}>
      <mesh geometry={earthGeo} material={earthMat} renderOrder={0} />
      {detailTiles && <DetailTiles baseUniforms={uniforms} />}
      {detailTiles && <DeepTiles baseUniforms={uniforms} />}
      <mesh ref={cloudMesh} geometry={cloudGeo} material={cloudMat} visible={clouds} renderOrder={2} />
      <mesh geometry={atmosGeo} material={atmosMat} renderOrder={3} />
      {children}
    </group>
  );
});

const tmpQ = new THREE.Quaternion();

/* ── 16K-equivalent detail (§24.3) ─────────────────────────────────────── */
// The 16384×8192 Blue Marble is cut into 8×4 tiles of 2048² (45°×45°). When
// the camera is close, tiles facing it stream in over the base map and fade
// up; tiles that leave view are released (LRU, max 10 resident).

const TILE_ROWS = 4;
const TILE_COLS = 8;
const MAX_RESIDENT = 10;
const ZOOM_IN_DISTANCE = 2.05;

interface TileState {
  mesh: THREE.Mesh;
  material: THREE.ShaderMaterial;
  center: THREE.Vector3;
  texture: THREE.Texture | null;
  loading: boolean;
  lastSeen: number;
  fade: number;
}

function DetailTiles({ baseUniforms }: { baseUniforms: Record<string, THREE.IUniform> }) {
  const group = useRef<THREE.Group>(null);
  const { camera } = useThree();

  const tiles = useMemo(() => {
    const out: TileState[] = [];
    for (let r = 0; r < TILE_ROWS; r++) {
      for (let c = 0; c < TILE_COLS; c++) {
        const phiStart = (c / TILE_COLS) * Math.PI * 2;
        const thetaStart = (r / TILE_ROWS) * Math.PI;
        const geo = new THREE.SphereGeometry(1.0004, 48, 48, phiStart, (Math.PI * 2) / TILE_COLS, thetaStart, Math.PI / TILE_ROWS);
        const material = new THREE.ShaderMaterial({
          vertexShader: earthVertex,
          fragmentShader: earthFragment,
          uniforms: { ...baseUniforms, uDay: { value: null }, uTile: { value: 1 }, uTileFade: { value: 0 } },
          transparent: true,
          depthWrite: false,
        });
        const mesh = new THREE.Mesh(geo, material);
        mesh.visible = false;
        mesh.renderOrder = 1;
        mesh.userData = { r, c };
        const phi = phiStart + Math.PI / TILE_COLS;
        const theta = thetaStart + Math.PI / TILE_ROWS / 2;
        const center = new THREE.Vector3(-Math.cos(phi) * Math.sin(theta), Math.cos(theta), Math.sin(phi) * Math.sin(theta));
        out.push({ mesh, material, center, texture: null, loading: false, lastSeen: 0, fade: 0 });
      }
    }
    return out;
  }, [baseUniforms]);

  useEffect(() => {
    const g = group.current;
    if (!g) return;
    for (const t of tiles) g.add(t.mesh);
    return () => {
      for (const t of tiles) {
        g.remove(t.mesh);
        t.mesh.geometry.dispose();
        t.material.dispose();
      }
    };
  }, [tiles]);

  const camDir = useMemo(() => new THREE.Vector3(), []);
  const world = useMemo(() => new THREE.Vector3(), []);

  // Hysteresis on the zoom boundary: without it, a camera settling near
  // ZOOM_IN_DISTANCE (OrbitControls damping overshoots) flips tiles'
  // fade targets every few frames and the surface flickers.
  const engaged = useRef(false);

  useFrame((state, delta) => {
    const g = group.current;
    if (!g) return;
    const dist = camera.position.length();
    if (dist < ZOOM_IN_DISTANCE - 0.05) engaged.current = true;
    else if (dist > ZOOM_IN_DISTANCE + 0.05) engaged.current = false;
    const close = engaged.current;
    camDir.copy(camera.position).normalize();
    const now = state.clock.elapsedTime;
    let resident = 0;
    const q = g.getWorldQuaternion(tmpQ);
    for (const t of tiles) {
      world.copy(t.center).applyQuaternion(q);
      const facing = world.dot(camDir);
      const wanted = close && facing > 0.45;
      if (wanted) {
        t.lastSeen = now;
        if (!t.texture && !t.loading) {
          t.loading = true;
          const { r, c } = t.mesh.userData as { r: number; c: number };
          loadTexture(`day16k/${r}-${c}.jpg`, true)
            .then((tex) => {
              t.texture = tex;
              t.material.uniforms.uDay.value = tex;
            })
            .finally(() => (t.loading = false));
        }
      }
      const target = wanted && t.texture ? 1 : 0;
      t.fade += (target - t.fade) * Math.min(1, delta * 4);
      t.material.uniforms.uTileFade.value = t.fade;
      t.mesh.visible = t.fade > 0.01;
      if (t.texture) resident++;
    }
    // Release the least-recently-seen tiles beyond the budget.
    if (resident > MAX_RESIDENT) {
      const stale = tiles.filter((t) => t.texture && t.fade < 0.01).sort((a, b) => a.lastSeen - b.lastSeen);
      for (const t of stale.slice(0, resident - MAX_RESIDENT)) {
        const { r, c } = t.mesh.userData as { r: number; c: number };
        t.material.uniforms.uDay.value = null;
        t.texture = null;
        dropTexture(`day16k/${r}-${c}.jpg`); // release VRAM; re-entry refetches (HTTP-cached)
      }
    }
  });

  return <group ref={group} />;
}
