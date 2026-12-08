"use client";

import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { mulberry32 } from "@/lib/three/random";
import { skyFragment, skyVertex } from "./shaders";

/**
 * Deep space behind the Earth. With the NASA star map loaded, the sky is
 * the real J2000 sky, rotated by Greenwich sidereal time so constellations
 * sit where they actually are relative to the Earth. Before it arrives (or
 * on low tiers) a seeded point field stands in.
 */
export function Sky({
  stars,
  gmstRad,
  earth,
  exposure = 1,
}: {
  stars: THREE.Texture | null;
  gmstRad: number;
  earth: React.RefObject<THREE.Group | null>;
  exposure?: number;
}) {
  const uniforms = useMemo(
    () => ({ uStars: { value: stars }, uGmst: { value: gmstRad }, uExposure: { value: exposure }, uToEarth: { value: new THREE.Matrix3() } }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  const m4 = useMemo(() => new THREE.Matrix4(), []);
  // Owned material (see Earth.tsx): the uniforms we write each frame are the ones the GPU reads.
  const material = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: skyVertex,
        fragmentShader: skyFragment,
        uniforms,
        side: THREE.BackSide,
        depthWrite: false,
        depthTest: false,
      }),
    [uniforms],
  );
  useEffect(() => () => material.dispose(), [material]);

  useFrame(() => {
    uniforms.uStars.value = stars;
    uniforms.uGmst.value = gmstRad;
    uniforms.uExposure.value = exposure;
    const g = earth.current;
    if (g) {
      // world → Earth-fixed: inverse of the Earth group's world rotation.
      m4.extractRotation(g.matrixWorld).invert();
      uniforms.uToEarth.value.setFromMatrix4(m4);
    }
  });

  return (
    <>
      {stars ? (
        <mesh frustumCulled={false} renderOrder={-10} material={material}>
          <sphereGeometry args={[50, 64, 32]} />
        </mesh>
      ) : (
        <PointStars />
      )}
    </>
  );
}

function PointStars({ count = 4000 }: { count?: number }) {
  const geo = useMemo(() => {
    const rng = mulberry32(42);
    const pos = new Float32Array(count * 3);
    const col = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const u = rng() * 2 - 1;
      const t = rng() * Math.PI * 2;
      const r = Math.sqrt(1 - u * u);
      pos.set([r * Math.cos(t) * 40, u * 40, r * Math.sin(t) * 40], i * 3);
      const b = 0.4 + Math.pow(rng(), 6) * 1.6;
      const warm = rng();
      col.set([b * (warm > 0.8 ? 1 : 0.85), b * 0.9, b * (warm < 0.3 ? 1.1 : 0.9)], i * 3);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    g.setAttribute("color", new THREE.BufferAttribute(col, 3));
    return g;
  }, [count]);
  return (
    <points geometry={geo} frustumCulled={false} renderOrder={-10}>
      <pointsMaterial size={1.4} sizeAttenuation={false} vertexColors depthWrite={false} transparent opacity={0.9} />
    </points>
  );
}

/* ── Activity: pulses, beacons, the user's light ───────────────────────── */

export interface Pulse {
  id: string;
  lat: number;
  lon: number;
  at: number; // ms timestamp
  color?: string;
}

const PULSE_POOL = 64;
const PULSE_MS = 2600;

const pulseVertex = /* glsl */ `
attribute float aStart;
attribute vec3 aColor;
uniform float uNow;
varying vec2 vUv;
varying float vAge;
varying vec3 vColor;
void main() {
  vUv = uv;
  vColor = aColor;
  vAge = clamp((uNow - aStart) / ${PULSE_MS.toFixed(1)}, 0.0, 1.0);
  float s = 0.02 + vAge * 0.075;
  vec4 local = instanceMatrix * vec4(position * s, 1.0);
  gl_Position = projectionMatrix * modelViewMatrix * local;
}
`;
const pulseFragment = /* glsl */ `
varying vec2 vUv;
varying float vAge;
varying vec3 vColor;
void main() {
  float d = length(vUv - 0.5) * 2.0;
  float ring = smoothstep(0.62, 0.86, d) * (1.0 - smoothstep(0.86, 1.0, d));
  float core = (1.0 - smoothstep(0.0, 0.35, d)) * (1.0 - vAge);
  float a = (ring * 0.9 + core * 0.8) * (1.0 - vAge) * step(vAge, 0.999);
  gl_FragColor = vec4(vColor * (1.4 + core * 2.0), a);
}
`;

