#!/usr/bin/env node
// The built-in music library: short original tracks, made here from scratch by a small synthesiser (no samples, no
// one else's recordings), so they belong to the site and can be used in slideshows, share links and exports with no
// licence to track. Each track's music map (scripts/beats.mjs format) is exact, because the beats are where we put
// them, so nothing needs working out in the browser.
//
//   node scripts/compose-music.mjs            writes public/music/library/<id>.m4a, <id>.json, <id>.beats.json and
//                                             index.json (needs ffmpeg)
//   node scripts/compose-music.mjs --wav      also keeps the .wav files in /tmp, to listen to
//
// Everything is seeded, so running it again gives the same files. Add a track by adding to SONGS.
import { writeFileSync, mkdirSync, rmSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(root, "public/music/library");
const SR = 44100;
const TAU = Math.PI * 2;

// ---------- Small pieces ----------
function rng(seed) { let s = seed >>> 0 || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }
const hz = (m) => 440 * 2 ** ((m - 69) / 12);
const NOTE = { C: 0, "C#": 1, Db: 1, D: 2, "D#": 3, Eb: 3, E: 4, F: 5, "F#": 6, Gb: 6, G: 7, "G#": 8, Ab: 8, A: 9, "A#": 10, Bb: 10, B: 11 };
const QUALITY = { "": [0, 4, 7], m: [0, 3, 7], 7: [0, 4, 7, 10], maj7: [0, 4, 7, 11], m7: [0, 3, 7, 10], sus2: [0, 2, 7], sus4: [0, 5, 7], add9: [0, 4, 7, 14], m9: [0, 3, 7, 10, 14], maj9: [0, 4, 7, 11, 14], 6: [0, 4, 7, 9] };
function chord(name) {
  const m = name.match(/^([A-G][#b]?)(.*)$/);
  const q = QUALITY[m[2]];
  if (!q) throw new Error(`Unknown chord ${name}`);
  return { root: NOTE[m[1]], tones: q };
}
const lp = (fc) => 1 - Math.exp((-TAU * fc) / SR);

// ---------- Instruments: each returns a mono Float32Array ----------
function kick(v = 1) {
  const n = Math.round(0.42 * SR), o = new Float32Array(n);
  let ph = 0;
  for (let i = 0; i < n; i++) {
    const t = i / SR, f = 44 + 90 * Math.exp(-t * 28);
    ph += (TAU * f) / SR;
    o[i] = v * (Math.sin(ph) * Math.exp(-t * 7.5) + (i < 90 ? (1 - i / 90) * 0.35 : 0));
  }
  return o;
}
function snare(r, v = 1, soft = false) {
  const n = Math.round(0.26 * SR), o = new Float32Array(n);
  let prev = 0, hp = 0, ph = 0;
  for (let i = 0; i < n; i++) {
    const t = i / SR, w = r() * 2 - 1;
    hp = w - prev; prev = w;
    ph += (TAU * 185) / SR;
    o[i] = v * ((soft ? 0.32 : 0.5) * hp * Math.exp(-t * (soft ? 22 : 16)) + 0.45 * Math.sin(ph) * Math.exp(-t * 30));
  }
  return o;
}
function hat(r, v = 1, open = false) {
  const n = Math.round((open ? 0.3 : 0.06) * SR), o = new Float32Array(n);
  let a = 0, b = 0;
  for (let i = 0; i < n; i++) {
    const w = r() * 2 - 1, d1 = w - a; a = w; const d2 = d1 - b; b = d1;
    o[i] = v * 0.22 * d2 * Math.exp((-i / SR) * (open ? 11 : 60));
  }
  return o;
}
function shaker(r, v = 1) {
  const n = Math.round(0.09 * SR), o = new Float32Array(n);
  let a = 0;
  for (let i = 0; i < n; i++) { const w = r() * 2 - 1, d = w - a; a = w; const t = i / SR; o[i] = v * 0.12 * d * Math.min(1, t * 120) * Math.exp(-t * 40); }
  return o;
}
// A warm bass: a saw and a sine an octave down, through a lowpass that opens with each note.
function bass(f, dur, v = 1, bright = 600) {
  const n = Math.round((dur + 0.08) * SR), o = new Float32Array(n);
  let ph = 0, y = 0;
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    ph = (ph + f / SR) % 1;
    const saw = 2 * ph - 1, sub = Math.sin(TAU * ph);
    y += lp(140 + bright * Math.exp(-t * 9)) * (saw * 0.6 - y);
    const env = Math.min(1, t * 300) * (t < dur ? 1 : Math.exp(-(t - dur) * 60)) * (0.75 + 0.25 * Math.exp(-t * 4));
    o[i] = v * env * (y + 0.55 * sub);
  }
  return o;
}
// A soft pad: three slightly detuned saws per note, lowpassed, slow in and out.
function pad(freqs, dur, v = 1, cut = 1400, attack = 0.6) {
  const rel = 1.2, n = Math.round((dur + rel) * SR), o = new Float32Array(n);
  const det = [-0.006, 0, 0.0055];
  const phs = freqs.map(() => det.map((_, k) => k / 3));
  let y = 0, y2 = 0;
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    let s = 0;
    freqs.forEach((f, j) => det.forEach((d, k) => { phs[j][k] = (phs[j][k] + (f * (1 + d)) / SR) % 1; s += 2 * phs[j][k] - 1; }));
    s /= freqs.length * 3;
    y += lp(cut * (0.85 + 0.15 * Math.sin(TAU * 0.13 * t))) * (s - y);
    y2 += lp(cut) * (y - y2);
    const env = Math.min(1, t / attack) * (t < dur ? 1 : Math.exp(-(t - dur) * (5 / rel)));
    o[i] = v * env * y2 * 1.6;
  }
  return o;
}
// Electric piano: a sine with a sine modulating it, the brightness falling away (a tine).
function epiano(f, dur, v = 1) {
  const n = Math.round((dur + 0.6) * SR), o = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    const idx = 1.6 * Math.exp(-t * 3.2) + 0.15;
    const mod = Math.sin(TAU * f * t) * idx;
    const env = Math.min(1, t * 400) * (0.35 + 0.65 * Math.exp(-t * 1.6)) * (t < dur ? 1 : Math.exp(-(t - dur) * 9));
    o[i] = v * env * (Math.sin(TAU * f * t + mod) * 0.8 + 0.2 * Math.sin(TAU * f * 2 * t) * Math.exp(-t * 6));
  }
  return o;
}
// Piano-ish: a few harmonics, each fading faster than the last, slightly stretched.
function piano(f, dur, v = 1) {
  const n = Math.round((dur + 1.2) * SR), o = new Float32Array(n);
  const parts = [[1, 1, 1.4], [2.003, 0.45, 2.4], [3.008, 0.22, 3.6], [4.015, 0.1, 5], [5.03, 0.05, 6.5]];
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    let s = 0;
    for (const [m, a, d] of parts) s += a * Math.sin(TAU * f * m * t) * Math.exp(-t * d * (0.3 + f / 1400));
    const env = Math.min(1, t * 600) * (t < dur ? 1 : Math.exp(-(t - dur) * 5));
    o[i] = v * env * s * 0.55;
  }
  return o;
}
// A plucked string (Karplus-Strong).
function pluck(r, f, dur, v = 1, damp = 0.996) {
  const n = Math.round((dur + 0.5) * SR), o = new Float32Array(n);
  const p = Math.max(2, Math.round(SR / f)), buf = new Float32Array(p);
  for (let i = 0; i < p; i++) buf[i] = r() * 2 - 1;
  let k = 0, lpv = 0;
  for (let i = 0; i < n; i++) {
    const a = buf[k], b = buf[(k + 1) % p];
    const nv = damp * 0.5 * (a + b);
    buf[k] = nv; k = (k + 1) % p;
    lpv += 0.5 * (a - lpv);
    const t = i / SR;
    o[i] = v * lpv * (t < dur ? 1 : Math.exp(-(t - dur) * 12)) * 0.7;
  }
  return o;
}
// A small bell or glockenspiel.
function bell(f, v = 1) {
  const n = Math.round(1.6 * SR), o = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    o[i] = v * Math.min(1, t * 900) * (0.7 * Math.sin(TAU * f * t) * Math.exp(-t * 2.2) + 0.25 * Math.sin(TAU * f * 2.76 * t) * Math.exp(-t * 6) + 0.1 * Math.sin(TAU * f * 5.4 * t) * Math.exp(-t * 11));
  }
  return o;
}
// A soft lead: a triangle with a little vibrato.
function lead(f, dur, v = 1) {
  const n = Math.round((dur + 0.25) * SR), o = new Float32Array(n);
  let ph = 0;
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    ph = (ph + (f * (1 + 0.004 * Math.sin(TAU * 5.2 * t) * Math.min(1, t * 2))) / SR) % 1;
    const tri = 1 - 4 * Math.abs(ph - 0.5);
    const env = Math.min(1, t * 60) * (0.8 + 0.2 * Math.exp(-t * 5)) * (t < dur ? 1 : Math.exp(-(t - dur) * 18));
    o[i] = v * env * tri * 0.5;
  }
  return o;
}

