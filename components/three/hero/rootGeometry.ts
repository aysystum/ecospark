import * as THREE from "three";
import { SimplexNoise } from "three/examples/jsm/math/SimplexNoise.js";
import { mulberry32, range } from "@/lib/three/random";

/**
 * Procedural root system — spec §9.1.
 *
 * Deterministic: the same seed yields the same composition for every visitor,
 * and nothing is downloaded. Roots enter from outside the frame and are drawn
 * onto a shell just above and below the water sphere's surface, so they keep
 * crossing it — which is where the water lights from beneath.
 *
 * Output is one merged, indexed BufferGeometry (a single draw call) with
 * per-vertex attributes the shader uses to animate growth and energy pulses:
 *   aGrowAt  0..1  when this vertex appears during the growth reveal
 *   aT       0..1  position along its own branch (base → tip)
 *   aBranch  0..1  a per-branch random, to desynchronise pulses
 */

export interface RootOptions {
  seed: number;
  sphereRadius: number;
  primaries: number;
  maxDepth: number;
  radialSegments: number;
  /** Tube rings per unit of curve length. */
  ringDensity: number;
}

interface Branch {
  points: THREE.Vector3[];
  radius: number;
  depth: number;
  birth: number;
  duration: number;
  seed: number;
}

export interface RootSystem {
  geometry: THREE.BufferGeometry;
  /** Points where roots run closest to the surface, for the water's under-glow. */
  hotspots: { position: THREE.Vector3; growAt: number }[];
}

export const DEFAULT_ROOT_OPTIONS: RootOptions = {
  seed: 20261202,
  sphereRadius: 1.55,
  primaries: 7,
  maxDepth: 3,
  radialSegments: 9,
  ringDensity: 22,
};

export function buildRootSystem(opts: Partial<RootOptions> = {}): RootSystem {
  const o = { ...DEFAULT_ROOT_OPTIONS, ...opts };
  const rng = mulberry32(o.seed);
  const noise = new SimplexNoise({ random: rng });
  const R = o.sphereRadius;
  const branches: Branch[] = [];

  const tmp = new THREE.Vector3();
  const toCenter = new THREE.Vector3();
  const tangent = new THREE.Vector3();
  const axis = new THREE.Vector3(0.25, 1, 0.1).normalize();

  function grow(start: THREE.Vector3, dir: THREE.Vector3, radius: number, depth: number, birth: number, steps: number) {
    const branchSeed = rng();
    const points = [start.clone()];
    const p = start.clone();
    const d = dir.clone().normalize();
    const step = depth === 0 ? 0.16 : 0.11;
    const shell = R * range(rng, 0.97, 1.06);
    const swirl = range(rng, -1, 1) > 0 ? 1 : -1;

    for (let i = 0; i < steps; i++) {
      const f = 0.55;
      const s = branchSeed * 100;
      // Curl-ish wander from three decorrelated noise lookups.
      tmp.set(
        noise.noise3d(p.x * f + s, p.y * f, p.z * f),
        noise.noise3d(p.x * f, p.y * f + s + 31.7, p.z * f),
        noise.noise3d(p.x * f, p.y * f, p.z * f + s + 77.3),
      );
      d.addScaledVector(tmp, 0.32);

      // Shell attraction: pull toward a radius just above/below the surface.
      const dist = p.length();
      toCenter.copy(p).multiplyScalar(-1 / Math.max(dist, 1e-4));
      const err = dist - shell;
      d.addScaledVector(toCenter, THREE.MathUtils.clamp(err * 0.9, -0.5, 1.4));

      // Tangential sweep around a tilted axis so roots wrap the sphere.
      if (dist < R * 1.6) {
        tangent.crossVectors(axis, p).normalize().multiplyScalar(swirl * 0.22);
        d.add(tangent);
      }

      d.normalize();
      p.addScaledVector(d, step * range(rng, 0.85, 1.15));
      points.push(p.clone());

      // Recursive offshoots, rarer as depth increases and near the tip.
      const t = i / steps;
      if (depth < o.maxDepth && i > 3 && t < 0.85 && rng() < 0.06 / (depth + 1)) {
        const childDir = d.clone().applyAxisAngle(
          tmp.set(rng() - 0.5, rng() - 0.5, rng() - 0.5).normalize(),
          range(rng, 0.45, 0.95),
        );
        const childRadius = radius * (1 - t) * range(rng, 0.5, 0.68);
        const childSteps = Math.floor(steps * range(rng, 0.35, 0.6) * (1 - t * 0.5));
        if (childRadius > 0.004 && childSteps > 6) {
          grow(p, childDir, childRadius, depth + 1, birth + t * branchDuration(depth), childSteps);
        }
      }
    }

    branches.push({ points, radius, depth, birth, duration: branchDuration(depth), seed: branchSeed });
  }

  function branchDuration(depth: number) {
    return 0.55 - depth * 0.1;
  }

  // Primaries enter from beyond the frame on the sphere's open side (right,
  // top, bottom) and always behind the camera plane, so no tube ever sweeps
  // past the lens. Angle is measured in the XY plane from +X.
  for (let i = 0; i < o.primaries; i++) {
    const a = THREE.MathUtils.lerp(-0.62 * Math.PI, 0.62 * Math.PI, (i + 0.5) / o.primaries) + range(rng, -0.12, 0.12);
    const r = range(rng, 3.1, 3.9);
    const start = new THREE.Vector3(r * Math.cos(a), r * Math.sin(a) * 0.8, range(rng, -2.4, 0.2));
    const target = new THREE.Vector3(range(rng, -0.7, 0.5), range(rng, -0.6, 0.6), range(rng, -0.2, 0.6)).setLength(R);
    const dir = target.sub(start).normalize();
    grow(start, dir, range(rng, 0.022, 0.036), 0, range(rng, 0, 0.18), Math.floor(range(rng, 60, 95)));
  }

  // Normalise birth times so the full reveal spans 0..1.
  let maxEnd = 0;
  for (const b of branches) maxEnd = Math.max(maxEnd, b.birth + b.duration);

  return { geometry: tubesToGeometry(branches, o, maxEnd, noise), hotspots: collectHotspots(branches, R, maxEnd) };
}

