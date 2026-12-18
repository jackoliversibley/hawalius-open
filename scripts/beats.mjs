// A music map for a track: its tempo, every beat, the beats that start a bar (downbeats), phrases (8 bars), how loud
// it is over time and a good place to end. Worked out once, in the browser, from the decoded audio (src/music.js),
// with no AI: an onset curve (how suddenly the sound gets louder, 100 times a second), its autocorrelation for the
// tempo, and the grid that best fits the onsets for the beats. Slideshows and walkthroughs change photos on it.
//
//   analyse(samples, rate) -> { version, duration, tempo, beats, downbeats, phrases, loud: { step, values }, end }
//
// samples: mono Float32Array; rate: samples a second. Times are in seconds, to 10 ms.

export const VERSION = 1;
const HOP_S = 0.01;
const LOUD_STEP = 0.5;
const MIN_BPM = 70, MAX_BPM = 180;
const r2 = (x) => Math.round(x * 100) / 100;

// How suddenly each 10 ms gets louder: the rise in log energy, overall and in the low end (kick drums, bass), which
// marks bars better.
export function onsets(samples, rate) {
  const hop = Math.max(1, Math.round(rate * HOP_S));
  const n = Math.floor(samples.length / hop);
  const all = new Float32Array(n), low = new Float32Array(n), energy = new Float32Array(n);
  // A one-pole low pass at about 150 Hz for the low end.
  const a = Math.exp((-2 * Math.PI * 150) / rate);
  let lp = 0, prevAll = 0, prevLow = 0;
  for (let i = 0; i < n; i++) {
    let e = 0, el = 0;
    for (let j = i * hop, end = j + hop; j < end; j++) {
      const x = samples[j];
      lp = (1 - a) * x + a * lp;
      e += x * x; el += lp * lp;
    }
    energy[i] = e / hop;
    const la = Math.log1p(1000 * e / hop), ll = Math.log1p(1000 * el / hop);
    all[i] = Math.max(0, la - prevAll);
    low[i] = Math.max(0, ll - prevLow);
    prevAll = la; prevLow = ll;
  }
  return { all, low, energy, hop: hop / rate };
}

// The tempo in beats a minute from the onset curve, preferring the 90 to 140 range where most songs are felt.
export function tempoOf(curve, hopS = HOP_S) {
  const minLag = Math.round(60 / MAX_BPM / hopS), maxLag = Math.round(60 / MIN_BPM / hopS);
  const n = curve.length;
  let mean = 0;
  for (let i = 0; i < n; i++) mean += curve[i];
  mean /= n || 1;
  let best = 0, bestLag = Math.round(0.5 / hopS);
  for (let lag = minLag; lag <= maxLag; lag++) {
    let s = 0;
    for (let i = lag; i < n; i++) s += (curve[i] - mean) * (curve[i - lag] - mean);
    const bpm = 60 / (lag * hopS);
    const w = Math.exp(-0.5 * (Math.log2(bpm / 115) / 0.6) ** 2);
    if (s * w > best) { best = s * w; bestLag = lag; }
  }
  // Refine to a fraction of a hop from the neighbours.
  return 60 / (bestLag * hopS);
}

// Beats: the evenly spaced grid that lands on the most onset, each beat then nudged (by up to 4% of a beat) to the
// strongest onset nearby, so a slight drift in a live recording is followed.
export function beatsOf(curve, bpm, hopS = HOP_S) {
  const period = 60 / bpm / hopS;
  const n = curve.length;
  let bestPhase = 0, best = -1;
  for (let ph = 0; ph < period; ph++) {
    let s = 0;
    for (let t = ph; t < n; t += period) s += curve[Math.round(t)] || 0;
    if (s > best) { best = s; bestPhase = ph; }
  }
  const out = [];
  const slack = Math.max(1, Math.round(period * 0.04));
  let t = bestPhase;
  while (t < n) {
    const c = Math.round(t);
    let at = c, top = -1;
    for (let k = c - slack; k <= c + slack; k++) if (k >= 0 && k < n && curve[k] > top) { top = curve[k]; at = k; }
    out.push(at * hopS);
    t = at + period;
  }
  return out;
}

