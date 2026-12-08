/**
 * GLSL for the landing hero. Colours arrive as linear-space uniforms; values
 * above 1.0 are intentional so the bloom pass catches the light.
 */

/* 3D simplex noise — Stefan Gustavson / Ashima Arts, MIT licence. */
export const SIMPLEX_3D = /* glsl */ `
vec3 mod289(vec3 x){return x-floor(x*(1.0/289.0))*289.0;}
vec4 mod289(vec4 x){return x-floor(x*(1.0/289.0))*289.0;}
vec4 permute(vec4 x){return mod289(((x*34.0)+1.0)*x);}
vec4 taylorInvSqrt(vec4 r){return 1.79284291400159-0.85373472095314*r;}
float snoise(vec3 v){
  const vec2 C=vec2(1.0/6.0,1.0/3.0);
  const vec4 D=vec4(0.0,0.5,1.0,2.0);
  vec3 i=floor(v+dot(v,C.yyy));
  vec3 x0=v-i+dot(i,C.xxx);
  vec3 g=step(x0.yzx,x0.xyz);
  vec3 l=1.0-g;
  vec3 i1=min(g.xyz,l.zxy);
  vec3 i2=max(g.xyz,l.zxy);
  vec3 x1=x0-i1+C.xxx;
  vec3 x2=x0-i2+C.yyy;
  vec3 x3=x0-D.yyy;
  i=mod289(i);
  vec4 p=permute(permute(permute(i.z+vec4(0.0,i1.z,i2.z,1.0))+i.y+vec4(0.0,i1.y,i2.y,1.0))+i.x+vec4(0.0,i1.x,i2.x,1.0));
  float n_=0.142857142857;
  vec3 ns=n_*D.wyz-D.xzx;
  vec4 j=p-49.0*floor(p*ns.z*ns.z);
  vec4 x_=floor(j*ns.z);
  vec4 y_=floor(j-7.0*x_);
  vec4 x=x_*ns.x+ns.yyyy;
  vec4 y=y_*ns.x+ns.yyyy;
  vec4 h=1.0-abs(x)-abs(y);
  vec4 b0=vec4(x.xy,y.xy);
  vec4 b1=vec4(x.zw,y.zw);
  vec4 s0=floor(b0)*2.0+1.0;
  vec4 s1=floor(b1)*2.0+1.0;
  vec4 sh=-step(h,vec4(0.0));
  vec4 a0=b0.xzyw+s0.xzyw*sh.xxyy;
  vec4 a1=b1.xzyw+s1.xzyw*sh.zzww;
  vec3 p0=vec3(a0.xy,h.x);
  vec3 p1=vec3(a0.zw,h.y);
  vec3 p2=vec3(a1.xy,h.z);
  vec3 p3=vec3(a1.zw,h.w);
  vec4 norm=taylorInvSqrt(vec4(dot(p0,p0),dot(p1,p1),dot(p2,p2),dot(p3,p3)));
  p0*=norm.x;p1*=norm.y;p2*=norm.z;p3*=norm.w;
  vec4 m=max(0.6-vec4(dot(x0,x0),dot(x1,x1),dot(x2,x2),dot(x3,x3)),0.0);
  m=m*m;
  return 42.0*dot(m*m,vec4(dot(p0,x0),dot(p1,x1),dot(p2,x2),dot(p3,x3)));
}
`;

/* ── Roots ─────────────────────────────────────────────────────────────── */