function tubesToGeometry(branches: Branch[], o: RootOptions, maxEnd: number, noise: SimplexNoise): THREE.BufferGeometry {
  const curves = branches.map((b) => new THREE.CatmullRomCurve3(b.points, false, "centripetal", 0.5));
  const ringsPer = curves.map((c) => Math.max(8, Math.ceil(c.getLength() * o.ringDensity)));
  const radial = o.radialSegments;

  let vertexCount = 0;
  let indexCount = 0;
  for (const rings of ringsPer) {
    vertexCount += (rings + 1) * (radial + 1);
    indexCount += rings * radial * 6;
  }

  const position = new Float32Array(vertexCount * 3);
  const normal = new Float32Array(vertexCount * 3);
  const growAt = new Float32Array(vertexCount);
  const along = new Float32Array(vertexCount);
  const branchRand = new Float32Array(vertexCount);
  const index = vertexCount > 65535 ? new Uint32Array(indexCount) : new Uint16Array(indexCount);

  const P = new THREE.Vector3();
  const N = new THREE.Vector3();
  let v = 0;
  let ii = 0;

  branches.forEach((b, bi) => {
    const curve = curves[bi];
    const rings = ringsPer[bi];
    const frames = curve.computeFrenetFrames(rings, false);
    const base = v;
    for (let r = 0; r <= rings; r++) {
      const t = r / rings;
      curve.getPointAt(t, P);
      // Taper to a fine tip, with a slight organic swelling along the length.
      const swell = 1 + 0.18 * noise.noise(t * 6 + b.seed * 50, b.seed * 10);
      const radius = b.radius * Math.pow(1 - t, 0.75) * swell + 0.0015;
      const nrm = frames.normals[r];
      const bin = frames.binormals[r];
      for (let s = 0; s <= radial; s++) {
        const a = (s / radial) * Math.PI * 2;
        const sin = Math.sin(a);
        const cos = -Math.cos(a);
        N.set(cos * nrm.x + sin * bin.x, cos * nrm.y + sin * bin.y, cos * nrm.z + sin * bin.z).normalize();
        position[v * 3] = P.x + radius * N.x;
        position[v * 3 + 1] = P.y + radius * N.y;
        position[v * 3 + 2] = P.z + radius * N.z;
        normal[v * 3] = N.x;
        normal[v * 3 + 1] = N.y;
        normal[v * 3 + 2] = N.z;
        growAt[v] = (b.birth + t * b.duration) / maxEnd;
        along[v] = t;
        branchRand[v] = b.seed;
        v++;
      }
    }
    for (let r = 0; r < rings; r++) {
      for (let s = 0; s < radial; s++) {
        const a = base + r * (radial + 1) + s;
        const c = a + radial + 1;
        index[ii++] = a;
        index[ii++] = c;
        index[ii++] = a + 1;
        index[ii++] = c;
        index[ii++] = c + 1;
        index[ii++] = a + 1;
      }
    }
  });

  const g = new THREE.BufferGeometry();
  g.setIndex(new THREE.BufferAttribute(index, 1));
  g.setAttribute("position", new THREE.BufferAttribute(position, 3));
  g.setAttribute("normal", new THREE.BufferAttribute(normal, 3));
  g.setAttribute("aGrowAt", new THREE.BufferAttribute(growAt, 1));
  g.setAttribute("aT", new THREE.BufferAttribute(along, 1));
  g.setAttribute("aBranch", new THREE.BufferAttribute(branchRand, 1));
  g.computeBoundingSphere();
  return g;
}

function collectHotspots(branches: Branch[], R: number, maxEnd: number, max = 24) {
  const candidates: { position: THREE.Vector3; growAt: number; score: number }[] = [];
  for (const b of branches) {
    if (b.depth > 1) continue;
    b.points.forEach((p, i) => {
      if (i % 4) return;
      const d = Math.abs(p.length() - R);
      if (d < 0.08) candidates.push({ position: p.clone(), growAt: (b.birth + (i / b.points.length) * b.duration) / maxEnd, score: d });
    });
  }
  candidates.sort((a, b) => a.score - b.score);
  // Greedy spread so hotspots don't clump on one root.
  const picked: typeof candidates = [];
  for (const c of candidates) {
    if (picked.every((p) => p.position.distanceTo(c.position) > 0.42)) picked.push(c);
    if (picked.length === max) break;
  }
  while (picked.length < max) picked.push({ position: new THREE.Vector3(0, 0, -100), growAt: 2, score: 1 });
  return picked.map(({ position, growAt }) => ({ position, growAt }));
}
