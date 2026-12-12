// Renders the task-hero library (lib/tasks/art.ts) into public/library/*.jpg.
// Pure sharp: gradients + glyph shapes, 640×480, ~30KB each, no network.
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { TASK_ART } from "../lib/tasks/art.ts";

const W = 640;
const H = 480;
const OUT = path.resolve(import.meta.dirname, "..", "public", "library");

function esc(x) { return String(x).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;"); }

function svgFor(a) {
  const [sky0, sky1] = a.sky;
  const [g0, g1] = a.ground;
  const accent = ({ energy: "#ffb547", water: "#5bc6e8", waste: "#9fd97a", transport: "#7ba7f0", food: "#ef8ba3", nature: "#7ddf9a", community: "#c39bef", learning: "#79c8dc" })[a.category];
  const glyphRaw = {
    sun: `<circle cx="480" cy="150" r="56" fill="${accent}" opacity="0.92"/><circle cx="480" cy="150" r="80" fill="none" stroke="${accent}" stroke-opacity="0.35" stroke-width="10"/>`,
    wind: `<g stroke="${accent}" stroke-width="10" stroke-linecap="round" fill="none" opacity="0.92"><path d="M440 190 L440 300"/><path d="M440 190 q52 -10 76 14"/><path d="M440 210 q-36 26 -64 4"/><path d="M440 236 q44 18 84 -2"/></g>`,
    meter: `<rect x="416" y="120" width="128" height="180" rx="16" fill="#0d0d10" opacity="0.85"/><text x="480" y="215" font-family="monospace" font-size="44" fill="${accent}" text-anchor="middle">0.42</text><text x="480" y="250" font-family="monospace" font-size="18" fill="#8a8f98" text-anchor="middle">kWh</text>`,
    rain: `<g fill="${accent}" opacity="0.9"><rect x="430" y="200" width="110" height="120" rx="12"/><rect x="408" y="170" width="46" height="18" rx="8"/></g><g stroke="#9fdcf0" stroke-width="8" stroke-linecap="round" opacity="0.85"><path d="M420 120 l-8 34"/><path d="M456 108 l-8 34"/><path d="M492 122 l-8 34"/><path d="M528 112 l-8 34"/></g>`,
    tap: `<g fill="${accent}" opacity="0.92"><rect x="430" y="150" width="34" height="86" rx="10"/><rect x="440" y="210" width="80" height="26" rx="12"/><circle cx="447" cy="140" r="16"/></g><path d="M500 240 q6 40 -10 60" stroke="#9fdcf0" stroke-width="9" fill="none" stroke-linecap="round" opacity="0.9"/>`,
    river: `<path d="M0 320 q120 -46 240 0 t240 0 t240 0 V480 H0 Z" fill="${accent}" opacity="0.5"/><path d="M0 356 q120 -40 240 0 t240 0" stroke="#bfe6f4" stroke-width="7" fill="none" opacity="0.6"/>`,
    bins: `<g opacity="0.94"><rect x="404" y="198" width="66" height="120" rx="10" fill="#6d7a86"/><rect x="478" y="198" width="66" height="120" rx="10" fill="${accent}"/><rect x="400" y="184" width="74" height="18" rx="6" fill="#57626c"/><rect x="474" y="184" width="74" height="18" rx="6" fill="#8fd763"/></g>`,
    compost: `<g opacity="0.94"><ellipse cx="472" cy="300" rx="120" ry="52" fill="#5f431f"/><ellipse cx="470" cy="278" rx="92" ry="40" fill="#7c5a2a"/><circle cx="440" cy="262" r="13" fill="${accent}"/><circle cx="482" cy="268" r="11" fill="#e08a4f"/><circle cx="516" cy="258" r="9" fill="#b8d96a"/></g>`,
    wrench: `<g transform="rotate(38 480 220)" fill="${accent}" opacity="0.92"><rect x="462" y="130" width="30" height="190" rx="12"/><path d="M438 122 q42 -34 78 0 l-16 34 q-24 -16 -46 0 Z"/></g>`,
    bike: `<g stroke="${accent}" stroke-width="9" fill="none" opacity="0.94" stroke-linecap="round"><circle cx="425" cy="290" r="44"/><circle cx="535" cy="290" r="44"/><path d="M425 290 L472 208 L535 290 M472 208 L488 290 M460 200 h30"/></g>`,
    bus: `<g opacity="0.94"><rect x="396" y="170" width="176" height="110" rx="18" fill="${accent}"/><rect x="416" y="190" width="60" height="42" rx="8" fill="#101623"/><rect x="492" y="190" width="60" height="42" rx="8" fill="#101623"/><circle cx="436" cy="292" r="20" fill="#15181e"/><circle cx="534" cy="292" r="20" fill="#15181e"/></g>`,
    plug: `<g opacity="0.94"><rect x="440" y="150" width="84" height="110" rx="14" fill="#1a2030" stroke="${accent}" stroke-width="7"/><rect x="466" y="128" width="12" height="30" rx="5" fill="${accent}"/><rect x="490" y="128" width="12" height="30" rx="5" fill="${accent}"/><path d="M482 260 v34" stroke="${accent}" stroke-width="10" stroke-linecap="round"/></g>`,
    veg: `<g opacity="0.94"><circle cx="430" cy="268" r="44" fill="#e0684f"/><circle cx="500" cy="276" r="38" fill="#e8a447"/><circle cx="548" cy="252" r="30" fill="#9fd97a"/><path d="M416 244 q14 -18 32 -4" stroke="#5f3a2a" stroke-width="6" fill="none" stroke-linecap="round"/></g>`,
    meal: `<g opacity="0.94"><ellipse cx="480" cy="268" rx="104" ry="42" fill="#2c2f36"/><ellipse cx="480" cy="258" rx="88" ry="30" fill="#3a3e47"/><circle cx="452" cy="252" r="16" fill="#e0684f"/><circle cx="500" cy="256" r="13" fill="#9fd97a"/></g>`,
    bed: `<path d="M0 330 h640 V480 H0 Z" fill="#4a3822"/><g opacity="0.95"><rect x="380" y="270" width="200" height="52" rx="24" fill="#5f4a2c"/><ellipse cx="430" cy="262" rx="34" ry="18" fill="${accent}"/><ellipse cx="500" cy="256" rx="40" ry="20" fill="#8fd763"/><ellipse cx="556" cy="264" rx="30" ry="16" fill="#6fc47f"/></g>`,
    tree: `<g opacity="0.95"><rect x="468" y="220" width="26" height="96" rx="10" fill="#6b4a2a"/><circle cx="480" cy="180" r="62" fill="#3f8f56"/><circle cx="436" cy="206" r="40" fill="${accent}"/><circle cx="526" cy="206" r="38" fill="#5fae72"/></g>`,
    flower: `<g fill="${accent}" opacity="0.93">${[0, 60, 120, 180, 240, 300].map((d) => `<ellipse cx="480" cy="158" rx="17" ry="34" transform="rotate(${d} 480 192)"/>`).join("")}<circle cx="480" cy="164" r="16" fill="#f6d56a"/></g><path d="M480 210 v96" stroke="#4c7c46" stroke-width="8"/>`,
    park: `<path d="M0 330 L200 300 L430 336 L640 310 V480 H0 Z" fill="#3d6b44"/><g opacity="0.9"><path d="M180 300 l26 -56 26 56" fill="#d97757" opacity="0.8"/><rect x="450" y="286" width="90" height="46" rx="8" fill="#57626c"/></g>`,
    people: `<g opacity="0.94"><circle cx="436" cy="206" r="26" fill="${accent}"/><rect x="406" y="238" width="60" height="76" rx="22" fill="#7a5ac0"/><circle cx="530" cy="214" r="24" fill="#e8a1c0"/><rect x="502" y="244" width="56" height="70" rx="20" fill="#4f8f6e"/></g>`,
    shelf: `<g opacity="0.94"><rect x="392" y="160" width="180" height="12" rx="5" fill="${accent}"/><rect x="392" y="224" width="180" height="12" rx="5" fill="${accent}"/><rect x="392" y="288" width="180" height="12" rx="5" fill="${accent}"/><g fill="#3f4750">${[[404, 116, 44, 44], [458, 108, 50, 52], [518, 118, 38, 42], [404, 182, 52, 42], [466, 176, 42, 48], [516, 186, 48, 38], [412, 246, 46, 42], [470, 240, 44, 48], [524, 248, 40, 40]].map(([x, y, w, h]) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="6"/>`).join("")}</g></g>`,
    tools: `<g transform="rotate(-30 480 220)" fill="${accent}" opacity="0.92"><rect x="468" y="120" width="24" height="200" rx="10"/></g><g transform="rotate(24 480 230)" fill="#8fa0b5" opacity="0.9"><rect x="470" y="150" width="20" height="160" rx="8"/><rect x="458" y="126" width="44" height="30" rx="8"/></g>`,
    book: `<g opacity="0.94"><path d="M400 170 q80 -24 80 0 v130 q-80 -22 -80 0 Z" fill="${accent}"/><path d="M560 170 q-80 -24 -80 0 v130 q80 -22 80 0 Z" fill="#5b6b8f"/><path d="M480 170 v130" stroke="#0d0d10" stroke-width="5"/></g>`,
    class: `<g opacity="0.94"><rect x="392" y="168" width="176" height="104" rx="12" fill="#22303c" stroke="${accent}" stroke-width="6"/><path d="M480 168 v-22 m-34 22 l68 -0" stroke="${accent}" stroke-width="6" stroke-linecap="round"/></g>`,
    notes: `<g opacity="0.94" transform="rotate(-6 480 220)"><rect x="404" y="140" width="152" height="180" rx="14" fill="#e8e3d4"/><g stroke="#8a8676" stroke-width="7" stroke-linecap="round">${[178, 208, 238, 268].map((y) => `<path d="M424 ${y} h112"/>`).join("")}</g><path d="M420 300 q60 -16 120 0" stroke="${accent}" stroke-width="8" fill="none" stroke-linecap="round"/></g>`,
  }[a.glyph];
  // Glyphs live in the card's free right zone: lifted clear of the meta row
  // and nudged right, so the ambient layer never fights the copy.
  const glyph = `<g transform="translate(34,-58)">${glyphRaw}</g>`;

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <defs>
    <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${esc(sky0)}"/><stop offset="1" stop-color="${esc(sky1)}"/></linearGradient>
    <linearGradient id="ground" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${esc(g0)}"/><stop offset="1" stop-color="${esc(g1)}"/></linearGradient>
    <radialGradient id="glow" cx="0.75" cy="0.36" r="0.55"><stop offset="0" stop-color="${accent}" stop-opacity="0.35"/><stop offset="1" stop-color="${accent}" stop-opacity="0"/></radialGradient>
  </defs>
  <rect width="${W}" height="${H}" fill="url(#sky)"/>
  <rect width="${W}" height="${H}" fill="url(#glow)"/>
  <!-- Ground: an irregular horizon that melts into the sky, never a hard band. -->
  <path d="M0 320 C 120 296, 240 344, 360 322 S 560 300, 640 326 V ${H} H 0 Z" fill="url(#ground)"/>
  <path d="M0 320 C 120 296, 240 344, 360 322 S 560 300, 640 326 V 372 C 520 392, 380 356, 240 386 S 90 396, 0 380 Z" fill="${accent}" opacity="0.16"/>
  <g opacity="0.12" fill="#ffffff">${Array.from({ length: 26 }, (_, i) => `<circle cx="${(i * 97.3) % W}" cy="${(i * 61.7) % 290}" r="${2 + (i % 3)}"/>`).join("")}</g>
  ${glyph}
</svg>`;
}

mkdirSync(OUT, { recursive: true });
for (const a of TASK_ART) {
  const buf = await sharp(Buffer.from(svgFor(a))).jpeg({ quality: 82, mozjpeg: true }).toBuffer();
  writeFileSync(path.join(OUT, `${a.name}.jpg`), buf);
}
console.log(`rendered ${TASK_ART.length} artworks → public/library`);
