"use client";

import { AdaptiveDpr, PerformanceMonitor } from "@react-three/drei";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { Bloom, ChromaticAberration, EffectComposer, Noise, Vignette } from "@react-three/postprocessing";
import { BlendFunction } from "postprocessing";
import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { QUALITY_PROFILES, stepDown, type QualityTier } from "@/lib/three/quality";
import { mulberry32 } from "@/lib/three/random";
import { buildRootSystem } from "./rootGeometry";
import {
  HOTSPOTS,
  TRAIL,
  particleFragment,
  particleVertex,
  rootFragment,
  rootVertex,
  waterFragment,
  waterVertex,
} from "./shaders";

const SPHERE_R = 1.55;
const GROW_SECONDS = 5.2;

/** Linear-space colours. Values >1 feed the bloom pass on purpose. */
const ACCENT = new THREE.Color("#46f0a0").convertSRGBToLinear();
const ACCENT_2 = new THREE.Color("#b8f56a").convertSRGBToLinear();
const SPARK = new THREE.Color("#ffcb5c").convertSRGBToLinear();
const BARK = new THREE.Color("#2a4a3a").convertSRGBToLinear();
const DEEP = new THREE.Color("#03140f").convertSRGBToLinear();

export interface RootHeroProps {
  tier: QualityTier;
  reducedMotion: boolean;
  onReady?: () => void;
  onTierChange?: (tier: QualityTier) => void;
  /** Element whose pointer movement drives the scene (the whole hero, not just the canvas). */
  eventSource?: HTMLElement | null;
  /** Stop rendering entirely (scrolled out of view). */
  paused?: boolean;
}

/** Shared state between the scene graph and the frame loop — no per-frame allocation. */
interface PointerState {
  world: THREE.Vector3;
  target: THREE.Vector3;
  strength: number;
  trail: THREE.Vector4[];
  lastTrailAt: number;
  lastMove: number;
}

