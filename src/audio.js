// audio.js — every sound in the film, synthesised with WebAudio. No files, no network.
// Long textures (wind, leaves, cicadas, crickets, feet, room tone) are rendered once into short seamless loops, so
// the running cost is a handful of looping sources, a few biquads and two convolvers. Sparse events are scheduled live.
import { rng, clamp, lerp } from './core.js';

const SR = 32000, TAU = Math.PI * 2;
const db = d => Math.pow(10, d / 20);
const R = rng(90210);                                  // one deterministic stream for everything
const rr = (a, b) => a + (b - a) * R();
const gauss = () => (R() + R() + R() + R() - 2) * 0.87;  // cheap ~N(0,.5)

/* ------------------------------------------------ baked textures ------------------------------------------------ */
const ring = sec => { const n = Math.round(sec * SR); return { n, ch: [new Float32Array(n), new Float32Array(n)] }; };
/** add a mono grain into a stereo ring buffer, wrapping round the end so the loop has no seam */
function stamp(b, at, g, amp, pan) {
  const l = amp * Math.cos((pan + 1) * Math.PI / 4), r = amp * Math.sin((pan + 1) * Math.PI / 4), n = b.n, [L, Rr] = b.ch;
  let k = ((Math.round(at) % n) + n) % n;
  for (let i = 0; i < g.length; i++) { L[k] += g[i] * l; Rr[k] += g[i] * r; if (++k === n) k = 0; }
}
/** run a per-sample generator for a little longer than the loop and cross-fade the tail over the head (equal power) */
function seamless(out, make, xf = 0.35) {
  const n = out.length, m = Math.round(xf * SR);
  for (let i = -2000; i < 0; i++) make(0);             // let filters settle
  for (let i = 0; i < n; i++) out[i] += make(i);
  const w = new Float32Array(m); for (let i = 0; i < m; i++) w[i] = make(n + i);
  return { w, m };
}
function bakeNoiseLoop(b, make, xf) {
  for (const c of b.ch) {
    const tmp = new Float32Array(b.n), { w, m } = seamless(tmp, make(), xf);
    for (let i = 0; i < b.n; i++) { if (i < m) { const t = i / m * Math.PI / 2; c[i] += tmp[i] * Math.sin(t) + w[i] * Math.cos(t); } else c[i] += tmp[i]; }
  }
}
function norm(b, rmsDb, peak = 0.95) {
  let s = 0, p = 0, n = 0, mean = 0; const chs = b.ch || b;
  for (const c of chs) { let m = 0; for (let i = 0; i < c.length; i++) m += c[i]; m /= c.length; mean = m; for (let i = 0; i < c.length; i++) { c[i] -= mean; s += c[i] * c[i]; const a = Math.abs(c[i]); if (a > p) p = a; } n += c.length; }
  const g = Math.min(db(rmsDb) / Math.sqrt(s / n || 1), peak / (p || 1));
  for (const c of chs) for (let i = 0; i < c.length; i++) c[i] *= g;
  return b;
}
const pink = () => { let a = 0, b = 0, c = 0; return () => { const w = R() * 2 - 1; a = 0.99765 * a + w * 0.0990460; b = 0.963 * b + w * 0.2965164; c = 0.57 * c + w * 1.0526913; return a + b + c + w * 0.1848; }; };
const brown = () => { let v = 0, hp = 0; return () => { v = v * 0.9965 + (R() * 2 - 1) * 0.08; hp += (v - hp) * 0.0035; return v - hp; }; };
/** damped resonant noise tick: the building block for soil, feet and leaves */
function tick(ms, f, q, noise, attack = 0.15) {
  const n = Math.max(8, Math.round(ms * 0.001 * SR * 4)), g = new Float32Array(n), k = Math.exp(-1 / (ms * 0.001 * SR)), at = Math.max(2, Math.round(attack * 0.001 * SR));
  let e = 1, ph = R() * TAU, lp = 0; const w = TAU * f / SR;
  for (let i = 0; i < n; i++) { const x = R() * 2 - 1; lp += (x - lp) * Math.min(1, w * 1.4); ph += w * (1 + (R() - 0.5) * q); g[i] = e * (Math.sin(ph) * (1 - noise) + (x - lp) * noise) * Math.min(1, i / at) * Math.min(1, (n - i) / 12); e *= k; }
  return g;
}