export const rootVertex = /* glsl */ `
attribute float aGrowAt;
attribute float aT;
attribute float aBranch;
varying vec3 vWorldPos;
varying vec3 vNormal;
varying float vGrowAt;
varying float vT;
varying float vBranch;
void main(){
  vec4 world = modelMatrix * vec4(position, 1.0);
  vWorldPos = world.xyz;
  vNormal = normalize(mat3(modelMatrix) * normal);
  vGrowAt = aGrowAt;
  vT = aT;
  vBranch = aBranch;
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

export const rootFragment = /* glsl */ `
uniform float uTime;
uniform float uGrow;
uniform float uSphereR;
uniform vec3 uLightDir;
uniform vec3 uAccent;
uniform vec3 uAccent2;
uniform vec3 uBark;
varying vec3 vWorldPos;
varying vec3 vNormal;
varying float vGrowAt;
varying float vT;
varying float vBranch;
void main(){
  if (vGrowAt > uGrow) discard;

  vec3 n = normalize(vNormal);
  vec3 v = normalize(cameraPosition - vWorldPos);
  float diffuse = max(dot(n, normalize(uLightDir)), 0.0);
  float rim = pow(1.0 - max(dot(n, v), 0.0), 3.0);

  // Sparse packets of energy travelling base → tip along each branch.
  float wave = sin(vT * 22.0 - uTime * 1.8 + vBranch * 6.2831);
  float pulse = smoothstep(0.965, 1.0, wave) * (1.0 - vT * 0.7);

  // Where the root crosses the water's skin it lights — in patches, not
  // along the whole length, so the light reads as touch rather than neon.
  float d = abs(length(vWorldPos) - uSphereR);
  float patchy = smoothstep(0.55, 0.95, sin(vT * 9.0 + vBranch * 40.0) * 0.5 + 0.5);
  float skin = exp(-d * d * 2600.0) * patchy;

  // The growing tip is the brightest point in the scene during the reveal.
  float tip = smoothstep(0.05, 0.0, uGrow - vGrowAt) * step(uGrow, 1.08);

  vec3 bark = uBark * (0.05 + diffuse * 0.32);
  vec3 glow = mix(uAccent, uAccent2, vBranch * 0.6);
  vec3 col = bark
    + rim * uAccent * 0.16
    + glow * (pulse * 1.3 + skin * 1.1)
    + vec3(1.0, 0.96, 0.85) * tip * 2.2;
  gl_FragColor = vec4(col, 1.0);
}
`;

/* ── Water sphere ──────────────────────────────────────────────────────── */

export const HOTSPOTS = 24;

export const waterVertex = /* glsl */ `
${SIMPLEX_3D}
uniform float uTime;
varying vec3 vWorldPos;
varying vec3 vNormal;
varying vec3 vObj;
void main(){
  vec3 p = position;
  float n = snoise(p * 1.3 + vec3(0.0, uTime * 0.12, 0.0));
  p += normal * n * 0.025;
  vObj = p;
  vec4 world = modelMatrix * vec4(p, 1.0);
  vWorldPos = world.xyz;
  vNormal = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

export const waterFragment = /* glsl */ `
${SIMPLEX_3D}
uniform float uTime;
uniform float uGrow;
uniform vec3 uLightDir;
uniform vec3 uAccent;
uniform vec3 uDeep;
uniform vec3 uHot[${HOTSPOTS}];
uniform float uHotAt[${HOTSPOTS}];
varying vec3 vWorldPos;
varying vec3 vNormal;
varying vec3 vObj;
void main(){
  vec3 v = normalize(cameraPosition - vWorldPos);
  // Perturb the normal with two octaves of moving noise for a living surface.
  vec3 q = vObj * 2.2;
  float e = 0.05;
  float n0 = snoise(q + uTime * 0.08);
  vec3 grad = vec3(
    snoise(q + vec3(e, 0.0, 0.0) + uTime * 0.08) - n0,
    snoise(q + vec3(0.0, e, 0.0) + uTime * 0.08) - n0,
    snoise(q + vec3(0.0, 0.0, e) + uTime * 0.08) - n0
  ) / e;
  vec3 n = normalize(vNormal - grad * 0.018);

  float fres = pow(1.0 - max(dot(n, v), 0.0), 2.4);
  vec3 l = normalize(uLightDir);
  vec3 h = normalize(l + v);
  float spec = pow(max(dot(n, h), 0.0), 320.0) * 0.75 + pow(max(dot(n, h), 0.0), 40.0) * 0.03;

  // Caustic shimmer deep in the water.
  float c = snoise(vObj * 3.5 + vec3(uTime * 0.15, -uTime * 0.1, uTime * 0.05));
  float caustic = pow(max(0.0, 1.0 - abs(c)), 8.0);

  // Light from beneath, wherever a root runs near the skin.
  float hot = 0.0;
  for (int i = 0; i < ${HOTSPOTS}; i++) {
    vec3 dv = vWorldPos - uHot[i];
    float grown = smoothstep(uHotAt[i], uHotAt[i] + 0.12, uGrow);
    hot += exp(-dot(dv, dv) * 42.0) * grown;
  }

  vec3 col = uDeep * (0.6 + 0.4 * max(dot(n, l), 0.0));
  col += uAccent * (caustic * 0.04 + hot * 0.7);
  col += mix(uDeep * 2.5, uAccent * 0.35, 0.22) * fres;
  col += vec3(1.0, 0.97, 0.9) * spec;
  float alpha = clamp(0.72 + fres * 0.26 + hot * 0.1 + spec * 0.4, 0.0, 1.0);
  gl_FragColor = vec4(col, alpha);
}
`;

/* ── Particles: pollen, spores, motes of light ─────────────────────────── */

export const TRAIL = 10;

export const particleVertex = /* glsl */ `
uniform float uTime;
uniform float uPixelRatio;
uniform float uSize;
uniform vec3 uPointer;
uniform float uPointerStrength;
uniform vec4 uTrail[${TRAIL}];
attribute vec4 aRand;
varying float vAlpha;
varying float vWarm;
varying float vGlow;
void main(){
  vec3 p = position;
  float t = uTime * (0.6 + aRand.x * 0.6);

  // Slow rise with wrap-around so the field never empties.
  p.y = mod(p.y + t * 0.05 + 4.0, 8.0) - 4.0;

  // Divergence-free-ish flow from crossed sines (cheap curl approximation).
  vec3 flow = vec3(
    sin(p.y * 0.7 + t * 0.21 + aRand.y * 6.28) + cos(p.z * 0.45 + t * 0.13),
    sin(p.z * 0.6 - t * 0.17 + aRand.z * 6.28) * 0.6,
    cos(p.x * 0.55 + t * 0.19 + aRand.w * 6.28) + sin(p.y * 0.35 - t * 0.11)
  );
  p += flow * 0.28;

  // Pointer parts the field.
  vec2 dp = p.xy - uPointer.xy;
  float d2 = dot(dp, dp);
  float push = exp(-d2 * 1.8) * uPointerStrength;
  p.xy += normalize(dp + 1e-4) * push * 0.75;

  // Luminous wake along the pointer's recent path.
  float glow = 0.0;
  for (int i = 0; i < ${TRAIL}; i++) {
    vec2 dt = p.xy - uTrail[i].xy;
    glow += exp(-dot(dt, dt) * 7.0) * uTrail[i].w;
  }
  vGlow = clamp(glow, 0.0, 1.5);

  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  float twinkle = 0.65 + 0.35 * sin(uTime * (1.0 + aRand.y * 2.0) + aRand.x * 40.0);
  gl_PointSize = uSize * (0.35 + aRand.z * aRand.z * 1.4) * uPixelRatio * (1.0 + vGlow * 1.4) / -mv.z;
  vAlpha = twinkle * smoothstep(9.0, 3.0, -mv.z);
  vWarm = step(0.86, aRand.w);
}
`;

export const particleFragment = /* glsl */ `
uniform vec3 uAccent;
uniform vec3 uSpark;
varying float vAlpha;
varying float vWarm;
varying float vGlow;
void main(){
  vec2 c = gl_PointCoord - 0.5;
  float d = length(c);
  float a = smoothstep(0.5, 0.0, d);
  a *= a;
  vec3 col = mix(uAccent, uSpark, vWarm) * (0.55 + vGlow * 1.8);
  gl_FragColor = vec4(col, a * vAlpha * (0.5 + vGlow));
}
`;
