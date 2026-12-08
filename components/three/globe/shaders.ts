/**
 * Globe shaders. All lighting happens in world space against a world-space
 * sun vector, so the same shaders serve "live" mode (Earth fixed, real sun)
 * and "cinematic" mode (Earth spinning under a fixed key light).
 *
 * Textures arrive sRGB-decoded by the GPU; outputs go through three's tone
 * mapping and colour-space chunks so they match the rest of the renderer.
 */

/* Global equirectangular UV from a unit-sphere direction, matching three's
   SphereGeometry layout (see lib/three/sun.ts). */
const GLOBAL_UV = /* glsl */ `
vec2 globalUv(vec3 p) {
  vec3 d = normalize(p);
  float phi = atan(d.z, -d.x);
  if (phi < 0.0) phi += 6.28318530718;
  return vec2(phi / 6.28318530718, 1.0 - acos(clamp(d.y, -1.0, 1.0)) / 3.14159265359);
}
`;

export const earthVertex = /* glsl */ `
varying vec2 vUv;
varying vec3 vLocal;
varying vec3 vWorldNormal;
varying vec3 vWorldPos;
void main() {
  vUv = uv;
  vLocal = position;
  vWorldNormal = normalize(mat3(modelMatrix) * normal);
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

export const earthFragment = /* glsl */ `
uniform sampler2D uDay;
uniform sampler2D uNight;
uniform sampler2D uWater;
uniform sampler2D uClouds;
uniform vec3 uSunDir;
uniform vec3 uAxis;
uniform vec2 uCloudOffset;
uniform float uNightIntensity;
uniform float uCloudShadows;
uniform float uTile;        // 1.0 for detail patches: day map uses the patch UVs
uniform float uTileFade;
uniform float uTileNight;   // 1.0 when the patch also carries its own night-lights tile
varying vec2 vUv;
varying vec3 vLocal;
varying vec3 vWorldNormal;
varying vec3 vWorldPos;
${GLOBAL_UV}
void main() {
  vec2 guv = uTile > 0.5 ? globalUv(vLocal) : vUv;
  vec3 N = normalize(vWorldNormal);
  vec3 L = normalize(uSunDir);
  vec3 V = normalize(cameraPosition - vWorldPos);
  float NdL = dot(N, L);
  float day = smoothstep(-0.08, 0.22, NdL);
  float twilight = exp(-pow(NdL / 0.14, 2.0));

  vec3 albedo = texture2D(uDay, uTile > 0.5 ? vUv : guv).rgb;
  // The bathymetry layer paints the open ocean a saturated cartographic blue.
  // Real deep water from orbit is darker and greener-navy: pull it there,
  // keeping the shelf and relief shading the map carries.
  float waterMask = texture2D(uWater, guv).r;
  float oceanLum = dot(albedo, vec3(0.2126, 0.7152, 0.0722));
  vec3 deepSea = mix(vec3(0.006, 0.02, 0.05), vec3(0.03, 0.09, 0.16), smoothstep(0.02, 0.22, oceanLum));
  albedo = mix(albedo, mix(deepSea, albedo * vec3(0.55, 0.7, 0.8), 0.35), waterMask * 0.85);

  // Cloud shadows: sample the cloud layer toward the sun from this point.
  vec3 east = cross(uAxis, N);
  float cosLat = max(length(east), 0.06);
  east /= cosLat;
  vec3 north = cross(N, east);
  float stretch = clamp(1.0 / max(NdL, 0.18), 1.0, 5.0);
  vec2 shift = vec2(dot(L, east) / (6.2831853 * cosLat), dot(L, north) / 3.1415927) * 0.0075 * stretch;
  float shadow = texture2D(uClouds, guv + uCloudOffset + shift).r * uCloudShadows;
  float cover = texture2D(uClouds, guv + uCloudOffset).r;

  // Diffuse with a touch of wrap so the terminator rolls off like a real limb.
  float diffuse = clamp((NdL + 0.06) / 1.06, 0.0, 1.0);
  vec3 lit = albedo * (diffuse * 1.18 + 0.015) * (1.0 - 0.5 * shadow * day);

  // Sun glint on water only: a tight core and a wide sheen.
  float water = waterMask;
  vec3 H = normalize(L + V);
  float NdH = max(dot(N, H), 0.0);
  float glint = pow(NdH, 320.0) * 1.7 + pow(NdH, 28.0) * 0.05;
  float fresnelW = 0.04 + 0.96 * pow(1.0 - max(dot(N, V), 0.0), 5.0);
  lit += vec3(1.0, 0.94, 0.82) * glint * water * day * (1.0 - cover * 0.85);
  lit += vec3(0.12, 0.22, 0.4) * fresnelW * water * day * 0.35;

  // Twilight scattering warms the band either side of the terminator.
  lit += albedo * vec3(1.0, 0.42, 0.18) * twilight * 0.08;

  // City lights switch on as the sun goes down; clouds dim them. Black
  // Marble carries a faint moonlit surface under the lights — keep it as a
  // whisper and let the cities carry the night side.
  vec3 night = texture2D(uNight, uTileNight > 0.5 ? vUv : guv).rgb;
  float lum = dot(night, vec3(0.299, 0.587, 0.114));
  float nightMask = smoothstep(0.06, -0.16, NdL);
  vec3 moonlit = night * 0.3;
  vec3 cities = night * smoothstep(0.1, 0.5, lum) * 1.7 + pow(night, vec3(2.2)) * 1.8;
  vec3 lights = (moonlit + cities * (1.0 - 0.55 * cover)) * nightMask * uNightIntensity;

  // Limb haze: blue by day, amber at sunset, gone at night.
  float rim = pow(1.0 - max(dot(N, V), 0.0), 2.6);
  vec3 haze = mix(vec3(0.32, 0.58, 1.0), vec3(1.0, 0.5, 0.25), twilight) * rim * (0.015 + 0.985 * day) * 0.6;

  vec3 color = lit + lights + haze;
  gl_FragColor = vec4(color, uTile > 0.5 ? uTileFade : 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export const cloudVertex = /* glsl */ `
varying vec2 vUv;
varying vec3 vWorldNormal;
varying vec3 vWorldPos;
void main() {
  vUv = uv;
  vWorldNormal = normalize(mat3(modelMatrix) * normal);
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

export const cloudFragment = /* glsl */ `
uniform sampler2D uClouds;
uniform vec3 uSunDir;
uniform vec2 uCloudOffset;
uniform float uOpacity;
uniform vec2 uCloudSize;  // texels
uniform float uCubic;     // 1 when magnified (close zoom)
varying vec2 vUv;
varying vec3 vWorldNormal;
varying vec3 vWorldPos;

// B-spline bicubic from four bilinear taps: magnified cloud texels blend into
// soft shapes instead of showing their grid.
vec4 cubicWeights(float v) {
  vec4 n = vec4(1.0, 2.0, 3.0, 4.0) - v;
  vec4 s = n * n * n;
  float x = s.x;
  float y = s.y - 4.0 * s.x;
  float z = s.z - 4.0 * s.y + 6.0 * s.x;
  return vec4(x, y, z, 6.0 - x - y - z) * (1.0 / 6.0);
}
float sampleBicubic(sampler2D tex, vec2 uv, vec2 size) {
  uv = uv * size - 0.5;
  vec2 f = fract(uv);
  uv -= f;
  vec4 xc = cubicWeights(f.x);
  vec4 yc = cubicWeights(f.y);
  vec4 c = uv.xxyy + vec2(-0.5, 1.5).xyxy;
  vec4 s = vec4(xc.xz + xc.yw, yc.xz + yc.yw);
  vec4 o = (c + vec4(xc.yw, yc.yw) / s) / size.xxyy;
  float s0 = texture2D(tex, o.xz).r;
  float s1 = texture2D(tex, o.yz).r;
  float s2 = texture2D(tex, o.xw).r;
  float s3 = texture2D(tex, o.yw).r;
  float sx = s.x / (s.x + s.y);
  float sy = s.z / (s.z + s.w);
  return mix(mix(s3, s2, sx), mix(s1, s0, sx), sy);
}

void main() {
  vec2 cuv = vUv + uCloudOffset;
  float a = uCubic > 0.5 ? sampleBicubic(uClouds, cuv, uCloudSize) : texture2D(uClouds, cuv).r;
  vec3 N = normalize(vWorldNormal);
  vec3 V = normalize(cameraPosition - vWorldPos);
  float NdL = dot(N, normalize(uSunDir));
  float day = smoothstep(-0.12, 0.25, NdL);
  float twilight = exp(-pow(NdL / 0.16, 2.0));
  // Thicker-looking at grazing angles, as real cloud decks are.
  float fres = 1.0 - max(dot(N, V), 0.0);
  a = 1.0 - pow(1.0 - a, 1.0 + fres * 2.5);
  vec3 lit = vec3(1.0) * (0.06 + 1.05 * clamp(NdL + 0.1, 0.0, 1.0));
  lit = mix(lit, vec3(1.0, 0.62, 0.38) * 0.9, twilight * 0.55);
  vec3 color = mix(vec3(0.015, 0.02, 0.03), lit, day);
  gl_FragColor = vec4(color, a * uOpacity * (0.18 + 0.82 * day));
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export const atmosphereVertex = /* glsl */ `
varying vec3 vViewNormal;
varying vec3 vWorldNormal;
void main() {
  vViewNormal = normalize(normalMatrix * normal);
  vWorldNormal = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

// Rendered on the back faces of a slightly larger sphere with additive
// blending: a ring of scattered light hugging the limb.
export const atmosphereFragment = /* glsl */ `
uniform vec3 uSunDir;
uniform float uIntensity;
varying vec3 vViewNormal;
varying vec3 vWorldNormal;
void main() {
  float rim = pow(clamp(0.72 - dot(vViewNormal, vec3(0.0, 0.0, 1.0)), 0.0, 1.0), 5.5);
  float NdL = dot(normalize(vWorldNormal), normalize(uSunDir));
  float day = smoothstep(-0.35, 0.35, NdL);
  float sunset = exp(-pow(NdL / 0.22, 2.0));
  // The halo tracks daylight: bright blue over the day limb, an amber band
  // at the terminator, almost nothing over the night limb.
  vec3 color = mix(vec3(0.25, 0.52, 1.0), vec3(1.0, 0.48, 0.22), sunset * 0.6) * (0.015 + 0.985 * pow(day, 1.4));
  gl_FragColor = vec4(color * rim * uIntensity * 2.7, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export const skyVertex = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = (modelMatrix * vec4(position, 0.0)).xyz;
  vec4 p = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.0);
  gl_Position = p.xyww; // pin to the far plane
}
`;

// NASA Deep Star Maps 2020 are equirectangular in J2000 equatorial
// coordinates, RA 0h at the centre increasing to the left. A sky direction
// in the Earth-fixed frame has RA = lon + GMST.
export const skyFragment = /* glsl */ `
uniform sampler2D uStars;
uniform float uGmst;      // radians
uniform float uExposure;
uniform mat3 uToEarth;    // world → Earth-fixed rotation
varying vec3 vDir;
void main() {
  vec3 d = normalize(uToEarth * vDir);
  float lat = asin(clamp(d.y, -1.0, 1.0));
  float lon = atan(d.z, -d.x) - 3.14159265359;
  float ra = lon + uGmst;
  vec2 uv = vec2(fract(0.5 - ra / 6.28318530718), 0.5 + lat / 3.14159265359);
  vec3 c = texture2D(uStars, uv).rgb * uExposure;
  gl_FragColor = vec4(c, 1.0);
  #include <colorspace_fragment>
}
`;