const BAKE = {
  wind() { const b = ring(7.9); bakeNoiseLoop(b, pink, 0.6); return norm(b, -20); },
  // thousands of separate leaf touches read as foliage; filtered noise alone reads as a detuned radio
  leaves() {
    const b = ring(8.7), bank = Array.from({ length: 40 }, () => tick(rr(1.5, 7), rr(1800, 6200), 0.8, rr(0.45, 0.95), rr(0.2, 1.6)));
    const g1 = rr(0, TAU), g2 = rr(0, TAU);
    for (let i = 0; i < 9000; i++) { const t = R(), gust = 0.35 + 0.4 * (0.5 + 0.5 * Math.sin(TAU * 2 * t + g1)) + 0.25 * (0.5 + 0.5 * Math.sin(TAU * 5 * t + g2)); if (R() > gust) continue; stamp(b, t * b.n, bank[(R() * 40) | 0], Math.pow(R(), 3) + 0.05, rr(-0.95, 0.95)); }
    return norm(b, -22);
  },
  // cicadas: a tymbal buckling 80-190 times a second, ringing at 4-7 kHz, many animals at different distances
  cicadas() {
    const b = ring(9.7);
    for (let v = 0; v < 8; v++) {
      const f = rr(4100, 6900), rate = rr(78, 190), amp = Math.pow(rr(0.35, 1), 1.5), pan = rr(-0.95, 0.95), dec = Math.exp(-1 / (rr(0.0006, 0.0017) * SR)), dbl = rr(0.25, 0.75);
      const l = amp * Math.cos((pan + 1) * Math.PI / 4), r = amp * Math.sin((pan + 1) * Math.PI / 4), s1 = rr(0.10, 0.35), s2 = rr(0.5, 1.3), p1 = rr(0, TAU), p2 = rr(0, TAU);
      let c = 1, s = 0, x = 1, y = 0, e = 0, next = 0, half = 1e9, sw = 0; const strike = a => { const w = TAU * f * rr(0.93, 1.07) / SR, p = R() * TAU; c = Math.cos(w); s = Math.sin(w); x = Math.cos(p); y = Math.sin(p); e = Math.min(1.2, e * 0.4 + a); };
      const gen = i => {
        if (i >= next) { strike(rr(0.45, 1)); half = i + SR / rate * dbl * 0.6; next = i + SR / rate * rr(0.96, 1.04); const t = i / SR; sw = 0.55 + 0.33 * Math.sin(TAU * s1 * t + p1) + 0.12 * Math.sin(TAU * s2 * t + p2); }
        if (i >= half) { strike(rr(0.2, 0.55)); half = 1e9; }
        e *= dec; const nx = x * c - y * s; y = x * s + y * c; x = nx;
        return e * x * sw;
      };
      const t = new Float32Array(b.n); for (let i = 0; i < b.n; i++) t[i] = gen(i);
      const m = Math.round(0.7 * SR); for (let i = 0; i < m; i++) { const a = i / m * Math.PI / 2; t[i] = t[i] * Math.sin(a) + gen(b.n + i) * Math.cos(a); }
      for (let i = 0; i < b.n; i++) { b.ch[0][i] += t[i] * l; b.ch[1][i] += t[i] * r; }
    }
    return norm(b, -22);
  },
  crickets() {
    const b = ring(9.1);
    for (let v = 0; v < 7; v++) {
      const f = [2950, 3240, 3510, 4300, 4620, 3080, 4980][v], pulses = 2 + (R() * 4 | 0), pr = rr(28, 46), n = Math.round(b.n / SR / rr(0.45, 1.25)), amp = Math.pow(rr(0.3, 1), 1.6), pan = rr(-1, 1), len = Math.round(0.6 / pr * SR), g = new Float32Array(len);
      for (let i = 0; i < len; i++) { const u = i / len, a = Math.sin(Math.PI * Math.pow(u, 0.7)); g[i] = a * a * (Math.sin(TAU * f * (1 - 0.012 * u) * i / SR) + 0.10 * Math.sin(TAU * 2 * f * i / SR)); }
      const rest = rr(0, b.n), restLen = rr(0.08, 0.3) * b.n;
      for (let c = 0; c < n; c++) { const at = (c + rr(-0.05, 0.05)) / n * b.n; if (((at - rest) % b.n + b.n) % b.n < restLen) continue; for (let p = 0; p < pulses; p++) stamp(b, at + p / pr * SR, g, amp * (0.6 + 0.4 * (p + 1) / pulses) * rr(0.85, 1), pan); }
    }
    return norm(b, -25);
  },
  room() { const b = ring(6.3); bakeNoiseLoop(b, brown, 0.6); return norm(b, -20); },
  feetFew() { return norm(feet(7.1, 3, 1), -31, 0.8); },
  feetMany() { return norm(feet(8.3, 11, 0.7), -29, 0.8); },
  // one-shots, mono ------------------------------------------------------------------------------------------------
  crackle: bank(14, () => {
    const g = new Float32Array(Math.round(rr(0.03, 0.13) * SR)), k = 1 + (Math.pow(R(), 1.6) * 7 | 0);
    for (let i = 0; i < k; i++) { const t = tick(rr(0.25, 1.6), rr(1300, 5200), 0.7, rr(0.3, 0.85), 0.08), at = i ? Math.pow(R(), 1.4) * (g.length - t.length) | 0 : 0, a = Math.pow(rr(0.25, 1), 2); for (let j = 0; j < t.length && at + j < g.length; j++) if (at + j >= 0) g[at + j] += t[j] * a; }
    if (R() < 0.4) { const t = tick(rr(4, 9), rr(190, 420), 0.05, 0.08, 1); for (let j = 0; j < t.length && j < g.length; j++) g[j] += t[j] * 0.5 * Math.min(1, (g.length - j) / 60); }
    return g;
  }, 0.9),
  // jaws scraping at soil: rough stick-slip noise
  scrape: bank(6, () => {
    const n = Math.round(rr(0.07, 0.20) * SR), g = new Float32Array(n), f = rr(45, 130), a = TAU * rr(1500, 3300) / SR; let e = 0, next = 0, lp = 0, bp = 0;
    for (let i = 0; i < n; i++) { if (i >= next) { e = rr(0.3, 1); next = i + SR / f * rr(0.5, 1.6); } e *= 0.9975; const x = R() * 2 - 1; lp += a * bp; bp += a * (x - lp - 0.7 * bp); g[i] = bp * e * Math.sin(Math.PI * Math.pow(i / n, 0.6)); }
    return g;
  }, 0.8),
  // stridulation: a file on the waist drawn across a scraper; 40-60 ridges per stroke, rate sweeping as the gaster lifts
  strid: bank(5, k => {
    const down = k % 2 === 0, n = Math.round((down ? rr(0.085, 0.13) : rr(0.045, 0.07)) * SR), g = new Float32Array(n + 200), f1 = rr(3100, 4100), f2 = rr(5600, 7600), r0 = rr(330, 430), r1 = rr(520, 760); let next = 0;
    for (let i = 0; i < n; i++) if (i >= next) { const u = i / n, a = Math.pow(Math.sin(Math.PI * Math.pow(u, down ? 0.75 : 1.2)), 0.8) * rr(0.6, 1); for (let j = 0; j < 90; j++) g[i + j] += a * Math.exp(-j / 17) * (Math.sin(TAU * f1 * j / SR) + 0.6 * Math.sin(TAU * f2 * j / SR)); next = i + SR / lerp(r0, r1, u); }
    return g;
  }, 0.8),
  // soft plucked string at A3 (Karplus-Strong, felt-dull excitation), re-pitched for every note
  pluck: bank(1, () => {
    const f = 220, n = Math.round(4.2 * SR), g = new Float32Array(n), N = SR / f, len = Math.floor(N - 0.5), fr = N - 0.5 - len, d = new Float32Array(len + 2); let lp = 0, l2 = 0;
    for (let i = 0; i < len; i++) { lp += (R() * 2 - 1 - lp) * 0.22; l2 += (lp - l2) * 0.22; d[i] = l2; }
    let m = 0; for (let i = 0; i < len; i++) m += d[i]; m /= len; for (let i = 0; i < len; i++) d[i] -= m;
    let p = 0, prev = 0, ap = 0, apx = 0; const c = (1 - fr) / (1 + fr);
    for (let i = 0; i < n; i++) { const x = d[p], y = 0.9978 * (0.5 * x + 0.5 * prev); prev = x; const z = c * y + apx - c * ap; apx = y; ap = z; d[p] = z; if (++p >= len) p = 0; g[i] = x * Math.min(1, i / 90) * Math.pow(Math.min(1, (n - i) / (0.8 * SR)), 2); }
    return g;
  }, 0.8),
};
function bank(count, make, peak) { return () => Array.from({ length: count }, (_, k) => { const g = make(k); norm([g], 0, peak); return g; }); }
/** walking ants: a tripod gait lands three feet almost together, 14-20 times a second, in bouts */
function feet(sec, ants, close) {
  const b = ring(sec), T = Array.from({ length: 24 }, () => tick(rr(0.22, 0.95), rr(1700, 5400), 0.6, rr(0.35, 0.8), 0.06));
  for (let a = 0; a < ants; a++) {
    const rate = rr(12, 19), dist = Math.pow(rr(0.22, 1), 2.2), c = R(), w = rr(0.10, 0.30) * (close < 1 ? 1.4 : 1), p0 = rr(-0.9, 0.9), p1 = rr(-0.9, 0.9), steps = Math.round(sec * rate), voice = (R() * 24) | 0;
    for (let s = 0; s < steps; s++) {
      const u = s / steps; let q = Math.abs(u - c); q = Math.min(q, 1 - q); const env = Math.exp(-(q * q) / (w * w)); if (env < 0.03) continue;
      for (let f = 0; f < 3; f++) stamp(b, (u * sec + rr(-0.004, 0.004) + f * rr(0.001, 0.008)) * SR, T[(voice + f * 3 + (s & 1)) % 24], env * dist * Math.pow(rr(0.2, 1), 2.4), clamp(lerp(p0, p1, u) + rr(-0.1, 0.1), -1, 1));
    }
  }
  return b;
}