// ---------- Mixing ----------
class Mix {
  constructor(seconds) {
    const n = Math.ceil(seconds * SR);
    this.L = new Float32Array(n); this.R = new Float32Array(n);
    this.sL = new Float32Array(n); this.sR = new Float32Array(n);
  }
  add(sig, at, gain = 1, pan = 0, send = 0.15) {
    const s = Math.round(at * SR), gl = gain * Math.cos(((pan + 1) * Math.PI) / 4) * Math.SQRT2, gr = gain * Math.sin(((pan + 1) * Math.PI) / 4) * Math.SQRT2;
    for (let i = 0; i < sig.length; i++) {
      const j = s + i;
      if (j < 0) continue;
      if (j >= this.L.length) break;
      this.L[j] += sig[i] * gl; this.R[j] += sig[i] * gr;
      if (send) { this.sL[j] += sig[i] * gl * send; this.sR[j] += sig[i] * gr * send; }
    }
  }
  // A small Freeverb-style room on the send, then a gentle limiter.
  finish(fadeFrom, fadeTo) {
    const verb = (x, spread) => {
      const combs = [1116, 1188, 1277, 1356, 1422, 1491].map((d) => ({ b: new Float32Array(d + spread), k: 0, f: 0 }));
      const alls = [556, 441, 341].map((d) => ({ b: new Float32Array(d + spread), k: 0 }));
      const out = new Float32Array(x.length);
      for (let i = 0; i < x.length; i++) {
        let s = 0;
        for (const c of combs) { const y = c.b[c.k]; c.f = y * 0.75 + c.f * 0.25; c.b[c.k] = x[i] + c.f * 0.84; c.k = (c.k + 1) % c.b.length; s += y; }
        s /= combs.length;
        for (const a of alls) { const y = a.b[a.k]; a.b[a.k] = s + y * 0.5; a.k = (a.k + 1) % a.b.length; s = y - s; }
        out[i] = s;
      }
      return out;
    };
    const rL = verb(this.sL, 0), rR = verb(this.sR, 23);
    const n = this.L.length;
    let sum = 0;
    for (let i = 0; i < n; i++) { this.L[i] += rL[i] * 1.4; this.R[i] += rR[i] * 1.4; sum += this.L[i] ** 2 + this.R[i] ** 2; }
    const rms = Math.sqrt(sum / (2 * n)) || 1, g = 0.17 / rms;
    for (let i = 0; i < n; i++) {
      const t = i / SR, fade = t < fadeFrom ? 1 : t >= fadeTo ? 0 : Math.cos(((t - fadeFrom) / (fadeTo - fadeFrom)) * (Math.PI / 2));
      this.L[i] = Math.tanh(this.L[i] * g * 1.1) * 0.93 * fade;
      this.R[i] = Math.tanh(this.R[i] * g * 1.1) * 0.93 * fade;
    }
  }
}

