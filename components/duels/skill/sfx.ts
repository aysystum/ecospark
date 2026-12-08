/**
 * Tiny synthesised sound kit — no audio files, no network, no autoplay issues
 * (the context is created on the first gesture, which is always a tap here).
 * Every call is a no-op when muted or when WebAudio is unavailable.
 */

type Wave = OscillatorType;

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let muted = true;

function audio(): AudioContext | null {
  if (typeof window === "undefined") return null;
  if (!ctx) {
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    ctx = new Ctor();
    master = ctx.createGain();
    master.gain.value = 0.16;
    master.connect(ctx.destination);
  }
  if (ctx.state === "suspended") void ctx.resume();
  return ctx;
}

export function setMuted(next: boolean) {
  muted = next;
}

function blip(freq: number, duration: number, type: Wave, gain: number, slideTo?: number) {
  if (muted) return;
  const ac = audio();
  if (!ac || !master) return;
  const t0 = ac.currentTime;
  const osc = ac.createOscillator();
  const env = ac.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t0);
  if (slideTo) osc.frequency.exponentialRampToValueAtTime(Math.max(40, slideTo), t0 + duration);
  env.gain.setValueAtTime(0.0001, t0);
  env.gain.exponentialRampToValueAtTime(gain, t0 + 0.006);
  env.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
  osc.connect(env).connect(master);
  osc.start(t0);
  osc.stop(t0 + duration + 0.02);
}

export const sfx = {
  tap(step = 0) {
    // Ascending pentatonic-ish tick so a fast combo rises in pitch.
    const scale = [523.25, 587.33, 659.25, 783.99, 880, 1046.5];
    blip(scale[Math.min(step, scale.length - 1)], 0.07, "triangle", 0.5, scale[Math.min(step, scale.length - 1)] * 1.02);
  },
  tick() {
    blip(880, 0.04, "square", 0.18);
  },
  countdown(last = false) {
    blip(last ? 1320 : 660, last ? 0.28 : 0.1, "sine", last ? 0.55 : 0.35);
  },
  go() {
    blip(660, 0.16, "sine", 0.5, 1320);
  },
  win() {
    blip(659.25, 0.18, "sine", 0.4);
    setTimeout(() => blip(987.77, 0.26, "sine", 0.4), 110);
    setTimeout(() => blip(1318.5, 0.34, "sine", 0.35), 230);
  },
  lose() {
    blip(392, 0.22, "sine", 0.35);
    setTimeout(() => blip(293.66, 0.34, "sine", 0.3), 130);
  },
  draw() {
    blip(523.25, 0.2, "sine", 0.3);
    setTimeout(() => blip(523.25, 0.2, "sine", 0.26), 150);
  },
  place() {
    blip(320, 0.09, "triangle", 0.45);
  },
  coin() {
    blip(1180, 0.06, "square", 0.16);
  },
  land() {
    blip(240, 0.12, "triangle", 0.4, 180);
  },
  wrong() {
    blip(180, 0.18, "sawtooth", 0.24, 120);
  },
};