export function Pulses({ pulses }: { pulses: Pulse[] }) {
  const mesh = useRef<THREE.InstancedMesh>(null);
  const { geometry, material } = useMemo(() => {
    const g = new THREE.PlaneGeometry(1, 1);
    g.setAttribute("aStart", new THREE.InstancedBufferAttribute(new Float32Array(PULSE_POOL).fill(-1e9), 1));
    g.setAttribute("aColor", new THREE.InstancedBufferAttribute(new Float32Array(PULSE_POOL * 3).fill(1), 3));
    const m = new THREE.ShaderMaterial({
      vertexShader: pulseVertex,
      fragmentShader: pulseFragment,
      uniforms: { uNow: { value: 0 } },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    return { geometry: g, material: m };
  }, []);

  const seen = useRef(new Map<string, number>());
  // Times are relative to mount: absolute epoch milliseconds (~1.8e12) would
  // lose all sub-second precision in a float32 shader uniform.
  const base = useRef(0);
  useEffect(() => {
    base.current = Date.now();
  }, []);
  const cursor = useRef(0);
  const tmp = useMemo(() => new THREE.Object3D(), []);
  const color = useMemo(() => new THREE.Color(), []);

  useFrame(() => {
    const m = mesh.current;
    if (!m) return;
    material.uniforms.uNow.value = Date.now() - base.current;
    let dirty = false;
    for (const p of pulses) {
      if (seen.current.has(p.id)) continue;
      const slot = cursor.current++ % PULSE_POOL;
      seen.current.set(p.id, slot);
      const [x, y, z] = toXYZ(p.lat, p.lon, 1.008);
      tmp.position.set(x, y, z);
      tmp.lookAt(x * 2, y * 2, z * 2);
      tmp.updateMatrix();
      m.setMatrixAt(slot, tmp.matrix);
      (geometry.getAttribute("aStart") as THREE.InstancedBufferAttribute).setX(slot, p.at - base.current);
      color.set(p.color ?? "#46f0a0").convertSRGBToLinear();
      (geometry.getAttribute("aColor") as THREE.InstancedBufferAttribute).setXYZ(slot, color.r, color.g, color.b);
      dirty = true;
    }
    if (dirty) {
      m.instanceMatrix.needsUpdate = true;
      geometry.getAttribute("aStart").needsUpdate = true;
      geometry.getAttribute("aColor").needsUpdate = true;
      if (seen.current.size > 512) seen.current.clear();
    }
  });

  return <instancedMesh ref={mesh} args={[geometry, material, PULSE_POOL]} frustumCulled={false} renderOrder={4} />;
}

export function UserLight({ lat, lon, intensity = 1 }: { lat: number; lon: number; intensity?: number }) {
  const ring = useRef<THREE.Mesh>(null);
  const [x, y, z] = toXYZ(lat, lon, 1.004);
  useFrame((s) => {
    const r = ring.current;
    if (!r) return;
    const t = (s.clock.elapsedTime % 2.4) / 2.4;
    r.scale.setScalar(0.015 + t * 0.05);
    (r.material as THREE.MeshBasicMaterial).opacity = (1 - t) * 0.9 * intensity;
  });
  return (
    <group position={[x, y, z]} onUpdate={(g) => g.lookAt(x * 2, y * 2, z * 2)}>
      <mesh>
        <circleGeometry args={[0.006, 24]} />
        <meshBasicMaterial color={new THREE.Color("#ffe7a3").multiplyScalar(4 * intensity)} toneMapped={false} />
      </mesh>
      <mesh ref={ring}>
        <ringGeometry args={[0.8, 1, 48]} />
        <meshBasicMaterial color={new THREE.Color("#ffcb5c").multiplyScalar(2.5)} transparent depthWrite={false} toneMapped={false} blending={THREE.AdditiveBlending} />
      </mesh>
    </group>
  );
}

function toXYZ(lat: number, lon: number, r: number): [number, number, number] {
  const phi = ((lon + 180) * Math.PI) / 180;
  const theta = ((90 - lat) * Math.PI) / 180;
  return [-r * Math.cos(phi) * Math.sin(theta), r * Math.cos(theta), r * Math.sin(phi) * Math.sin(theta)];
}