export function analyse(samples, rate) {
  const duration = samples.length / rate;
  const { all, low, energy, hop } = onsets(samples, rate);
  // A little smoothing makes the peaks easier to find.
  const curve = new Float32Array(all.length);
  for (let i = 0; i < all.length; i++) curve[i] = 0.6 * all[i] + 0.4 * low[i] + 0.25 * ((all[i - 1] || 0) + (all[i + 1] || 0));
  const tempo = tempoOf(curve, hop);
  const beats = beatsOf(curve, tempo, hop);
  // Downbeats: of the four ways to start counting bars, the one with the most low-end onset on beat one.
  const at = (t) => { const i = Math.round(t / hop); let m = 0; for (let k = i - 2; k <= i + 2; k++) m = Math.max(m, low[k] || 0); return m; };
  let off = 0, top = -1;
  for (let o = 0; o < 4; o++) {
    let s = 0;
    for (let i = o; i < beats.length; i += 4) s += at(beats[i]);
    if (s > top) { top = s; off = o; }
  }
  const downbeats = beats.filter((_, i) => i >= off && (i - off) % 4 === 0);
  const phrases = downbeats.filter((_, i) => i % 8 === 0);
  // Loudness: the root mean square every half second, scaled so the loudest part is 1.
  const per = Math.max(1, Math.round(LOUD_STEP / hop));
  const values = [];
  for (let i = 0; i < energy.length; i += per) {
    let s = 0, c = 0;
    for (let k = i; k < Math.min(i + per, energy.length); k++) { s += energy[k]; c++; }
    values.push(Math.sqrt(s / (c || 1)));
  }
  const sorted = [...values].sort((a, b) => a - b);
  const top95 = sorted[Math.floor(sorted.length * 0.95)] || 1;
  const loud = values.map((v) => Math.round(Math.min(1, v / (top95 || 1)) * 100) / 100);
  // A good ending: the last downbeat before the track fades below a quarter of its usual loudness for good.
  let quiet = duration;
  for (let i = loud.length - 1; i >= 0; i--) { if (loud[i] >= 0.25) { quiet = (i + 1) * LOUD_STEP; break; } }
  const end = [...downbeats].reverse().find((t) => t <= quiet) ?? duration;
  return { version: VERSION, duration: r2(duration), tempo: Math.round(tempo * 10) / 10, beats: beats.map(r2), downbeats: downbeats.map(r2), phrases: phrases.map(r2), loud: { step: LOUD_STEP, values: loud }, end: r2(end) };
}

// How loud the music is at a time, from 0 to 1 (0.5 with no map).
export function loudAt(map, t) {
  const v = map?.loud?.values;
  if (!v?.length) return 0.5;
  return v[Math.max(0, Math.min(v.length - 1, Math.floor(t / (map.loud.step || LOUD_STEP))))];
}

// Problems with a music map sent by the app, or [] when it is fine.
export function checkBeats(x) {
  if (!x || typeof x !== "object") return ["Send the music map as JSON"];
  const bad = [];
  const times = (k, max) => { const v = x[k]; if (!Array.isArray(v) || v.length > max || v.some((t) => !Number.isFinite(t) || t < 0 || t > 7200)) bad.push(`${k} must be a list of times in seconds`); };
  if (x.version !== VERSION) bad.push(`version must be ${VERSION}`);
  if (!(Number.isFinite(x.tempo) && x.tempo >= 30 && x.tempo <= 300)) bad.push("tempo must be beats a minute");
  if (!(Number.isFinite(x.duration) && x.duration > 0 && x.duration <= 7200)) bad.push("duration must be seconds");
  if (!(Number.isFinite(x.end) && x.end >= 0 && x.end <= 7200)) bad.push("end must be seconds");
  times("beats", 30000); times("downbeats", 8000); times("phrases", 2000);
  if (!x.loud || !Array.isArray(x.loud.values) || x.loud.values.length > 20000 || x.loud.values.some((v) => !(v >= 0 && v <= 1))) bad.push("loud.values must be numbers from 0 to 1");
  return bad;
}