/** impulse responses, generated at the context's own rate (ConvolverNode insists on it) */
function impulse(ctx, sec, { bright, dark, taps, tapSpan, pre = 0.004 }) {
  const sr = ctx.sampleRate, n = Math.round(sec * sr), buf = ctx.createBuffer(2, n, sr);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch); let lp = 0; const p = Math.round(pre * sr);
    for (let i = p; i < n; i++) { const u = i / n, a = Math.exp(-6.2 * u) * Math.min(1, (i - p) / (0.012 * sr)); lp += (R() * 2 - 1 - lp) * lerp(bright, dark, Math.sqrt(u)); d[i] = lp * a * Math.min(1, (n - i) / 400) / Math.sqrt(lerp(bright, dark, Math.sqrt(u))); }
    for (let k = 0; k < taps; k++) { const at = p + Math.round(Math.pow(R(), 1.3) * tapSpan * sr), a = rr(-1, 1) * (1 - at / sr / tapSpan * 0.8); for (let j = 0; j < 24 && at + j < n; j++) d[at + j] += a * Math.exp(-j / 5) * 0.8; }
  }
  return buf;
}

/* ------------------------------------------------ the instrument ------------------------------------------------ */
// D lydian / B minor pentatonic. Open voicings, one or two voices move at a time.
const CHORDS = [[50, 57, 64, 66], [50, 59, 64, 68], [47, 57, 62, 66], [45, 57, 59, 64], [54, 57, 61, 64], [52, 59, 62, 66]];
const NEXT = [[1, 2, 3], [0, 0, 2], [3, 5, 4], [0, 1, 0], [2, 5], [0, 3, 1]];
const PENTA = [59, 62, 64, 66, 69, 71, 74, 76, 78];
const hz = m => 440 * Math.pow(2, (m - 69) / 12);