// ---------- Arranging ----------
// Drum patterns over 16 steps a bar: which sixteenths get a hit, and how hard.
const KICK = { four: [0, 4, 8, 12], pop: [0, 6, 8, 11], half: [0, 10], soft: [0, 8], lofi: [0, 7, 10] };
const SNARE = { back: [4, 12], half: [8], lofi: [4, 12] };
const HATS = { eighths: [0, 2, 4, 6, 8, 10, 12, 14], sixteenths: [...Array(16).keys()], off: [2, 6, 10, 14] };

function render(song) {
  const r = rng(song.seed);
  const beat = 60 / song.bpm, bar = beat * 4, step = beat / 4;
  const bars = song.sections.reduce((a, s) => a + s.bars, 0);
  const tail = song.tail ?? 3.5;
  const length = bars * bar + tail;
  const mix = new Mix(length);
  const swingAt = (k) => (k % 2 ? song.swing || 0 : 0) * step;
  const chords = song.chords.map(chord);
  const key = 0; // the chord names carry the key
  let b0 = 0;
  const phrases = [];
  for (const sec of song.sections) {
    phrases.push(b0 * bar);
    for (let k = 8; k < sec.bars; k += 8) phrases.push((b0 + k) * bar);
    const L = sec.layers || {};
    // A melody motif for the section: two bars of rhythm and contour, repeated over the chords.
    const motif = [];
    if (L.lead || L.bells) {
      const rhythms = song.rhythms || [[0, 3, 6, 8, 12], [0, 4, 6, 10, 14], [0, 2, 4, 8, 11], [0, 6, 8, 10, 12]];
      for (let h = 0; h < 2; h++) {
        const rh = rhythms[Math.floor(r() * rhythms.length)];
        rh.forEach((s, j) => motif.push({ step: h * 16 + s, len: ((rh[j + 1] ?? 16) - s), deg: Math.floor(r() * 5) - 1 + (h ? 1 : 0) }));
      }
      motif.at(-1).len = Math.max(motif.at(-1).len, 6);
    }
    for (let k = 0; k < sec.bars; k++) {
      const bi = b0 + k, t = bi * bar;
      const ci = (song.chordEvery === 2 ? Math.floor(bi / 2) : bi) % chords.length;
      const c = chords[ci];
      const rootMidi = 36 + ((key + c.root) % 12);
      const last = bi === bars - 1;
      const vel = 0.85 + 0.15 * r();
      const fill = (k + 1) % 8 === 0 && !last;
      // Drums.
      if (L.kick && !last) for (const s of KICK[L.kick]) mix.add(kick(s === 0 ? 1 : 0.8), t + s * step + swingAt(s), song.mixKick ?? 0.9, 0, 0.02);
      if (last && L.kick) mix.add(kick(1), t, 0.9, 0, 0.05);
      if (L.snare && !last) {
        for (const s of SNARE[L.snare]) mix.add(snare(r, vel, L.snare === "lofi"), t + s * step + swingAt(s), song.mixSnare ?? 0.55, 0.05, 0.18);
        if (fill) for (const s of [13, 14, 15]) mix.add(snare(r, 0.45 + 0.1 * (s - 13), true), t + s * step + swingAt(s), song.mixSnare ?? 0.55, 0.05, 0.18);
      }
      if (L.clap && !last) for (const s of [4, 12]) mix.add(snare(r, 0.7, true), t + s * step + 0.01, 0.35, -0.2, 0.3);
      if (L.hats && !last) for (const s of HATS[L.hats]) mix.add(hat(r, (s % 4 === 2 ? 1 : 0.65) * (0.8 + 0.2 * r()), L.openHat && s === 14), t + s * step + swingAt(s), song.mixHat ?? 0.5, 0.25, 0.05);
      if (L.shaker && !last) for (let s = 0; s < 16; s++) mix.add(shaker(r, s % 2 ? 0.9 : 0.5), t + s * step + swingAt(s), 0.55, -0.3, 0.1);
      // Bass.
      if (L.bass) {
        const f = hz(rootMidi), fifth = hz(rootMidi + 7), oct = hz(rootMidi + 12);
        const pat = last ? [[0, 8, f]] : {
          long: [[0, 15.5, f]],
          pulse: [0, 2, 4, 6, 8, 10, 12, 14].map((s) => [s, 1.6, f]),
          walk: [[0, 3, f], [6, 2, f], [8, 3, fifth], [12, 2, oct], [14, 1.5, fifth]],
          bounce: [[0, 3, f], [3, 1, f], [6, 2, oct], [8, 3, f], [11, 1, fifth], [14, 2, f]],
        }[L.bass];
        for (const [s, len, fr] of pat) mix.add(bass(fr, len * step * 0.95, 1, song.bassBright ?? 600), t + s * step + swingAt(s), song.mixBass ?? 0.7, 0, 0);
      }
      // Chords.
      const voicing = c.tones.map((x) => 60 + ((key + c.root) % 12) + x - (((key + c.root) % 12) + x > 7 ? 12 : 0)).map(hz);
      if (L.pad) { if (song.chordEvery !== 2 || bi % 2 === 0 || k === 0) mix.add(pad(voicing, (song.chordEvery === 2 && !last ? 2 : last ? 1.5 : 1) * bar, 1, song.padCut ?? 1400), t, song.mixPad ?? 0.5, 0, 0.4); }
      const keys = L.keys, inst = song.keys || "epiano";
      if (keys) {
        const hits = last ? [[0, 16]] : { whole: [[0, 15]], pulse: [[0, 3], [4, 3], [8, 3], [12, 3]], off: [[2, 1.5], [6, 1.5], [10, 1.5], [14, 1.5]], comp: [[0, 5], [6, 2], [10, 5]], arp: null }[keys];
        if (hits) for (const [s, len] of hits) voicing.forEach((fr, j) => mix.add(inst === "piano" ? piano(fr, len * step) : epiano(fr, len * step), t + s * step + swingAt(s) + j * (inst === "piano" ? 0.012 : 0.004), (song.mixKeys ?? 0.35) * (s % 4 ? 0.8 : 1), j % 2 ? 0.2 : -0.2, 0.3));
      }
      // An arpeggio over the chord, an octave up.
      if (L.arp && !last) {
        const tones = [...c.tones, c.tones[0] + 12, ...c.tones.slice(1).map((x) => x + 12)];
        const every = L.arp === "slow" ? 2 : 1;
        for (let s = 0; s < 16; s += every) {
          const m = 72 + ((key + c.root) % 12) + tones[(s / every) % tones.length] - 12;
          const sig = song.arp === "bell" ? bell(hz(m + 12), 0.6) : pluck(r, hz(m), step * every * 1.6, 1);
          mix.add(sig, t + s * step + swingAt(s), (song.mixArp ?? 0.35) * (s % 4 ? 0.75 : 1), Math.sin(s) * 0.5, 0.35);
        }
      }
      // The melody: the motif's contour mapped onto this chord's tones.
      if ((L.lead || L.bells) && !last && motif.length) {
        const half = k % 2;
        const ct = [];
        for (let o = -1; o <= 2; o++) for (const x of c.tones) ct.push(72 + ((key + c.root) % 12) + x + 12 * o - 12);
        const centre = ct.findIndex((m) => m >= (song.leadCentre ?? 74));
        for (const n of motif.filter((n) => Math.floor(n.step / 16) === half)) {
          const s = n.step % 16, m = ct[Math.max(0, Math.min(ct.length - 1, centre + n.deg))];
          const sig = L.bells ? bell(hz(m + 12), 0.7) : lead(hz(m), n.len * step * 0.9, 1);
          mix.add(sig, t + s * step + swingAt(s), L.bells ? (song.mixBells ?? 0.3) : (song.mixLead ?? 0.3), 0.1, 0.35);
        }
      }
    }
    b0 += sec.bars;
  }
  const endBar = (bars - 1) * bar;
  mix.finish(length - 2.2, length);
  // The music map: every beat, every bar, every phrase (8 bars, and each new section), and how loud each half second is.
  const beats = [], downbeats = [];
  for (let i = 0; i < bars * 4; i++) { beats.push(i * beat); if (i % 4 === 0) downbeats.push(i * beat); }
  const half = SR / 2, values = [];
  for (let i = 0; i + 1 <= mix.L.length; i += half) {
    let s = 0, n = 0;
    for (let j = i; j < Math.min(i + half, mix.L.length); j++) { s += mix.L[j] ** 2 + mix.R[j] ** 2; n += 2; }
    values.push(Math.sqrt(s / n));
  }
  const sorted = [...values].sort((a, b) => a - b), top = sorted[Math.floor(sorted.length * 0.95)] || 1;
  const r2 = (x) => Math.round(x * 100) / 100;
  const map = { version: 1, duration: r2(length), tempo: song.bpm, beats: beats.map(r2), downbeats: downbeats.map(r2), phrases: [...new Set(phrases.map(r2))], loud: { step: 0.5, values: values.map((v) => r2(Math.min(1, v / top))) }, end: r2(endBar), exact: true };
  return { mix, map, length };
}