function Scene({ tier, reducedMotion }: { tier: QualityTier; reducedMotion: boolean }) {
  const { camera, size, gl } = useThree();
  const profile = QUALITY_PROFILES[tier];
  const group = useRef<THREE.Group>(null);
  const plane = useMemo(() => new THREE.Plane(new THREE.Vector3(0, 0, 1), 0), []);
  const ray = useMemo(() => new THREE.Raycaster(), []);
  const ndc = useMemo(() => new THREE.Vector2(), []);
  const lightDir = useMemo(() => new THREE.Vector3(1, 1.2, 1.4).normalize(), []);

  const pointer = useRef<PointerState>({
    world: new THREE.Vector3(99, 99, 0),
    target: new THREE.Vector3(99, 99, 0),
    strength: 0,
    trail: Array.from({ length: TRAIL }, () => new THREE.Vector4(99, 99, 0, 0)),
    lastTrailAt: 0,
    lastMove: 0,
  });

  // Roots: geometry built once per tier, disposed on change/unmount.
  const roots = useMemo(
    () =>
      buildRootSystem({
        radialSegments: tier === "low" ? 6 : tier === "medium" ? 8 : 10,
        ringDensity: tier === "low" ? 12 : tier === "medium" ? 18 : 24,
        maxDepth: tier === "low" ? 2 : 3,
      }),
    [tier],
  );
  useEffect(() => () => roots.geometry.dispose(), [roots]);

  const rootMaterial = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: rootVertex,
        fragmentShader: rootFragment,
        uniforms: {
          uTime: { value: 0 },
          uGrow: { value: reducedMotion ? 1.2 : 0 },
          uSphereR: { value: SPHERE_R },
          uLightDir: { value: lightDir },
          uAccent: { value: ACCENT },
          uAccent2: { value: ACCENT_2 },
          uBark: { value: BARK },
        },
      }),
    [lightDir, reducedMotion],
  );

  const waterMaterial = useMemo(() => {
    const hot = roots.hotspots.slice(0, HOTSPOTS);
    return new THREE.ShaderMaterial({
      vertexShader: waterVertex,
      fragmentShader: waterFragment,
      transparent: true,
      depthWrite: false,
      uniforms: {
        uTime: { value: 0 },
        uGrow: { value: reducedMotion ? 1.2 : 0 },
        uLightDir: { value: lightDir },
        uAccent: { value: ACCENT },
        uDeep: { value: DEEP },
        uHot: { value: hot.map((h) => h.position) },
        uHotAt: { value: hot.map((h) => h.growAt) },
      },
    });
  }, [roots, lightDir, reducedMotion]);

  // Particles: positions + per-particle randoms, seeded.
  const particles = useMemo(() => {
    const count = profile.particles;
    const rng = mulberry32(7);
    const pos = new Float32Array(count * 3);
    const rand = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) {
      pos[i * 3] = (rng() - 0.5) * 14;
      pos[i * 3 + 1] = (rng() - 0.5) * 8;
      pos[i * 3 + 2] = rng() * 5.5 - 4.2; // z ∈ [-4.2, 1.3]: always well in front of the near plane
      rand[i * 4] = rng();
      rand[i * 4 + 1] = rng();
      rand[i * 4 + 2] = rng();
      rand[i * 4 + 3] = rng();
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    g.setAttribute("aRand", new THREE.BufferAttribute(rand, 4));
    const m = new THREE.ShaderMaterial({
      vertexShader: particleVertex,
      fragmentShader: particleFragment,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uPixelRatio: { value: gl.getPixelRatio() },
        uSize: { value: tier === "low" ? 26 : 18 },
        uPointer: { value: pointer.current.world },
        uPointerStrength: { value: 0 },
        uTrail: { value: pointer.current.trail },
        uAccent: { value: ACCENT },
        uSpark: { value: SPARK },
      },
    });
    return { geometry: g, material: m };
  }, [profile.particles, tier, gl]);
  useEffect(
    () => () => {
      particles.geometry.dispose();
      particles.material.dispose();
    },
    [particles],
  );
  useEffect(() => () => rootMaterial.dispose(), [rootMaterial]);
  useEffect(() => () => waterMaterial.dispose(), [waterMaterial]);

  // Composition: sphere sits right of the copy on wide screens, centred and
  // lower on narrow ones.
  const aspect = size.width / size.height;
  const wide = aspect > 1.15;
  const portrait = aspect < 0.8;
  const offset = useMemo(
    () => new THREE.Vector3(wide ? 1.75 : 0, wide ? -0.05 : portrait ? -2.4 : -1.2, 0),
    [wide, portrait],
  );

  useFrame((state, delta) => {
    const t = reducedMotion ? 6 : state.clock.elapsedTime;
    const p = pointer.current;

    // Pointer → world on the z=0 plane.
    ndc.set(state.pointer.x, state.pointer.y);
    ray.setFromCamera(ndc, camera);
    const moved = Math.abs(state.pointer.x) + Math.abs(state.pointer.y) > 0 && ray.ray.intersectPlane(plane, p.target);
    if (moved) {
      if (p.world.x > 50) p.world.copy(p.target);
      if (p.world.distanceToSquared(p.target) > 1e-5) p.lastMove = t;
    }
    p.world.lerp(p.target, 1 - Math.exp(-delta * 10));
    const active = t - p.lastMove < 1.2 ? 1 : 0;
    p.strength += (active - p.strength) * (1 - Math.exp(-delta * 4));

    // Wake: drop a trail point every 45ms; fade all points.
    if (t - p.lastTrailAt > 0.045 && active) {
      p.lastTrailAt = t;
      const last = p.trail.pop()!;
      last.set(p.world.x, p.world.y, 0, 1);
      p.trail.unshift(last);
    }
    for (const tr of p.trail) tr.w = Math.max(0, tr.w - delta * 1.1);

    // Moving key light so specular highlights are never static.
    lightDir.set(Math.cos(t * 0.11) * 1.4, 1.1 + Math.sin(t * 0.07) * 0.3, Math.sin(t * 0.11) * 1.2 + 1.3).normalize();

    // Growth reveal with an ease-out; then hold fully grown.
    const grow = reducedMotion ? 1.2 : Math.min(1.2, 1 - Math.pow(1 - Math.min(1, t / GROW_SECONDS), 2.4) + (t > GROW_SECONDS ? 0.2 : 0));
    rootMaterial.uniforms.uTime.value = t;
    rootMaterial.uniforms.uGrow.value = grow;
    waterMaterial.uniforms.uTime.value = t;
    waterMaterial.uniforms.uGrow.value = grow;
    particles.material.uniforms.uTime.value = t;
    particles.material.uniforms.uPointerStrength.value = p.strength;

    // Breathing + gentle camera parallax tied to the pointer.
    if (group.current) {
      const s = 1 + Math.sin(t * 0.42) * 0.009;
      group.current.scale.setScalar(s);
      group.current.rotation.y = t * 0.025;
    }
    const cx = state.pointer.x * 0.28;
    const cy = 0.15 + state.pointer.y * 0.18;
    camera.position.x += (cx - camera.position.x) * (1 - Math.exp(-delta * 2.2));
    camera.position.y += (cy - camera.position.y) * (1 - Math.exp(-delta * 2.2));
    camera.lookAt(offset.x * 0.42, offset.y * 0.5, 0);
  });

  return (
    <>
      <group position={offset}>
        <group ref={group}>
          <mesh geometry={roots.geometry} material={rootMaterial} frustumCulled={false} />
          <mesh material={waterMaterial} renderOrder={2}>
            <sphereGeometry args={[SPHERE_R, tier === "low" ? 64 : 128, tier === "low" ? 48 : 96]} />
          </mesh>
        </group>
      </group>
      <points geometry={particles.geometry} material={particles.material} frustumCulled={false} renderOrder={3} />
    </>
  );
}