/**
 * @param {{context?:BaseAudioContext, music?:number}} opts  context is only for offline tests
 */
export function createAudio(opts = {}) {
  let ctx = null, G = null, muted = false, started = false, hidden = false, music = opts.music ?? 0.8, suspendTimer = 0, lastPush = -1, voices = 0;
  const S = { underground: 0, ant: 0, digging: 0, near: 0 }, T = { ...S }, baked = {}, clock = {};
  const loopKeys = ['wind', 'room', 'leaves', 'cicadas', 'crickets', 'feetFew', 'feetMany'], shotKeys = ['crackle', 'scrape', 'strid', 'pluck'];
  let preparing = null;

  const buffer = chs => { const b = new AudioBuffer({ length: chs[0].length, numberOfChannels: chs.length, sampleRate: SR }); chs.forEach((c, i) => b.copyToChannel(c, i)); return b; };
  /** render the loops ahead of time, one per task, so neither loading nor Begin ever stalls. Safe to call repeatedly. */
  function prepare(onProgress) {
    return preparing ||= (async () => {
      if (typeof AudioBuffer === 'undefined') return;
      const keys = [...loopKeys, ...shotKeys]; let i = 0;
      for (const k of keys) { const r = BAKE[k](); baked[k] = Array.isArray(r) ? r.map(g => buffer([g])) : buffer(r.ch); if (G) attach(k); onProgress?.(++i / keys.length); await new Promise(f => setTimeout(f, 0)); }
    })().catch(e => { console.warn('audio: ' + (e?.message || e)); });
  }

  function build() {
    const c = ctx, gain = (v, to) => { const g = c.createGain(); g.gain.value = v; if (to) g.connect(to); return g; };
    const filt = (type, f, q, to) => { const b = c.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q; b.connect(to); return b; };
    G = {};
    // safety: compressor, then a soft clipper that is a straight wire below 0.7
    const N = 2049, curve = new Float32Array(N); for (let i = 0; i < N; i++) { const x = i / (N - 1) * 2 - 1, a = Math.abs(x); curve[i] = Math.sign(x) * (a < 0.7 ? a : 0.7 + 0.25 * Math.tanh((a - 0.7) / 0.25)); }
    const clip = c.createWaveShaper(); clip.curve = curve; clip.connect(c.destination);
    const comp = c.createDynamicsCompressor(); comp.threshold.value = -16; comp.knee.value = 14; comp.ratio.value = 4; comp.attack.value = 0.004; comp.release.value = 0.28; comp.connect(gain(0.62, clip));
    G.master = gain(0, comp);
    G.air = c.createConvolver(); G.air.buffer = impulse(c, 2.4, { bright: 0.42, dark: 0.05, taps: 26, tapSpan: 0.16, pre: 0.012 }); G.air.connect(G.airOut = gain(0.9, G.master));
    G.cave = c.createConvolver(); G.cave.buffer = impulse(c, 0.34, { bright: 0.30, dark: 0.04, taps: 18, tapSpan: 0.03 }); G.cave.connect(gain(0.8, G.master));
    // above ground, heard through soil as you go down
    G.above = gain(1, G.master); G.soil2 = filt('lowpass', 15000, 0.4, G.above); G.soil = filt('lowpass', 15000, 0.4, G.soil2); G.aboveAir = gain(0.32, G.soil);
    G.windG = gain(0, G.soil); G.windF = filt('lowpass', 900, 0.3, G.windG); filt('highpass', 130, 0.4, G.windF); G.wind = filt('highpass', 130, 0.4, G.windF);
    G.leaves = gain(0, G.soil); G.leavesIn = filt('lowpass', 7500, 0.3, G.leaves);
    G.cicadas = gain(0, G.soil); G.cicadasIn = filt('bandpass', 5400, 0.45, G.cicadas); G.crickets = gain(0, G.soil);
    // far calls are mostly reflections: a little direct sound, much more of the forest
    G.calls = gain(0.5, G.soil); const callAir = filt('lowpass', 15000, 0.4, G.air); G.callAir = callAir; G.callSend = gain(1.0, callAir); G.callIn = gain(1); G.callIn.connect(G.calls); G.callIn.connect(G.callSend);
    // under ground
    G.under = gain(0, G.master); G.underSend = gain(0.5, G.cave); G.under.connect(G.underSend);
    G.roomLow = gain(0.13, G.under); G.roomF = filt('lowpass', 170, 0.9, G.roomLow); G.roomMid = gain(0.30, G.under); G.roomMidF = filt('bandpass', 310, 0.8, G.roomMid);
    G.feetF = filt('lowpass', 5200, 0.3, G.under); G.feetFew = gain(0, G.feetF); G.feetMany = gain(0, G.feetF);
    G.pans = [-0.8, -0.4, 0, 0.4, 0.8].map(p => { if (c.createStereoPanner) { const s = c.createStereoPanner(); s.pan.value = p; s.connect(G.under); return s; } return G.under; });
    G.callPans = [-0.9, -0.45, 0.1, 0.5, 0.9].map(p => { if (c.createStereoPanner) { const s = c.createStereoPanner(); s.pan.value = p; s.connect(G.callIn); return s; } return G.callIn; });
    // score
    G.music = gain(0, G.master); G.musicSend = gain(0, G.air); G.padF = filt('lowpass', 720, 0.25, G.music); G.padF.connect(G.musicSend); G.pluckF = filt('lowpass', 2600, 0.2, G.music); G.pluckF.connect(G.musicSend);
    G.padWave = c.createPeriodicWave(new Float32Array(9), new Float32Array([0, 1, 0.42, 0.24, 0.12, 0.09, 0.05, 0.03, 0.02]));
    G.birdWave = c.createPeriodicWave(new Float32Array(4), new Float32Array([0, 1, 0.06, 0.02])); G.frogWave = c.createPeriodicWave(new Float32Array(7), new Float32Array([0, 0.7, 1, 0.55, 0.3, 0.14, 0.06]));
    const t = c.currentTime; Object.assign(clock, { crackle: t + 0.4, scrape: t + 1, strid: t + 2, bird: t + rr(2.5, 5), frog: t + rr(9, 16), chord: t + 1.2, phrase: t + 9, gust: 0 }); G.chord = 0; G.note = 4; G.gust = 0.5; G.drift = [0.6, 0.6, 0.5];
    for (const k in baked) attach(k);
  }
  function attach(k) {
    if (!loopKeys.includes(k) || G['src_' + k]) return;
    const to = { wind: [G.wind], leaves: [G.leavesIn], cicadas: [G.cicadasIn], crickets: [G.crickets], room: [G.roomF, G.roomMidF], feetFew: [G.feetFew], feetMany: [G.feetMany] }[k];
    const s = ctx.createBufferSource(); s.buffer = baked[k]; s.loop = true; for (const d of to) s.connect(d); s.start(0, rr(0, 3)); G['src_' + k] = s; lastPush = -1;
    // a second, slower copy of the wind keeps the loop from being recognisable
    if (k === 'wind' || k === 'leaves') { const s2 = ctx.createBufferSource(); s2.buffer = baked[k]; s2.loop = true; s2.playbackRate.value = k === 'wind' ? 0.63 : 0.81; for (const d of to) s2.connect(d); s2.start(0, rr(2, 5)); G['src2_' + k] = s2; }
  }

  const to = (p, v, tc = 0.35) => p.setTargetAtTime(v, ctx.currentTime, tc);
  function shot(buf, t, amp, dest, rate = 1) {
    if (voices > 44 || !buf) return; voices++;
    const s = ctx.createBufferSource(), g = ctx.createGain(); s.buffer = buf; s.playbackRate.value = rate; g.gain.value = amp; s.connect(g).connect(dest); s.onended = () => { voices--; g.disconnect(); }; s.start(Math.max(t, ctx.currentTime));
  }

  /* birds and frogs: one oscillator per call. notes = [start, duration, f0, f1, level, tremble] */
  function call(t, notes, wave, amp, dest, lp = 0) {
    const o = ctx.createOscillator(), g = ctx.createGain(); o.setPeriodicWave(wave); g.gain.setValueAtTime(0, t);
    let end = t; for (const [s, d, f0, f1, a, tr = 0] of notes) {
      const a0 = t + s, k = Math.min(0.03, d * 0.25), v = amp * a; o.frequency.setValueAtTime(f0, a0); o.frequency.exponentialRampToValueAtTime(f1, a0 + d);
      g.gain.setValueAtTime(0.00001, a0); g.gain.linearRampToValueAtTime(v, a0 + k);
      if (tr) for (let q = a0 + k + 0.035, i = 0; q < a0 + d - 0.06; q += 0.036, i++) g.gain.linearRampToValueAtTime(v * (i & 1 ? 1 : 1 - tr * Math.min(1, (q - a0) / d + 0.25)), q);
      else g.gain.linearRampToValueAtTime(v * 0.75, a0 + d * 0.65);
      g.gain.linearRampToValueAtTime(0.00001, a0 + d); end = Math.max(end, a0 + d);
    }
    let out = g; if (lp) { const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = lp; f.Q.value = 0.3; g.connect(f); out = f; }
    o.connect(g); out.connect(dest); o.onended = () => out.disconnect(); o.start(t); o.stop(end + 0.05); return end;
  }
  const BIRDS = [
    // great tinamou: long pure whistles that tremble as they slide
    t => { const k = rr(0.94, 1.06); return call(t, [[0, 0.6, 1010 * k, 1130 * k, 0.6, 0.25], [0.78, 1.25, 1190 * k, 930 * k, 1, 0.6], ...(R() < 0.5 ? [[2.4, 1.3, 1150 * k, 900 * k, 0.8, 0.65]] : [])], G.birdWave, 0.17, pick(G.callPans)); },
    // chestnut-backed antbird: two or three falling whistles
    t => { const k = rr(0.95, 1.08); return call(t, [[0, 0.24, 2050 * k, 1840 * k, 0.8], [0.5, 0.26, 1980 * k, 1740 * k, 1], ...(R() < 0.6 ? [[1.02, 0.34, 1840 * k, 1480 * k, 0.9]] : [])], G.birdWave, 0.13, pick(G.callPans)); },
    // black-faced antthrush: one emphatic note, a pause, then a falling run
    t => { const k = rr(0.95, 1.05), n = 3 + (R() * 5 | 0), a = [[0, 0.2, 1560 * k, 1690 * k, 1]]; for (let i = 0; i < n; i++) a.push([0.62 + i * 0.235, 0.12, (1500 - i * 14) * k, (1400 - i * 16) * k, 0.75 - i * 0.05]); return call(t, a, G.birdWave, 0.13, pick(G.callPans)); },
    // trogon: a level, hollow run of notes that swells
    t => { const k = rr(0.92, 1.06), n = 8 + (R() * 7 | 0), a = []; for (let i = 0; i < n; i++) a.push([i * 0.29, 0.13, 1160 * k, 850 * k, 0.4 + 0.6 * Math.sin(Math.PI * (i + 1) / (n + 1))]); return call(t, a, G.birdWave, 0.11, pick(G.callPans)); },
  ];
  const pick = a => a[(R() * a.length) | 0];
  // tungara frogs answer each other: a falling whine, sometimes with a chuck on the end
  function frogs(t) {
    const p1 = pick(G.callPans), p2 = pick(G.callPans), k1 = rr(0.95, 1.05), k2 = rr(0.84, 0.94), n = 2 + (R() * 3 | 0); let q = t;
    for (let i = 0; i < n; i++) { const k = i & 1 ? k2 : k1, a = [[0, 0.33, 890 * k, 430 * k, 1]]; if (R() < 0.45) a.push([0.345, 0.05, 245 * k, 225 * k, 0.8]); call(q, a, G.frogWave, 0.085, i & 1 ? p2 : p1, 1700); q += rr(0.95, 1.7); }
  }

  /* the score: a pad chord every 15-20 s and, now and then, a few plucked notes */
  function chord(t, len) {
    const ch = CHORDS[G.chord]; ch.forEach((m, i) => {
      const t0 = t + i * rr(0.5, 1.1), up = rr(3.6, 5.5), end = t + len + rr(3.5, 6), g = ctx.createGain(), v = [0.0125, 0.0115, 0.0095, 0.0075][i];
      g.gain.setValueAtTime(0, t0); g.gain.linearRampToValueAtTime(v, t0 + up); g.gain.setValueAtTime(v, t + len - 1); g.gain.linearRampToValueAtTime(0, end); g.connect(G.padF);
      for (const cents of [-4.5, 3.8]) { const o = ctx.createOscillator(); o.setPeriodicWave(G.padWave); o.frequency.value = hz(m); o.detune.setValueAtTime(cents, t0); o.detune.linearRampToValueAtTime(-cents * 0.6, end); o.connect(g); o.start(t0); o.stop(end + 0.05); if (cents > 0) o.onended = () => g.disconnect(); }
    });
    const nx = NEXT[G.chord]; G.chord = nx[(R() * nx.length) | 0];
  }
  function phrase(t) {
    const n = 2 + (R() * 3.2 | 0), u = rr(0.56, 0.72); let q = t;
    for (let i = 0; i < n; i++) { shot(baked.pluck?.[0], q, 0.062 * rr(0.55, 1) * (i === n - 1 ? 0.8 : 1), G.pluckF, hz(PENTA[G.note]) / 220); q += u * [1, 1, 2, 1.5, 3][(R() * 5) | 0]; G.note = clamp(G.note + [-2, -1, -1, 1, 1, 2, 3, -3][(R() * 8) | 0], 0, PENTA.length - 1); }
    return q - t;
  }

  /** push slow parameters. ~10 times a second is plenty, every change is smoothed by the audio thread */
  function push(now) {
    const u = S.underground, a = 1 - u;
    if (now > clock.gust) { clock.gust = now + rr(1.2, 4.5); G.gust = clamp(G.gust + rr(-0.45, 0.45), 0.08, 1); G.drift = G.drift.map((d, i) => clamp(d + rr(-0.22, 0.22), [0.35, 0.25, 0][i], 1)); }
    const gust = G.gust;
    to(G.soil.frequency, 260 + 14700 * Math.pow(a, 3), 0.25); to(G.soil2.frequency, 420 + 14500 * Math.pow(a, 3), 0.25); to(G.above.gain, 0.42 + 0.58 * a, 0.4);
    to(G.callAir.frequency, 300 + 9000 * Math.pow(a, 3), 0.25); to(G.callSend.gain, 0.35 + 0.65 * a, 0.4);
    to(G.windG.gain, db(-8) * (0.35 + 0.9 * gust) * (1 + 0.5 * u), 1.4); to(G.windF.frequency, 500 + 1100 * gust, 1.4); to(G.leaves.gain, db(-8) * (0.12 + 0.95 * gust * gust), 1.1);
    to(G.cicadas.gain, db(-10) * G.drift[0], 2.6); to(G.crickets.gain, db(-9) * G.drift[1], 2.2);
    to(G.under.gain, Math.pow(u, 0.8), 0.45);
    const ant = S.ant, near = S.near; to(G.feetF.frequency, 2300 + 6500 * near, 0.4);
    to(G.feetFew.gain, db(1) * Math.min(1, ant * 2.6) * (0.45 + 0.55 * near) * (1 - 0.35 * ant), 0.6); to(G.feetMany.gain, db(1) * clamp((ant - 0.12) / 0.88) * (0.5 + 0.5 * near), 0.6);
    to(G.music.gain, 0.85 * music, 0.9); to(G.musicSend.gain, 0.75 * music, 0.9); to(G.padF.frequency, 560 + 420 * a + 160 * G.drift[2], 3);
  }
  /** Poisson and phrase events, placed on the audio clock a little ahead of now */
  function events(now) {
    const ahead = now + 0.3, u = S.underground; for (const k of ['crackle', 'scrape', 'strid', 'bird', 'frog', 'chord', 'phrase']) if (clock[k] < now - 0.05) clock[k] = now + 0.02;
    const gap = rate => -Math.log(1 - R() * 0.999) / rate;
    while (clock.crackle < ahead) { if (u > 0.05 && baked.crackle) shot(pick(baked.crackle), clock.crackle, 0.20 * Math.pow(R(), 2.2) * (0.5 + 0.5 * S.near + 0.5 * S.digging) + 0.008, pick(G.pans), rr(0.6, 1.5)); clock.crackle += gap(0.9 + 1.2 * S.ant + 15 * S.digging); }
    while (clock.scrape < ahead) { if (u > 0.05 && S.digging > 0.08 && baked.scrape) { let q = clock.scrape; const n = 2 + (R() * 4 | 0), p = pick(G.pans), a = rr(0.03, 0.085) * (0.4 + 0.6 * S.near); for (let i = 0; i < n; i++) { shot(pick(baked.scrape), q, a * rr(0.6, 1), p, rr(0.8, 1.25)); q += rr(0.13, 0.30); } } clock.scrape += 0.25 + gap(0.15 + 1.7 * S.digging); }
    while (clock.strid < ahead) { const near = S.near * Math.max(S.ant, 0.3); if (near > 0.15 && baked.strid) { const n = 4 + (R() * 9 | 0), p = pick(u > 0.4 ? G.pans : G.callPans), a = rr(0.16, 0.30) * S.near, k = rr(0.88, 1.15), per = rr(0.15, 0.24); let q = clock.strid; for (let i = 0; i < n; i++) { shot(baked.strid[(i & 1) ? 1 : 0 + 2 * (n & 1)], q, a * (i & 1 ? 0.5 : 1) * Math.sin(Math.PI * (i + 0.7) / (n + 0.4)), p, k); q += per * (i & 1 ? 0.62 : 0.38) * rr(0.94, 1.06) * 1.6; } } clock.strid += 1.4 + gap(0.10 + 0.6 * near); }
    if (clock.bird < ahead) { const end = u < 0.85 ? pick(BIRDS)(clock.bird) : clock.bird; clock.bird = end + rr(3.5, 14); if (R() < 0.3 && u < 0.85) clock.bird = end + rr(0.8, 2); }
    if (clock.frog < ahead) { if (u < 0.85) frogs(clock.frog); clock.frog += rr(16, 38); }
    if (clock.chord < ahead) { const len = rr(14, 19); if (music > 0.001) chord(clock.chord, len); clock.chord += len; }
    if (clock.phrase < ahead) { if (music > 0.001 && baked.pluck) clock.phrase += phrase(clock.phrase); clock.phrase += rr(6.5, 15); }
  }

  /* running / silent state: a muted or hidden page suspends the whole graph, so it costs nothing */
  function gate() {
    if (!started) return; const on = !muted && !hidden; clearTimeout(suspendTimer); const g = G.master.gain, t = ctx.currentTime;
    if (g.cancelAndHoldAtTime) g.cancelAndHoldAtTime(t); else g.cancelScheduledValues(t);
    if (on) { g.setTargetAtTime(1, t + 0.02, 0.5); if (ctx.state !== 'running') ctx.resume?.().catch?.(() => { }); }
    else { g.setTargetAtTime(0, t, 0.09); suspendTimer = setTimeout(() => { if (muted || hidden) ctx.suspend?.().catch?.(() => { }); }, 600); }
  }
  const onVis = () => { hidden = document.hidden; gate(); }, onTouch = () => { if (started && !muted && !hidden && ctx.state !== 'running') ctx.resume?.().catch?.(() => { }); };

  const api = {
    prepare,
    get muted() { return muted; }, get running() { return !!ctx && ctx.state === 'running'; }, get context() { return ctx; }, get voices() { return voices; },
    /** call from a user gesture. Returns true if sound is available */
    start() {
      if (started) { onTouch(); return true; }
      try {
        const AC = globalThis.AudioContext || globalThis.webkitAudioContext; if (!opts.context && !AC) return false;
        ctx = opts.context || new AC({ latencyHint: 'playback' }); build(); started = true;
      } catch (e) { console.warn('audio: ' + (e?.message || e)); ctx = G = null; return false; }
      if (!opts.context) { hidden = document.hidden; document.addEventListener('visibilitychange', onVis); addEventListener('pointerdown', onTouch, { passive: true }); addEventListener('keydown', onTouch); }
      prepare(); push(ctx.currentTime); gate(); return true;
    },
    setMuted(b) { b = !!b; if (b === muted) return; muted = b; gate(); },
    /** 0..1, fades over about two seconds */
    setMusic(v) { music = clamp(+v || 0); lastPush = -1; },
    /** call every frame; all inputs 0..1 and optional (missing ones keep their value) */
    update(o = {}) {
      for (const k in T) if (Number.isFinite(o[k])) T[k] = clamp(o[k]);
      const dt = Number.isFinite(o.dt) ? clamp(o.dt, 0, 0.5) : 0.016, k = 1 - Math.exp(-dt * 3.5); for (const q in S) S[q] += (T[q] - S[q]) * k;
      if (!started || muted || hidden || (!opts.context && ctx.state !== 'running')) return;
      const now = ctx.currentTime; if (lastPush < 0 || now - lastPush > 0.09) { lastPush = now; push(now); }
      events(now);
    },
    dispose() { clearTimeout(suspendTimer); if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVis); globalThis.removeEventListener?.('pointerdown', onTouch); globalThis.removeEventListener?.('keydown', onTouch); if (ctx && !opts.context) ctx.close?.(); started = false; ctx = G = null; },
  };
  return api;
}