function wav(mix) {
  const n = mix.L.length, b = Buffer.alloc(44 + n * 4);
  b.write("RIFF", 0); b.writeUInt32LE(36 + n * 4, 4); b.write("WAVE", 8); b.write("fmt ", 12); b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20); b.writeUInt16LE(2, 22); b.writeUInt32LE(SR, 24); b.writeUInt32LE(SR * 4, 28); b.writeUInt16LE(4, 32); b.writeUInt16LE(16, 34);
  b.write("data", 36); b.writeUInt32LE(n * 4, 40);
  for (let i = 0; i < n; i++) { b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, mix.L[i])) * 32767), 44 + i * 4); b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, mix.R[i])) * 32767), 46 + i * 4); }
  return b;
}

// ---------- The tracks ----------
const S = (bars, layers) => ({ bars, layers });
export const SONGS = [
  { id: "long-light", title: "Long Light", moods: ["calm", "gentle", "reflective"], bpm: 72, seed: 11, keys: "piano",
    chords: ["Fmaj7", "Am7", "Dm7", "Bbmaj7"],
    sections: [S(4, { keys: "whole", pad: true }), S(8, { keys: "comp", pad: true }), S(8, { keys: "comp", pad: true, bass: "long", kick: "soft", bells: true }), S(8, { keys: "whole", pad: true, bass: "long", bells: true }), S(4, { keys: "whole", pad: true })] },
  { id: "coastline", title: "Coastline", moods: ["upbeat", "happy", "summer"], bpm: 116, seed: 23, keys: "epiano", arp: "pluck",
    chords: ["C", "G", "Am", "F"],
    sections: [S(4, { arp: "fast", pad: true }), S(8, { kick: "pop", hats: "eighths", bass: "pulse", keys: "off", arp: "fast" }), S(8, { kick: "four", snare: "back", hats: "sixteenths", bass: "pulse", pad: true, lead: true, clap: true }), S(8, { kick: "pop", snare: "back", hats: "eighths", bass: "bounce", keys: "off", arp: "fast" }), S(8, { kick: "four", snare: "back", hats: "sixteenths", openHat: true, bass: "pulse", pad: true, lead: true, arp: "fast", clap: true }), S(4, { pad: true, keys: "whole" })] },
  { id: "paper-maps", title: "Paper Maps", moods: ["nostalgic", "warm", "lo-fi"], bpm: 84, seed: 37, keys: "epiano", swing: 0.33, mixHat: 0.35, bassBright: 350,
    chords: ["Am7", "D7", "Gmaj7", "Em7"],
    sections: [S(4, { keys: "whole", pad: true }), S(8, { keys: "comp", kick: "lofi", snare: "lofi", hats: "eighths", bass: "walk" }), S(8, { keys: "comp", kick: "lofi", snare: "lofi", hats: "eighths", bass: "walk", lead: true }), S(8, { keys: "whole", pad: true, kick: "lofi", snare: "lofi", shaker: true, bass: "walk", lead: true }), S(4, { keys: "whole" })], leadCentre: 70, mixLead: 0.22 },
  { id: "small-feet", title: "Small Feet", moods: ["playful", "children", "bright"], bpm: 108, seed: 41, keys: "piano", arp: "bell",
    chords: ["G", "D", "Em", "C"],
    sections: [S(4, { bells: true }), S(8, { kick: "soft", shaker: true, bass: "bounce", keys: "pulse", bells: true }), S(8, { kick: "four", snare: "back", hats: "eighths", bass: "bounce", keys: "off", bells: true, arp: "slow" }), S(8, { kick: "soft", shaker: true, bass: "bounce", keys: "pulse", lead: true }), S(8, { kick: "four", snare: "back", hats: "eighths", bass: "bounce", keys: "off", bells: true, arp: "slow", clap: true }), S(4, { keys: "whole", bells: true })], mixKeys: 0.28 },
  { id: "night-ferry", title: "Night Ferry", moods: ["dreamy", "calm", "evening"], bpm: 80, seed: 53, arp: "pluck", padCut: 1100, chordEvery: 2,
    chords: ["Am7", "Fmaj7", "Cmaj7", "Gsus2"],
    sections: [S(8, { pad: true }), S(8, { pad: true, arp: "slow", bass: "long" }), S(8, { pad: true, arp: "fast", bass: "long", kick: "half", hats: "off", bells: true }), S(8, { pad: true, arp: "slow", bass: "long" }), S(4, { pad: true })], mixArp: 0.28, mixPad: 0.6 },
  { id: "big-sky", title: "Big Sky", moods: ["uplifting", "epic", "adventure"], bpm: 124, seed: 67, keys: "piano", arp: "pluck",
    chords: ["D", "A", "Bm", "G"],
    sections: [S(4, { keys: "pulse" }), S(8, { keys: "pulse", bass: "long", kick: "soft", pad: true }), S(8, { keys: "pulse", bass: "pulse", kick: "four", hats: "off", arp: "fast", pad: true }), S(8, { kick: "four", snare: "back", hats: "sixteenths", bass: "pulse", pad: true, lead: true, arp: "fast", clap: true }), S(8, { kick: "half", pad: true, keys: "whole", bells: true }), S(8, { kick: "four", snare: "back", hats: "sixteenths", openHat: true, bass: "pulse", pad: true, lead: true, arp: "fast", clap: true }), S(4, { pad: true, keys: "whole" })], mixLead: 0.28 },
];

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const keepWav = process.argv.includes("--wav");
  mkdirSync(OUT, { recursive: true });
  const index = [];
  for (const song of SONGS) {
    const { mix, map, length } = render(song);
    const w = join(tmpdir(), `${song.id}.wav`), m4a = join(OUT, `${song.id}.m4a`);
    writeFileSync(w, wav(mix));
    execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-i", w, "-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart", "-map_metadata", "-1", "-fflags", "+bitexact", "-flags:a", "+bitexact", m4a]);
    if (!keepWav) rmSync(w);
    const info = { format: "hawalius-track", id: song.id, title: song.title, artist: "Hawalius", duration: Math.round(length * 10) / 10, mime: "audio/mp4", file: `${song.id}.m4a`, source: "library", private: false, moods: song.moods, tempo: song.bpm, beats: `${song.id}.beats.json` };
    writeFileSync(join(OUT, `${song.id}.json`), JSON.stringify(info, null, 2) + "\n");
    writeFileSync(join(OUT, `${song.id}.beats.json`), JSON.stringify(map) + "\n");
    index.push(info);
    console.log(`${song.title}: ${length.toFixed(1)} s at ${song.bpm} bpm`);
  }
  writeFileSync(join(OUT, "index.json"), JSON.stringify({ format: "hawalius-music-library", tracks: index.map(({ id, title, artist, duration, moods, tempo }) => ({ id, title, artist, duration, moods, tempo })) }, null, 2) + "\n");
}