/**
 * Tells the page the hero can be revealed — after the scene has actually been
 * composed once. `onCreated` fires before the first frame (shaders compiling,
 * roots uploading), so revealing there showed an empty canvas through the
 * poster's fade: a flash on every load.
 */
function ReadySignal({ onReady }: { onReady?: () => void }) {
  const sent = useRef(false);
  useFrame(() => {
    if (sent.current) return;
    sent.current = true;
    onReady?.();
  });
  useEffect(() => {
    // Demand mode renders once and waits; a GPU that never invalidates would
    // otherwise hold the poster forever.
    const id = window.setTimeout(() => {
      if (!sent.current) {
        sent.current = true;
        onReady?.();
      }
    }, 2_500);
    return () => window.clearTimeout(id);
  }, [onReady]);
  return null;
}

function Post({ tier }: { tier: QualityTier }) {
  const mode = QUALITY_PROFILES[tier].postprocessing;
  const caOffset = useMemo(() => new THREE.Vector2(0.00035, 0.00045), []);
  if (mode === "none") return null;
  if (mode === "bloom") {
    return (
      <EffectComposer multisampling={0}>
        <Bloom mipmapBlur intensity={0.75} luminanceThreshold={0.72} luminanceSmoothing={0.2} />
        <Vignette eskil={false} offset={0.25} darkness={0.75} />
      </EffectComposer>
    );
  }
  return (
    <EffectComposer multisampling={0}>
      <Bloom mipmapBlur intensity={0.85} luminanceThreshold={0.7} luminanceSmoothing={0.22} radius={0.7} />
      <ChromaticAberration offset={caOffset} radialModulation modulationOffset={0.35} blendFunction={BlendFunction.NORMAL} />
      <Noise premultiply opacity={0.18} blendFunction={BlendFunction.SOFT_LIGHT} />
      <Vignette eskil={false} offset={0.22} darkness={0.8} />
    </EffectComposer>
  );
}

export default function RootHero({ tier: initial, reducedMotion, onReady, onTierChange, eventSource, paused }: RootHeroProps) {
  const [tier, setTier] = useState<QualityTier>(initial);
  const profile = QUALITY_PROFILES[tier];

  return (
    <Canvas
      dpr={profile.dpr}
      gl={{ antialias: profile.antialias, powerPreference: "high-performance", alpha: true, stencil: false }}
      camera={{ position: [0, 0.15, 6.3], fov: 38, near: 0.1, far: 50 }}
      frameloop={paused ? "never" : reducedMotion ? "demand" : "always"}
      eventSource={eventSource ?? undefined}
      eventPrefix="client"
      onCreated={({ gl }) => {
        gl.setClearColor(0x000000, 0);
        gl.toneMapping = THREE.ACESFilmicToneMapping;
        gl.toneMappingExposure = 0.92;
      }}
      aria-hidden
    >
      <ReadySignal onReady={onReady} />
      <PerformanceMonitor
        flipflops={2}
        onDecline={() =>
          setTier((t) => {
            const next = stepDown(t);
            if (next !== t) onTierChange?.(next);
            return next;
          })
        }
      />
      <AdaptiveDpr pixelated={false} />
      <Scene tier={tier} reducedMotion={reducedMotion} />
      <Post tier={tier} />
    </Canvas>
  );
}
