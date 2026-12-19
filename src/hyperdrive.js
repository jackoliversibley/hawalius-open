// Hyperdrive, the globe's most extreme Space, and the spaceships Warp shares with it. Loaded with the globe
// (assets/globe.js), which draws it behind the world through window.TMHyperdrive.
//
// Each of the 17 systems is its own place: suns (one, two, three, a pulsar, a black hole or none), planets painted pixel by pixel as lit
// spheres (gas giants with bands and storms, cratered rock, oceans with cloud, lava, ice, desert; rings that cast and
// take shadows; moons), and in some of them stations, a gate, convoys, saucers, a fleet, an asteroid belt or a comet.
//
// Everything in a system has a depth, and the world really travels: it drifts a little while cruising, then on the jump it is carried
// past the planets and the sun, which grow and sweep off the screen, and it drops out of the jump into the next system
// with that system's planets rushing out to meet it. With Reduce motion on, one system simply fades into the next.
//
// The words sit in a bottom corner, clear of the world, and an arrival types itself out.
//
// On Your travels by year the loop stops running on its own clock and the tour drives it: hold() keeps the world cruising, and jump() takes it to the next system.
(function () {
  const root = typeof window !== "undefined" ? window : globalThis;
  const TAU = Math.PI * 2;
  const clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v);
  const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t); };
  const rng = (seed) => { let s = seed % 2147483647; if (s <= 0) s += 2147483646; return () => ((s = (s * 16807) % 2147483647) / 2147483647); };
  const rgb = (c, a = 1) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`;
  const lerp3 = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  const sheet = (w, h = w) => { const c = document.createElement("canvas"); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); return c; };

  // ---- The loop: cruise in a system, count down, jump.
  const HD = { cruise: 20000, count: 3300, jump: 2600 }, HD_CYCLE = HD.cruise + HD.count + HD.jump;
  // Where the loop is: the system, the phase and how far through it.
  function stateAt(t, at, n) {
    const k = Math.floor(t / HD_CYCLE), d = t - k * HD_CYCLE, i = (((at + k) % n) + n) % n;
    if (d < HD.cruise) return { i, phase: "cruise", p: d / HD.cruise, since: d, first: k === 0 };
    if (d < HD.cruise + HD.count) return { i, phase: "count", p: (d - HD.cruise) / HD.count };
    return { i, phase: "jump", p: (d - HD.cruise - HD.count) / HD.jump };
  }
  // How far the world has travelled through the system it is in (the depths below are in the same units). Arriving, it
  // comes in from far behind and brakes hard; cruising, it creeps; counting, it gathers way; jumping, it leaves.
  const ARRIVE = 2600, DRIFT = 0.05, GATHER = 0.2;
  function travel(s) {
    if (s.phase === "cruise") {
      const e = s.first ? 0 : Math.max(0, 1 - s.since / ARRIVE);
      return s.p * DRIFT - 12 * e * e * e;
    }
    if (s.phase === "count") return DRIFT + GATHER * s.p * s.p;
    return DRIFT + GATHER + 9 * Math.pow(s.p, 2.6);
  }

  // ---- The systems. Sizes are fractions of the screen's shorter side.
  const PAL = {
    jove: [[84, 52, 36], [150, 104, 70], [214, 176, 136], [246, 230, 206], [196, 142, 100], [120, 76, 52]],
    saffron: [[120, 78, 22], [198, 142, 44], [240, 200, 96], [252, 236, 176], [214, 160, 70], [150, 100, 34]],
    teal: [[14, 60, 74], [28, 112, 124], [90, 178, 176], [190, 232, 220], [52, 140, 150], [18, 78, 96]],
    azure: [[20, 40, 110], [40, 84, 180], [96, 150, 232], [190, 220, 255], [60, 110, 210], [26, 52, 140]],
    violet: [[44, 24, 80], [92, 56, 150], [156, 110, 210], [226, 200, 250], [120, 80, 180], [60, 34, 110]],
    pale: [[120, 170, 190], [170, 214, 226], [214, 240, 244], [244, 252, 252], [186, 226, 236], [140, 190, 208]],
    rock: [[38, 36, 38], [84, 80, 80], [132, 126, 122], [180, 174, 166], [214, 208, 198]],
    rust: [[52, 26, 18], [112, 58, 36], [164, 94, 56], [204, 140, 92], [228, 184, 140]],
    sand: [[112, 70, 38], [176, 122, 68], [216, 170, 106], [238, 206, 150], [250, 232, 196]],
    ice: [[132, 170, 204], [176, 208, 232], [214, 234, 246], [240, 248, 252], [255, 255, 255]],
    crust: [[14, 10, 12], [36, 24, 24], [62, 40, 36], [88, 60, 52]],
    land: [[196, 178, 128], [92, 132, 66], [52, 104, 54], [108, 100, 74], [150, 142, 130], [240, 240, 240]],
    moss: [[150, 170, 110], [70, 130, 80], [34, 96, 70], [84, 110, 84], [150, 150, 140], [240, 244, 240]],
  };
  // Each has its own sky too: sky is the colour of the
  // dark, band a galaxy's band across it, andromeda a great spiral galaxy, remnant the shell of a dead star, cluster a
  // knot of bright stars, haze a wash of colour; a sun can be a giant, have a dust disc, be a pulsar or a black hole.
  const SYSTEMS = [
    { name: "Amber Reach", note: "A quiet amber sun and a great deal of sand.", sky: [[20, 10, 4], [38, 20, 8]], neb: [[220, 140, 60], [150, 80, 40]], nebK: 1.2, haze: [200, 120, 50], suns: [{ col: [255, 196, 120], r: 0.05, disc: true }],
      planets: [{ type: "desert", pal: "sand", r: 0.2, hero: true, atmo: [240, 190, 140] }, { type: "gas", pal: "jove", r: 0.055, ring: true }, { type: "rock", pal: "rust", r: 0.03 }] },
    { name: "Vesper Drift", note: "Two suns here, so two sunsets a day.", sky: [[14, 4, 20], [6, 6, 26]], neb: [[220, 70, 150], [80, 90, 230]], band: { ang: -0.5, col: [255, 170, 210], w: 0.16, k: 0.9 }, suns: [{ col: [255, 170, 110], r: 0.052 }, { col: [170, 205, 255], r: 0.03 }],
      planets: [{ type: "desert", pal: "rust", r: 0.1, moons: 2, atmo: [255, 170, 130] }, { type: "ice", pal: "ice", r: 0.045 }, { type: "gas", pal: "violet", r: 0.17, hero: true, ring: true }] },
    { name: "Halcyon Gate", note: "Mind the gate. Traffic has right of way.", sky: [[2, 6, 20], [4, 14, 34]], neb: [[40, 150, 200], [60, 90, 220]], nebK: 0.6, suns: [{ col: [255, 240, 210], r: 0.04 }],
      planets: [{ type: "terran", pal: "land", r: 0.17, hero: true, moons: 1, atmo: [120, 180, 255] }, { type: "gas", pal: "teal", r: 0.05 }],
      ships: [{ kind: "gate", r: 0.085 }, { lane: ["shuttle", "shuttle", "freighter", "shuttle"], size: 0.022, every: 26000 }, { lane: ["explorer", "shuttle"], size: 0.016, every: 34000 }] },
    { name: "Cinder Veil", note: "A red giant, and volcano country. No parking.", sky: [[26, 4, 2], [12, 2, 6]], neb: [[230, 80, 40], [140, 40, 50]], nebK: 1.3, haze: [220, 60, 30], starK: 0.5, sun: "corner", suns: [{ col: [255, 96, 50], r: 0.26, giant: true }],
      planets: [{ type: "lava", pal: "crust", r: 0.15, hero: true, atmo: [255, 110, 60] }, { type: "lava", pal: "crust", r: 0.045, atmo: [255, 130, 70] }, { type: "rock", pal: "rock", r: 0.035 }] },
    { name: "Tidewater Nebula", note: "Water worlds, wall to wall. Bring a towel.", sky: [[2, 16, 20], [2, 10, 26]], neb: [[40, 210, 180], [40, 120, 210]], nebK: 2.2, haze: [30, 150, 150], suns: [{ col: [200, 226, 255], r: 0.035 }],
      planets: [{ type: "terran", pal: "moss", sea: 0.7, r: 0.19, hero: true, atmo: [110, 200, 255] }, { type: "terran", pal: "land", sea: 0.78, r: 0.065, ring: true, atmo: [120, 210, 240] }, { type: "ice", pal: "ice", r: 0.035 }] },
    { name: "Lumen Spire", note: "That lighthouse is a pulsar. Don't stare.", sky: [[4, 4, 18], [8, 4, 24]], neb: [[90, 110, 240], [150, 90, 220]], nebK: 0.5, remnant: true, suns: [{ col: [200, 225, 255], r: 0.016, kind: "pulsar" }],
      planets: [{ type: "ice", pal: "ice", r: 0.15, hero: true, atmo: [170, 210, 255] }, { type: "rock", pal: "rock", r: 0.04 }] },
    { name: "Orrin's Crossing", note: "Busy trade lane. Keep left.", sky: [[4, 8, 22], [20, 12, 8]], neb: [[60, 110, 220], [220, 150, 70]], band: { ang: 0.35, col: [255, 220, 170], w: 0.12, k: 0.7 }, suns: [{ col: [255, 226, 170], r: 0.04 }],
      planets: [{ type: "gas", pal: "teal", r: 0.15, hero: true, ring: true }, { type: "rock", pal: "rust", r: 0.04, moons: 1 }],
      ships: [{ kind: "station", r: 0.05 }, { lane: ["freighter", "freighter", "shuttle", "freighter", "freighter"], size: 0.024, every: 30000 }, { lane: ["shuttle", "explorer", "freighter"], size: 0.017, every: 24000, back: true }] },
    { name: "Saffron Deep", note: "The big yellow one has four moons. We counted.", sky: [[16, 12, 2], [8, 10, 4]], neb: [[220, 180, 60], [120, 140, 60]], haze: [150, 130, 40], suns: [{ col: [255, 242, 214], r: 0.03 }],
      planets: [{ type: "gas", pal: "saffron", r: 0.3, hero: true, ring: true, moons: 4 }, { type: "rock", pal: "rock", r: 0.03 }] },
    { name: "Glasswing Cluster", note: "A hundred suns in one sky.", sky: [[6, 8, 22], [14, 8, 22]], neb: [[130, 170, 240], [230, 150, 200]], nebK: 0.7, cluster: true, starK: 1.6, suns: [{ col: [190, 215, 255], r: 0.028 }],
      planets: [{ type: "gas", pal: "pale", r: 0.15, hero: true, ring: true }, { type: "ice", pal: "ice", r: 0.05, moons: 1 }] },
    { name: "Hollow Crown", note: "That is a black hole. Admire it from here.", sky: [[2, 1, 4], [6, 2, 10]], neb: [[110, 60, 180], [200, 110, 50]], nebK: 0.45, starK: 1.3, suns: [{ col: [255, 180, 100], r: 0.11, kind: "hole" }],
      planets: [{ type: "rock", pal: "rock", r: 0.12, hero: true }, { type: "lava", pal: "crust", r: 0.035, atmo: [255, 120, 70] }] },
    { name: "Marrow Belt", note: "Asteroid belt. The miners say hello.", sky: [[14, 10, 8], [6, 8, 14]], neb: [[180, 140, 100], [80, 100, 160]], nebK: 0.8, haze: [120, 90, 60], belt: true, suns: [{ col: [255, 206, 156], r: 0.036 }],
      planets: [{ type: "rock", pal: "rock", r: 0.15, hero: true }, { type: "rock", pal: "rust", r: 0.05 }],
      ships: [{ lane: ["shuttle", "freighter"], size: 0.02, every: 36000 }, { lane: ["shuttle"], size: 0.015, every: 28000, back: true }] },
    { name: "Nightjar Expanse", note: "No sun out here. Lights on, please.", sky: [[1, 1, 3], [5, 2, 12]], neb: [[140, 70, 220], [60, 60, 200]], nebK: 1.9, starK: 0.35, comet: true, dim: 0.55, suns: [],
      planets: [{ type: "gas", pal: "violet", r: 0.16, hero: true }, { type: "ice", pal: "ice", r: 0.06, atmo: [190, 170, 255] }] },
    { name: "Quiet Harbour", note: "A friendly port. The saucers are locals.", sky: [[2, 14, 12], [4, 10, 22]], neb: [[70, 190, 140], [60, 130, 220]], band: { ang: -0.2, col: [170, 255, 220], w: 0.1, k: 0.6 }, suns: [{ col: [255, 236, 190], r: 0.045 }],
      planets: [{ type: "terran", pal: "moss", r: 0.15, hero: true, moons: 2, atmo: [130, 220, 200] }, { type: "gas", pal: "jove", r: 0.06 }],
      ships: [{ kind: "station", r: 0.06 }, { lane: ["saucer", "saucer"], size: 0.02, every: 30000 }, { lane: ["explorer", "saucer", "shuttle"], size: 0.017, every: 22000, back: true }] },
    { name: "Ember Choir", note: "Three red suns, singing in a row.", sky: [[22, 4, 6], [10, 2, 14]], neb: [[240, 90, 70], [160, 60, 140]], nebK: 1.1, haze: [180, 40, 50], suns: [{ col: [255, 130, 90], r: 0.05 }, { col: [255, 176, 110], r: 0.032 }, { col: [255, 100, 110], r: 0.022 }],
      planets: [{ type: "rock", pal: "rust", r: 0.13, hero: true }, { type: "lava", pal: "crust", r: 0.06, atmo: [255, 120, 70] }] },
    { name: "Paleshore", note: "Cold and very pretty. Wrap up warm.", sky: [[8, 16, 28], [14, 20, 36]], neb: [[150, 210, 240], [190, 190, 250]], nebK: 1.1, haze: [120, 170, 210], suns: [{ col: [224, 236, 255], r: 0.02 }],
      planets: [{ type: "gas", pal: "pale", r: 0.2, hero: true, ring: true, moons: 1 }, { type: "ice", pal: "ice", r: 0.06, atmo: [190, 225, 255] }, { type: "ice", pal: "ice", r: 0.03 }] },
    { name: "Wren's Rest", note: "Small, green and cosy. Almost like home.", sky: [[3, 8, 16], [4, 12, 14]], neb: [[90, 200, 150], [90, 150, 230]], nebK: 0.4, band: { ang: 0.6, col: [220, 235, 255], w: 0.13, k: 1.6 }, suns: [{ col: [255, 244, 200], r: 0.04 }],
      planets: [{ type: "terran", pal: "land", r: 0.11, hero: true, moons: 1, atmo: [120, 180, 255] }, { type: "terran", pal: "moss", sea: 0.6, r: 0.075, atmo: [130, 210, 230] }, { type: "gas", pal: "azure", r: 0.045, ring: true }] },
    { name: "Starling Verge", note: "The edge of the map. That galaxy is the neighbours.", sky: [[1, 2, 6], [3, 3, 10]], neb: [[80, 110, 220], [150, 100, 210]], nebK: 0.35, starK: 0.6, andromeda: true, sun: "left", suns: [{ col: [190, 212, 255], r: 0.03 }],
      planets: [{ type: "gas", pal: "azure", r: 0.14, hero: true, heroAt: "br", moons: 2 }, { type: "rock", pal: "rock", r: 0.035 }],
      ships: [{ lane: ["shuttle", "cruiser", "shuttle", "shuttle"], size: 0.024, every: 40000, fleet: true }, { lane: ["shuttle", "shuttle"], size: 0.016, every: 26000, back: true }] },
  ];

  // ---- Noise, for the planets' surfaces and the nebulae: smooth value noise in 3D and a few octaves of it.
  function noise3(seed) {
    const r = rng(seed), p = new Uint8Array(512), g = new Float32Array(256);
    for (let i = 0; i < 256; i++) { p[i] = i; g[i] = r(); }
    for (let i = 255; i > 0; i--) { const j = Math.floor(r() * (i + 1)), t = p[i]; p[i] = p[j]; p[j] = t; }
    for (let i = 0; i < 256; i++) p[i + 256] = p[i];
    const n = (x, y, z) => {
      const X = Math.floor(x), Y = Math.floor(y), Z = Math.floor(z), fx = x - X, fy = y - Y, fz = z - Z;
      const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy), w = fz * fz * (3 - 2 * fz);
      const xi = X & 255, yi = Y & 255, zi = Z & 255, a = p[xi] + yi, b = p[xi + 1] + yi;
      const aa = p[a] + zi, ab = p[a + 1] + zi, ba = p[b] + zi, bb = p[b + 1] + zi;
      const x00 = g[p[aa]] + (g[p[ba]] - g[p[aa]]) * u, x10 = g[p[ab]] + (g[p[bb]] - g[p[ab]]) * u;
      const x01 = g[p[aa + 1]] + (g[p[ba + 1]] - g[p[aa + 1]]) * u, x11 = g[p[ab + 1]] + (g[p[bb + 1]] - g[p[ab + 1]]) * u;
      const y0 = x00 + (x10 - x00) * v, y1 = x01 + (x11 - x01) * v;
      return y0 + (y1 - y0) * w;
    };
    // Octaves, stretched back out to fill 0 to 1 (summed value noise bunches round the middle).
    const fbm = (x, y, z, oct) => {
      let s = 0, a = 0.5, f = 1, tot = 0;
      for (let o = 0; o < oct; o++) { s += a * n(x * f, y * f, z * f); tot += a; a *= 0.5; f *= 2.03; }
      return clamp((s / tot - 0.5) * 1.9 + 0.5);
    };
    return { n, fbm };
  }
  const C = [0, 0, 0]; // the colour a ramp last gave
  function ramp(pal, t) {
    const k = clamp(t) * (pal.length - 1), i = Math.min(pal.length - 2, Math.floor(k)), f = k - i, a = pal[i], b = pal[i + 1];
    C[0] = a[0] + (b[0] - a[0]) * f; C[1] = a[1] + (b[1] - a[1]) * f; C[2] = a[2] + (b[2] - a[2]) * f;
  }

  // ---- A planet, painted once as a lit sphere. sp: { type, pal, seed, tilt, obliq, light [x, y, z] (y down, z towards
  // you), atmo, ring { in, out, col }, sea, dim, lumpy }. Gives the picture, its half-width and the planet's radius in it.
  function renderPlanet(sp, rpx) {
    const { n, fbm } = noise3(sp.seed), r = rng(sp.seed + 5), pal = PAL[sp.pal] || PAL.rock;
    const ring = sp.ring, ext = ring ? ring.out * 1.02 : 1.18, half = Math.ceil(rpx * ext) + 2, size = half * 2;
    const c = sheet(size), x2 = c.getContext("2d"), img = x2.createImageData(size, size), D = img.data;
    // From how you see it to the planet's own frame: a roll, then the pole tipped towards you.
    const ct = Math.cos(sp.tilt), st = Math.sin(sp.tilt), co = Math.cos(sp.obliq), so = Math.sin(sp.obliq);
    const ll = Math.hypot(sp.light[0], sp.light[1], sp.light[2]) || 1, lx = sp.light[0] / ll, ly = sp.light[1] / ll, lz = sp.light[2] / ll;
    const Lx = ct * lx + st * ly, Ly1 = -st * lx + ct * ly, Ly = co * Ly1 - so * lz, Lz = so * Ly1 + co * lz;
    const hl = Math.hypot(lx, ly, lz + 1) || 1, hx = lx / hl, hy = ly / hl, hz = (lz + 1) / hl;
    const atmo = sp.atmo || (sp.type === "gas" ? pal[3] : null), atmoK = atmo ? (sp.type === "gas" ? 0.5 : sp.type === "terran" ? 1 : 0.7) : 0;
    const dim = sp.dim || 1, sea = sp.sea || 0.52, ox = r() * 40, oy = r() * 40, oz = r() * 40;
    const bands = 3 + r() * 4, turb = 0.5 + r() * 0.9;
    const storm = sp.type === "gas" ? { y: (r() - 0.5) * 0.9, a: r() * TAU, s: 0.1 + r() * 0.12 } : null;
    const craters = sp.type === "rock" ? Array.from({ length: sp.lumpy ? 5 : 26 }, () => {
      const a = r() * TAU, y = r() * 2 - 1, q = Math.sqrt(1 - y * y);
      return [Math.cos(a) * q, y, Math.sin(a) * q, 0.05 + r() * r() * 0.22];
    }) : [];
    // The ring's brightness from its inner edge to its outer one: bands and gaps.
    let prof = null;
    if (ring) {
      prof = new Float32Array(256);
      for (let i = 0; i < 256; i++) {
        const t = i / 255, edge = smooth(0, 0.05, t) * smooth(1, 0.94, t);
        const gap = n(i * 0.045 + 9, 3.3, 1.1) < 0.3 ? 0.12 : 1, fine = 0.55 + 0.45 * n(i * 0.31, 7.7, 2.2);
        prof[i] = edge * gap * fine * (0.35 + 0.65 * n(i * 0.02, 1.5, 6.6));
      }
    }
    const ringLit = 0.5 + 0.5 * Math.abs(Ly), rc = ring ? ring.col : null;
    for (let j = 0; j < size; j++) {
      for (let i = 0; i < size; i++) {
        let u = (i - half + 0.5) / rpx, v = (j - half + 0.5) / rpx;
        if (sp.lumpy) { const a = Math.atan2(v, u), k = 0.66 + 0.34 * fbm(Math.cos(a) * 1.3 + ox, Math.sin(a) * 1.3 + oy, oz, 3); u /= k; v /= k; }
        const d2 = u * u + v * v, dist = Math.sqrt(d2);
        let R = 0, G = 0, B = 0, A = 0, nz = 0;
        if (d2 < 1) {
          nz = Math.sqrt(1 - d2);
          const x1 = ct * u + st * v, y1 = -st * u + ct * v, px = x1, py = co * y1 - so * nz, pz = so * y1 + co * nz;
          const ndl = u * lx + v * ly + nz * lz;
          let er = 0, eg = 0, eb = 0, spec = 0, bump = 0;
          if (sp.type === "gas") {
            const w = fbm(px * 2.2 + ox, py * 2.2 + oy, pz * 2.2 + oz, 4);
            // Bands of uneven width down the planet, their edges curling a little.
            const band = fbm(ox, py * bands + (w - 0.5) * turb, oz, 4);
            const streak = fbm(px * 2.6 + ox, py * 22 + oy, pz * 2.6 + oz, 4);
            ramp(pal, band * 0.8 + streak * 0.24 - 0.02);
            // A storm: an oval a shade away from its band.
            const sx = Math.cos(storm.a) * Math.sqrt(1 - storm.y * storm.y), sz = Math.sin(storm.a) * Math.sqrt(1 - storm.y * storm.y);
            const sd = Math.hypot((px - sx) * 0.5, (py - storm.y) * 1.25, (pz - sz) * 0.5) / storm.s;
            if (sd < 1) { const k = smooth(1, 0.35, sd) * 0.75, swirl = 0.8 + 0.4 * n(px * 14 + sd * 6, py * 14, pz * 14); C[0] += (pal[1][0] * swirl * 1.25 - C[0]) * k; C[1] += (pal[1][1] * swirl * 1.05 - C[1]) * k; C[2] += (pal[1][2] * swirl - C[2]) * k; }
            const limb = 0.5 + 0.5 * Math.sqrt(nz); C[0] *= limb; C[1] *= limb; C[2] *= limb;
          } else if (sp.type === "terran") {
            const h = fbm(px * 1.8 + ox, py * 1.8 + oy, pz * 1.8 + oz, 6), lat = Math.abs(py);
            if (h < sea) {
              const t = Math.pow(h / sea, 3); C[0] = 8 + 34 * t; C[1] = 30 + 96 * t; C[2] = 84 + 104 * t;
              spec = Math.pow(Math.max(0, u * hx + v * hy + nz * hz), 60) * 0.9;
            } else {
              ramp(pal, Math.pow((h - sea) / (1 - sea), 0.8) * 0.9 + (lat - 0.4) * 0.12);
              bump = (h - fbm((px + Lx * 0.03) * 1.8 + ox, (py + Ly * 0.03) * 1.8 + oy, (pz + Lz * 0.03) * 1.8 + oz, 6)) * 9;
            }
            if (lat > 0.82 - n(px * 5 + ox, py * 5, pz * 5 + oz) * 0.14) { C[0] = 238; C[1] = 244; C[2] = 250; spec = 0; }
            const cl = fbm(px * 2.6 + oz, py * 3.6 + ox, pz * 2.6 + oy, 5), ca = smooth(0.56, 0.78, cl) * 0.92;
            C[0] += (250 - C[0]) * ca; C[1] += (250 - C[1]) * ca; C[2] += (252 - C[2]) * ca; spec *= 1 - ca;
          } else if (sp.type === "lava") {
            const h = fbm(px * 2.3 + ox, py * 2.3 + oy, pz * 2.3 + oz, 5);
            ramp(pal, h);
            const ridge = 1 - Math.abs(2 * fbm(px * 3.1 + oy, py * 3.1 + oz, pz * 3.1 + ox, 5) - 1), glow = smooth(0.9, 0.995, ridge) * (0.5 + 0.5 * smooth(0.7, 0.3, h)) + smooth(0.22, 0.02, h) * 0.5;
            er = 255 * Math.min(1, glow * 1.3); eg = (40 + 150 * glow) * glow; eb = 20 * glow * glow;
            bump = (h - fbm((px + Lx * 0.03) * 2.3 + ox, (py + Ly * 0.03) * 2.3 + oy, (pz + Lz * 0.03) * 2.3 + oz, 5)) * 8;
          } else if (sp.type === "ice") {
            const h = fbm(px * 2 + ox, py * 2 + oy, pz * 2 + oz, 5);
            ramp(pal, 0.25 + h * 0.75);
            const ridge = 1 - Math.abs(2 * fbm(px * 4.2 + oz, py * 4.2 + ox, pz * 4.2 + oy, 4) - 1), crack = smooth(0.9, 0.99, ridge) * 0.6;
            C[0] += (70 - C[0]) * crack; C[1] += (120 - C[1]) * crack; C[2] += (170 - C[2]) * crack;
            spec = Math.pow(Math.max(0, u * hx + v * hy + nz * hz), 24) * 0.25;
          } else if (sp.type === "desert") {
            const h = fbm(px * 1.6 + ox, py * 4.4 + oy, pz * 1.6 + oz, 6);
            ramp(pal, h);
            const ridge = 1 - Math.abs(2 * fbm(px * 2.4 + oz, py * 2.4 + ox, pz * 2.4 + oy, 5) - 1), canyon = smooth(0.88, 0.99, ridge) * 0.55;
            C[0] *= 1 - canyon; C[1] *= 1 - canyon * 1.1; C[2] *= 1 - canyon * 1.1;
            { const cap = smooth(0.9, 0.97, Math.abs(py) + n(px * 4 + ox, py * 4, pz * 4) * 0.06) * 0.8; C[0] += (244 - C[0]) * cap; C[1] += (236 - C[1]) * cap; C[2] += (226 - C[2]) * cap; }
            bump = (h - fbm((px + Lx * 0.03) * 1.6 + ox, (py + Ly * 0.03) * 4.4 + oy, (pz + Lz * 0.03) * 1.6 + oz, 6)) * 5;
          } else {
            let h = fbm(px * 2.4 + ox, py * 2.4 + oy, pz * 2.4 + oz, 6), h2 = fbm((px + Lx * 0.03) * 2.4 + ox, (py + Ly * 0.03) * 2.4 + oy, (pz + Lz * 0.03) * 2.4 + oz, 6);
            bump = (h - h2) * 10;
            for (const cr of craters) {
              const f = Math.hypot(px - cr[0], py - cr[1], pz - cr[2]) / cr[3];
              if (f < 1.3) {
                if (f < 0.82) h -= 0.16 * (1 - f * 0.5); else h += 0.12 * (1 - Math.abs(f - 1) / 0.3);
                // The crater's wall facing the light is bright, the one facing away is dark.
                const toward = ((px - cr[0]) * Lx + (py - cr[1]) * Ly + (pz - cr[2]) * Lz) / cr[3];
                bump += (f < 0.82 ? -toward : toward) * smooth(1.3, 0.7, f) * smooth(0.2, 0.7, f) * 0.5;
              }
            }
            ramp(pal, h);
          }
          let lit = Math.pow(clamp(ndl + 0.04), 0.8) * dim;
          lit *= clamp(1 + bump, 0.35, 1.7);
          // The ring's shadow across the planet.
          if (ring && Ly !== 0) {
            const t = -py / Ly;
            if (t > 0) { const q = Math.hypot(px + t * Lx, pz + t * Lz); if (q > ring.in && q < ring.out) lit *= 1 - 0.7 * prof[Math.floor(((q - ring.in) / (ring.out - ring.in)) * 255)]; }
          }
          const amb = 0.02;
          R = C[0] * (amb + lit) + er + 255 * spec * lit; G = C[1] * (amb + lit) + eg + 255 * spec * lit; B = C[2] * (amb + lit) + eb + 235 * spec * lit;
          if (atmo) { const k = Math.pow(1 - nz, 3) * atmoK * clamp(ndl * 1.4 + 0.3) * dim * 1.1; R += atmo[0] * k; G += atmo[1] * k; B += atmo[2] * k; }
          A = clamp((1 - dist) * rpx + 0.5);
        }
        // The air's glow past the edge, brightest on the sunward side (and all round when the sun is behind it).
        if (atmo && A < 1 && dist >= 1 - 1 / rpx && dist < 1.16) {
          const t = clamp(1 - (dist - 1) / 0.16), k = t * t * t * atmoK * 0.6 * dim * clamp(((u * lx + v * ly) / (dist || 1)) * 0.9 + 0.35 + Math.max(0, -lz) * 0.5);
          const a2 = k * (1 - A), o = A + a2;
          if (o > 0) { R = (R * A + atmo[0] * a2) / o; G = (G * A + atmo[1] * a2) / o; B = (B * A + atmo[2] * a2) / o; A = o; }
        }
        if (ring && so !== 0) {
          // Where this pixel's line of sight crosses the ring's plane.
          const z = (co * (ct * v - st * u)) / so, q = Math.sqrt(u * u + v * v + z * z);
          if (q > ring.in && q < ring.out && (d2 >= 1 || z > nz)) {
            let a2 = prof[Math.floor(((q - ring.in) / (ring.out - ring.in)) * 255)] * 0.92, k = ringLit * dim * (0.75 + 0.25 * n(q * 60, 2.2, 8.8));
            const s = u * lx + v * ly + z * lz;
            if (s < 0 && q * q - s * s < 1) k *= 0.1; // in the planet's shadow
            const o = a2 + A * (1 - a2);
            if (o > 0) { R = (rc[0] * k * a2 + R * A * (1 - a2)) / o; G = (rc[1] * k * a2 + G * A * (1 - a2)) / o; B = (rc[2] * k * a2 + B * A * (1 - a2)) / o; A = o; }
          }
        }
        const o = (j * size + i) * 4;
        D[o] = R > 255 ? 255 : R; D[o + 1] = G > 255 ? 255 : G; D[o + 2] = B > 255 ? 255 : B; D[o + 3] = A * 255;
      }
    }
    x2.putImageData(img, 0, 0);
    return { c, half, rpx };
  }

  // ---- A sun: glare, corona, rays and a hot disc. Drawn adding light.
  function renderSun(col, rpx, seed, o = {}) {
    const R = rpx * (o.giant ? 2.2 : 6), c = sheet(R * 2), x = c.getContext("2d"), r = rng(seed);
    x.translate(R, R); x.globalCompositeOperation = "lighter";
    if (o.giant) {
      // A red giant: a huge, cooler disc you can look at, mottled, darker at the edge, in a deep glow.
      const glow = x.createRadialGradient(0, 0, rpx * 0.9, 0, 0, R);
      glow.addColorStop(0, rgb(col, 0.55)); glow.addColorStop(0.35, rgb(col, 0.16)); glow.addColorStop(1, rgb(col, 0));
      x.fillStyle = glow; x.fillRect(-R, -R, R * 2, R * 2);
      x.globalCompositeOperation = "source-over";
      const disc = x.createRadialGradient(-rpx * 0.15, rpx * 0.1, 0, 0, 0, rpx);
      disc.addColorStop(0, rgb(lerp3(col, [255, 240, 200], 0.6))); disc.addColorStop(0.55, rgb(lerp3(col, [255, 200, 120], 0.25))); disc.addColorStop(0.92, rgb(lerp3(col, [120, 10, 0], 0.45))); disc.addColorStop(1, rgb(lerp3(col, [120, 10, 0], 0.6), 0));
      x.fillStyle = disc; x.beginPath(); x.arc(0, 0, rpx, 0, TAU); x.fill();
      x.save(); x.beginPath(); x.arc(0, 0, rpx * 0.985, 0, TAU); x.clip();
      for (let k = 0; k < 520; k++) {
        const a = r() * TAU, d = Math.sqrt(r()) * rpx, s = rpx * (0.02 + r() * r() * 0.12), dark = r() < 0.5, g = x.createRadialGradient(Math.cos(a) * d, Math.sin(a) * d, 0, Math.cos(a) * d, Math.sin(a) * d, s);
        g.addColorStop(0, dark ? "rgba(90,10,0,0.22)" : "rgba(255,230,170,0.2)"); g.addColorStop(1, dark ? "rgba(90,10,0,0)" : "rgba(255,230,170,0)");
        x.fillStyle = g; x.fillRect(Math.cos(a) * d - s, Math.sin(a) * d - s, s * 2, s * 2);
      }
      x.restore();
      return { c, half: R, rpx };
    }
    if (o.disc) {
      // A disc of dust round a young sun, tipped over, with dark lanes swept clear in it.
      x.save(); x.rotate(-0.3); x.scale(1, 0.26);
      const g = x.createRadialGradient(0, 0, rpx * 1.2, 0, 0, R * 0.98);
      for (let k = 0; k <= 24; k++) { const t = k / 24, lane = k === 7 || k === 8 || k === 14 ? 0.12 : 1; g.addColorStop(t, rgb(lerp3([255, 235, 200], col, t), (1 - t) * 0.5 * lane * smooth(0, 0.1, t))); }
      x.fillStyle = g; x.beginPath(); x.arc(0, 0, R * 0.98, 0, TAU); x.fill(); x.restore();
    }
    const glare = x.createRadialGradient(0, 0, 0, 0, 0, R);
    glare.addColorStop(0, rgb(col, 0.55)); glare.addColorStop(0.16, rgb(col, 0.16)); glare.addColorStop(0.45, rgb(col, 0.045)); glare.addColorStop(1, rgb(col, 0));
    x.fillStyle = glare; x.fillRect(-R, -R, R * 2, R * 2);
    x.lineCap = "round";
    for (let k = 0; k < 90; k++) {
      const a = r() * TAU, len = rpx * (1.5 + r() * r() * 3.4), g = x.createLinearGradient(Math.cos(a) * rpx * 0.8, Math.sin(a) * rpx * 0.8, Math.cos(a) * len, Math.sin(a) * len);
      g.addColorStop(0, rgb(col, 0.1 + r() * 0.16)); g.addColorStop(1, rgb(col, 0));
      x.strokeStyle = g; x.lineWidth = rpx * (0.03 + r() * 0.09);
      x.beginPath(); x.moveTo(Math.cos(a) * rpx * 0.8, Math.sin(a) * rpx * 0.8); x.lineTo(Math.cos(a) * len, Math.sin(a) * len); x.stroke();
    }
    // Four long thin spikes, as through a lens.
    const a0 = 0.3 + r() * 0.5;
    for (let k = 0; k < 4; k++) {
      const a = a0 + (k * TAU) / 4, len = R * (k % 2 ? 0.7 : 0.96), g = x.createLinearGradient(0, 0, Math.cos(a) * len, Math.sin(a) * len);
      g.addColorStop(0, "rgba(255,255,255,0.55)"); g.addColorStop(0.3, rgb(col, 0.22)); g.addColorStop(1, rgb(col, 0));
      x.strokeStyle = g; x.lineWidth = Math.max(1, rpx * 0.05);
      x.beginPath(); x.moveTo(0, 0); x.lineTo(Math.cos(a) * len, Math.sin(a) * len); x.stroke();
    }
    const corona = x.createRadialGradient(0, 0, rpx * 0.85, 0, 0, rpx * 2.1);
    corona.addColorStop(0, rgb(col, 0.6)); corona.addColorStop(1, rgb(col, 0));
    x.fillStyle = corona; x.beginPath(); x.arc(0, 0, rpx * 2.1, 0, TAU); x.fill();
    x.globalCompositeOperation = "source-over";
    const disc = x.createRadialGradient(0, 0, 0, 0, 0, rpx * 1.06);
    disc.addColorStop(0, "#FFFFFF"); disc.addColorStop(0.5, rgb(lerp3(col, [255, 255, 255], 0.75))); disc.addColorStop(0.9, rgb(lerp3(col, [255, 255, 255], 0.2))); disc.addColorStop(1, rgb(col, 0));
    x.fillStyle = disc; x.beginPath(); x.arc(0, 0, rpx * 1.06, 0, TAU); x.fill();
    return { c, half: R, rpx };
  }
  // A black hole: its shadow, the thin ring of light round it, and the glowing disc, whose far side is bent up over the top.
  function renderHole(col, rpx) {
    const R = rpx * 6, c = sheet(R * 2), x = c.getContext("2d"), flat = 0.2, hot = lerp3(col, [255, 255, 255], 0.7);
    x.translate(R, R); x.rotate(-0.22);
    const disc = (from, to) => {
      x.save(); x.beginPath(); x.rect(-R, from, R * 2, to - from); x.clip(); x.scale(1, flat);
      const g = x.createRadialGradient(0, 0, rpx * 1.7, 0, 0, rpx * 5.4);
      g.addColorStop(0, rgb(hot, 0)); g.addColorStop(0.06, rgb(hot, 0.95)); g.addColorStop(0.3, rgb(col, 0.8)); g.addColorStop(0.7, rgb(lerp3(col, [140, 40, 20], 0.6), 0.35)); g.addColorStop(1, rgb(col, 0));
      x.fillStyle = g; x.beginPath(); x.arc(0, 0, rpx * 5.4, 0, TAU); x.fill();
      // The side turning towards you is brighter than the side turning away.
      const side = x.createLinearGradient(-rpx * 5, 0, rpx * 5, 0);
      side.addColorStop(0, "rgba(255,255,255,0.3)"); side.addColorStop(0.5, "rgba(255,255,255,0)"); side.addColorStop(1, "rgba(0,0,0,0.5)");
      x.globalCompositeOperation = "source-atop"; x.fillStyle = side; x.fillRect(-R, -R / flat, R * 2, (R * 2) / flat);
      x.restore();
    };
    x.globalCompositeOperation = "lighter";
    const halo = x.createRadialGradient(0, 0, rpx, 0, 0, R);
    halo.addColorStop(0, rgb(col, 0.22)); halo.addColorStop(1, rgb(col, 0));
    x.fillStyle = halo; x.fillRect(-R, -R, R * 2, R * 2);
    x.globalCompositeOperation = "source-over";
    disc(-R, 0);
    // The far side of the disc, bent over the top (and, fainter, under the bottom).
    for (const [from, to, a] of [[Math.PI, TAU, 0.9], [0, Math.PI, 0.4]]) {
      const g = x.createRadialGradient(0, 0, rpx * 1.5, 0, 0, rpx * 2.5);
      g.addColorStop(0, rgb(hot, a)); g.addColorStop(0.4, rgb(col, a * 0.7)); g.addColorStop(1, rgb(col, 0));
      x.fillStyle = g; x.beginPath(); x.arc(0, 0, rpx * 2.5, from, to); x.arc(0, 0, rpx * 1.5, to, from, true); x.fill();
    }
    x.fillStyle = "#000"; x.beginPath(); x.arc(0, 0, rpx * 1.5, 0, TAU); x.fill();
    x.strokeStyle = rgb(hot, 0.95); x.lineWidth = Math.max(1, rpx * 0.07); x.beginPath(); x.arc(0, 0, rpx * 1.53, 0, TAU); x.stroke();
    disc(0, R);
    return { c, half: R, rpx };
  }

  // ---- Spaceships. Each is drawn from
  // the side, nose to the right, about two units long, then turned to its heading; one heading left is mirrored, not
  // flown upside down. Kinds: shuttle, freighter, explorer, saucer, cruiser.
  function flame(x, at, y, len, w, tint, now, seed) {
    const f = 0.82 + 0.18 * Math.sin(now * 0.03 + seed * 7) * Math.sin(now * 0.017 + seed), L = len * f;
    const g = x.createLinearGradient(at, 0, at - L, 0);
    g.addColorStop(0, "rgba(255,255,255,0.95)"); g.addColorStop(0.12, `rgba(${tint},0.9)`); g.addColorStop(1, `rgba(${tint},0)`);
    x.fillStyle = g; x.beginPath(); x.moveTo(at, y - w); x.quadraticCurveTo(at - L * 0.5, y - w * 0.7, at - L, y); x.quadraticCurveTo(at - L * 0.5, y + w * 0.7, at, y + w); x.closePath(); x.fill();
  }
  const steel = (x, y0, y1, a = "#F3F5F9", b = "#B9C0CC", c = "#59616F") => { const g = x.createLinearGradient(0, y0, 0, y1); g.addColorStop(0, a); g.addColorStop(0.5, b); g.addColorStop(1, c); return g; };
  const SHIPS = {
    shuttle(x, tint, now, seed) {
      flame(x, -0.98, 0.02, 1.5, 0.13, tint, now, seed);
      x.fillStyle = "#3A404C"; x.fillRect(-1.04, -0.13, 0.14, 0.3); // engine bell
      // The far wing, the body, the heat shield under it, the tail fin, the near wing.
      x.fillStyle = "#6C7482"; x.beginPath(); x.moveTo(0.2, -0.05); x.lineTo(-0.5, -0.2); x.lineTo(-0.82, -0.2); x.lineTo(-0.6, -0.02); x.closePath(); x.fill();
      x.fillStyle = steel(x, -0.28, 0.22); x.beginPath(); x.moveTo(1.06, 0.05); x.quadraticCurveTo(0.82, -0.2, 0.32, -0.26); x.lineTo(-0.7, -0.26); x.lineTo(-0.93, -0.17); x.lineTo(-0.93, 0.15); x.lineTo(-0.6, 0.21); x.lineTo(0.5, 0.21); x.quadraticCurveTo(0.92, 0.19, 1.06, 0.05); x.fill();
      x.fillStyle = "#252A34"; x.beginPath(); x.moveTo(1.06, 0.05); x.quadraticCurveTo(0.92, 0.19, 0.5, 0.21); x.lineTo(-0.6, 0.21); x.lineTo(-0.93, 0.15); x.lineTo(-0.93, 0.1); x.lineTo(0.5, 0.12); x.quadraticCurveTo(0.9, 0.11, 1.06, 0.05); x.fill();
      x.fillStyle = steel(x, -0.74, -0.24, "#E9EDF3", "#C3CAD6", "#8D96A6"); x.beginPath(); x.moveTo(-0.3, -0.26); x.lineTo(-0.78, -0.74); x.lineTo(-0.99, -0.74); x.lineTo(-0.88, -0.26); x.closePath(); x.fill();
      x.fillStyle = `rgb(${tint})`; x.beginPath(); x.moveTo(-0.72, -0.68); x.lineTo(-0.78, -0.74); x.lineTo(-0.99, -0.74); x.lineTo(-0.975, -0.68); x.closePath(); x.fill();
      x.fillStyle = steel(x, 0.06, 0.46, "#DDE2EA", "#A3ACBB", "#6F7887"); x.beginPath(); x.moveTo(0.28, 0.08); x.lineTo(-0.52, 0.46); x.lineTo(-0.9, 0.46); x.lineTo(-0.72, 0.1); x.closePath(); x.fill();
      // Cockpit glass, a stripe and three windows.
      const glass = x.createLinearGradient(0.5, -0.2, 0.9, 0); glass.addColorStop(0, "#0D1B2E"); glass.addColorStop(1, `rgb(${tint})`);
      x.fillStyle = glass; x.beginPath(); x.moveTo(0.5, -0.2); x.quadraticCurveTo(0.78, -0.15, 0.93, -0.03); x.lineTo(0.58, -0.06); x.closePath(); x.fill();
      x.fillStyle = `rgb(${tint})`; x.fillRect(-0.7, -0.02, 1.1, 0.035);
      x.fillStyle = "#16202E"; for (let k = 0; k < 3; k++) { x.beginPath(); x.arc(-0.35 + k * 0.26, -0.12, 0.04, 0, TAU); x.fill(); }
    },
    freighter(x, tint, now, seed) {
      flame(x, -1.5, -0.16, 1.3, 0.1, tint, now, seed); flame(x, -1.5, 0.16, 1.3, 0.1, tint, now, seed + 3);
      x.fillStyle = "#5B6370"; x.fillRect(-1.1, -0.06, 2.05, 0.12); // the spine the boxes hang on
      x.fillStyle = steel(x, -0.38, 0.36, "#8A93A2", "#5C6472", "#343A46"); x.beginPath(); x.moveTo(-1.08, -0.38); x.lineTo(-1.42, -0.3); x.lineTo(-1.5, -0.24); x.lineTo(-1.5, 0.26); x.lineTo(-1.42, 0.32); x.lineTo(-1.08, 0.36); x.closePath(); x.fill();
      x.fillStyle = "#20252E"; x.fillRect(-1.56, -0.25, 0.08, 0.18); x.fillRect(-1.56, 0.07, 0.08, 0.18);
      const boxes = ["#C4553C", "#3E78A8", "#D6A23F", "#648A6C", "#8B5E9B"];
      for (let k = 0; k < 4; k++) {
        const bx = -1.02 + k * 0.47, col = boxes[(k + Math.floor(seed * 5)) % boxes.length];
        x.fillStyle = col; x.fillRect(bx, -0.33, 0.42, 0.64);
        x.fillStyle = "rgba(255,255,255,0.22)"; x.fillRect(bx, -0.33, 0.42, 0.07);
        x.fillStyle = "rgba(0,0,0,0.32)"; x.fillRect(bx, 0.17, 0.42, 0.14);
        x.fillStyle = "rgba(0,0,0,0.18)"; for (let q = 1; q < 5; q++) x.fillRect(bx + q * 0.084, -0.26, 0.016, 0.43);
      }
      // The bridge at the front, with a lit window band.
      x.fillStyle = steel(x, -0.34, 0.2, "#EEF1F6", "#B5BCC9", "#5E6673"); x.beginPath(); x.moveTo(0.9, -0.3); x.lineTo(1.22, -0.34); x.quadraticCurveTo(1.46, -0.22, 1.5, 0); x.lineTo(1.44, 0.14); x.lineTo(0.9, 0.2); x.closePath(); x.fill();
      x.fillStyle = "#FFE9B8"; x.beginPath(); x.moveTo(1.12, -0.24); x.lineTo(1.26, -0.25); x.quadraticCurveTo(1.38, -0.18, 1.42, -0.08); x.lineTo(1.12, -0.1); x.closePath(); x.fill();
      x.fillStyle = Math.sin(now * 0.004 + seed * 9) > 0.3 ? "#FF5A4D" : "#5A1F1B"; x.beginPath(); x.arc(-1.3, -0.4, 0.045, 0, TAU); x.fill();
    },
    // A survey ship: a boxy crew pod on a girder, a solar panel either side, a dish and two small engines.
    explorer(x, tint, now, seed) {
      flame(x, -0.97, -0.11, 1.0, 0.06, "255,180,90", now, seed); flame(x, -0.97, 0.11, 1.0, 0.06, "255,180,90", now, seed + 2);
      // The panels, on their struts, behind the girder.
      for (const sgn of [-1, 1]) {
        x.fillStyle = "#8D96A5"; x.fillRect(-0.08, sgn > 0 ? 0.05 : -0.24, 0.05, 0.19);
        const g = x.createLinearGradient(-0.5, 0, 0.4, 0); g.addColorStop(0, "#1D3F7A"); g.addColorStop(0.5, "#3F78C8"); g.addColorStop(1, "#1D3F7A");
        x.fillStyle = g; x.fillRect(-0.5, sgn > 0 ? 0.24 : -0.74, 0.9, 0.5);
        x.strokeStyle = "rgba(255,255,255,0.35)"; x.lineWidth = 0.014;
        for (let q = 1; q < 6; q++) { x.beginPath(); x.moveTo(-0.5 + q * 0.15, sgn > 0 ? 0.24 : -0.74); x.lineTo(-0.5 + q * 0.15, sgn > 0 ? 0.74 : -0.24); x.stroke(); }
        x.beginPath(); x.moveTo(-0.5, sgn * 0.49); x.lineTo(0.4, sgn * 0.49); x.stroke();
      }
      // The girder, cross-braced, with a gold-foil tank on it.
      x.fillStyle = "#6F7887"; x.fillRect(-0.74, -0.07, 1.26, 0.14);
      x.strokeStyle = "#C9CFD9"; x.lineWidth = 0.018; x.beginPath();
      for (let q = 0; q < 7; q++) { const gx = -0.72 + q * 0.17; x.moveTo(gx, -0.07); x.lineTo(gx + 0.17, 0.07); x.moveTo(gx, 0.07); x.lineTo(gx + 0.17, -0.07); }
      x.stroke();
      x.fillStyle = steel(x, -0.15, 0.15, "#F3D58A", "#D6A23F", "#8A6420"); x.fillRect(0.12, -0.15, 0.3, 0.3);
      x.fillStyle = steel(x, -0.22, 0.22, "#8A93A2", "#5C6472", "#343A46"); x.fillRect(-0.94, -0.22, 0.24, 0.44);
      x.fillStyle = "#20252E"; x.fillRect(-1.0, -0.17, 0.07, 0.12); x.fillRect(-1.0, 0.05, 0.07, 0.12);
      // The crew pod, flat-faced, with a lit window band.
      x.fillStyle = steel(x, -0.24, 0.24); x.beginPath(); x.moveTo(0.5, -0.24); x.lineTo(0.86, -0.24); x.lineTo(1.06, -0.07); x.lineTo(1.06, 0.1); x.lineTo(0.86, 0.24); x.lineTo(0.5, 0.24); x.closePath(); x.fill();
      x.fillStyle = `rgb(${tint})`; x.beginPath(); x.moveTo(0.72, -0.13); x.lineTo(0.88, -0.13); x.lineTo(0.99, -0.04); x.lineTo(0.72, -0.04); x.closePath(); x.fill();
      x.fillStyle = "#D8503F"; x.fillRect(0.54, 0.1, 0.22, 0.05);
      // A dish on a stalk at the back, turned to look home.
      x.strokeStyle = "#AEB6C4"; x.lineWidth = 0.03; x.beginPath(); x.moveTo(-0.62, -0.07); x.lineTo(-0.7, -0.3); x.stroke();
      x.save(); x.translate(-0.72, -0.36); x.rotate(-0.7); x.fillStyle = "#E6EAF0"; x.beginPath(); x.ellipse(0, 0, 0.2, 0.07, 0, 0, Math.PI); x.fill(); x.fillStyle = "#8D96A5"; x.fillRect(-0.01, -0.1, 0.02, 0.1); x.restore();
      x.fillStyle = Math.sin(now * 0.004 + seed * 9) > 0.3 ? "#FF5A4D" : "#5A1F1B"; x.beginPath(); x.arc(-0.82, -0.26, 0.035, 0, TAU); x.fill();
    },
    saucer(x, tint, now, seed) {
      // The glow under it, the dome, the disc and a ring of lights chasing round the rim.
      const beam = x.createLinearGradient(0, 0.1, 0, 1.1); beam.addColorStop(0, `rgba(${tint},0.3)`); beam.addColorStop(1, `rgba(${tint},0)`);
      x.fillStyle = beam; x.beginPath(); x.moveTo(-0.3, 0.14); x.lineTo(-0.62, 1.1); x.lineTo(0.62, 1.1); x.lineTo(0.3, 0.14); x.closePath(); x.fill();
      const dome = x.createLinearGradient(0, -0.52, 0, -0.05); dome.addColorStop(0, "rgba(230,250,255,0.95)"); dome.addColorStop(1, `rgba(${tint},0.75)`);
      x.fillStyle = dome; x.beginPath(); x.ellipse(0, -0.08, 0.42, 0.44, 0, Math.PI, TAU); x.fill();
      x.fillStyle = "rgba(255,255,255,0.7)"; x.beginPath(); x.ellipse(-0.14, -0.3, 0.1, 0.05, -0.5, 0, TAU); x.fill();
      x.fillStyle = "#3C4350"; x.beginPath(); x.ellipse(0, 0.1, 0.56, 0.17, 0, 0, TAU); x.fill();
      x.fillStyle = steel(x, -0.24, 0.24, "#F4F6FA", "#AEB6C4", "#4D5562"); x.beginPath(); x.ellipse(0, 0, 1.05, 0.24, 0, 0, TAU); x.fill();
      x.fillStyle = "rgba(255,255,255,0.5)"; x.beginPath(); x.ellipse(0, -0.07, 0.86, 0.1, 0, Math.PI, TAU); x.fill();
      for (let k = 0; k < 7; k++) {
        const a = Math.PI * (0.08 + (k / 6) * 0.84), on = (Math.floor(now * 0.006 + seed * 9) + k) % 3 === 0;
        x.fillStyle = on ? "#FFF3C4" : `rgba(${tint},0.85)`; x.beginPath(); x.arc(Math.cos(a) * 0.9, 0.04 + Math.sin(a) * 0.16, on ? 0.055 : 0.04, 0, TAU); x.fill();
      }
      x.fillStyle = `rgba(${tint},0.9)`; x.beginPath(); x.ellipse(0, 0.2, 0.26, 0.06, 0, 0, TAU); x.fill();
    },
    cruiser(x, tint, now, seed) {
      for (const y of [-0.12, 0.08, 0.26]) flame(x, -2.02, y, 1.6, 0.085, tint, now, seed + y * 9);
      x.fillStyle = "#4A515E"; x.beginPath(); x.moveTo(0.4, 0.3); x.lineTo(-0.5, 0.62); x.lineTo(-1.1, 0.62); x.lineTo(-1.3, 0.36); x.closePath(); x.fill(); // keel
      x.fillStyle = steel(x, -0.66, -0.26, "#D9DEE6", "#A4ACBA", "#6D7584"); x.beginPath(); x.moveTo(-0.45, -0.28); x.lineTo(-0.62, -0.5); x.lineTo(-0.8, -0.5); x.lineTo(-0.86, -0.68); x.lineTo(-1.14, -0.68); x.lineTo(-1.2, -0.5); x.lineTo(-1.42, -0.5); x.lineTo(-1.5, -0.28); x.closePath(); x.fill();
      x.strokeStyle = "#AEB6C4"; x.lineWidth = 0.025; x.beginPath(); x.moveTo(-1.0, -0.68); x.lineTo(-1.0, -0.98); x.stroke();
      x.fillStyle = steel(x, -0.32, 0.44, "#E6EAF0", "#9BA4B3", "#434A57"); x.beginPath(); x.moveTo(2.25, 0.06); x.lineTo(0.9, -0.2); x.lineTo(-1.6, -0.3); x.lineTo(-2.02, -0.2); x.lineTo(-2.02, 0.34); x.lineTo(-1.2, 0.44); x.lineTo(1.0, 0.3); x.closePath(); x.fill();
      x.fillStyle = "rgba(0,0,0,0.22)"; x.beginPath(); x.moveTo(2.25, 0.06); x.lineTo(1.0, 0.3); x.lineTo(-1.2, 0.44); x.lineTo(-2.02, 0.34); x.lineTo(-2.02, 0.2); x.lineTo(1.0, 0.14); x.closePath(); x.fill();
      x.fillStyle = "#23282F"; x.fillRect(-2.08, -0.19, 0.08, 0.52);
      // Two rows of lit windows, a hangar glowing amidships and a light on the tower.
      const r = rng(Math.floor(seed * 1000) + 3);
      for (let k = 0; k < 30; k++) { const wx = -1.7 + k * 0.105; if (r() < 0.75) { x.fillStyle = r() < 0.8 ? "#FFE6A8" : "#BFE6FF"; x.fillRect(wx, -0.12 + (wx + 1.7) * 0.022, 0.05, 0.035); } if (r() < 0.6 && wx < 1) { x.fillStyle = "#FFE6A8"; x.fillRect(wx, 0.02 + (wx + 1.7) * 0.012, 0.05, 0.03); } }
      x.fillStyle = `rgba(${tint},0.95)`; x.fillRect(-0.3, 0.17, 0.5, 0.08);
      x.fillStyle = "#FFE6A8"; x.fillRect(-1.1, -0.62, 0.2, 0.04);
      x.fillStyle = Math.sin(now * 0.005 + seed * 4) > 0.2 ? "#FF5A4D" : "#5A1F1B"; x.beginPath(); x.arc(-1.0, -1.0, 0.04, 0, TAU); x.fill();
    },
  };
  const SHIP_LEN = { shuttle: 1, freighter: 1.5, explorer: 1, saucer: 1, cruiser: 2.2 };
  // One ship at x, y heading ang, with size its unit in pixels (a shuttle is two units long).
  function drawShip(ctx, kind, x, y, ang, size, tint, alpha, now, seed = 0.5) {
    if (size < 0.5) return;
    ctx.save(); ctx.translate(x, y);
    if (Math.cos(ang) >= 0) ctx.rotate(ang); else { ctx.scale(-1, 1); ctx.rotate(Math.PI - ang); }
    if (kind === "saucer") ctx.rotate(-0.5 * Math.sin(Math.cos(ang) >= 0 ? ang : Math.PI - ang) + Math.sin(now * 0.0016 + seed * 20) * 0.08);
    ctx.scale(size, size); ctx.globalAlpha *= alpha;
    (SHIPS[kind] || SHIPS.shuttle)(ctx, tint, now, seed);
    ctx.restore();
  }
  // A wheel of a space station, turning: the far half of the ring, spokes, hub and solar panels, then the near half.
  function drawStation(ctx, x, y, size, tint, alpha, now) {
    ctx.save(); ctx.translate(x, y); ctx.rotate(-0.35); ctx.scale(size, size); ctx.globalAlpha *= alpha;
    const turn = now * 0.00025, ry = 0.36;
    const ringHalf = (from, to) => {
      ctx.strokeStyle = "#596170"; ctx.lineWidth = 0.2; ctx.beginPath(); ctx.ellipse(0, 0, 1, ry, 0, from, to); ctx.stroke();
      ctx.strokeStyle = "#D5DAE2"; ctx.lineWidth = 0.13; ctx.beginPath(); ctx.ellipse(0, -0.02, 1, ry, 0, from, to); ctx.stroke();
      for (let k = 0; k < 28; k++) {
        const a = turn + (k / 28) * TAU, m = ((a % TAU) + TAU) % TAU;
        if (m < from || m > to) continue;
        ctx.fillStyle = k % 7 === 0 ? `rgb(${tint})` : "#FFE6A8"; ctx.fillRect(Math.cos(a) * 1 - 0.025, Math.sin(a) * ry - 0.04, 0.05, 0.04);
      }
    };
    ringHalf(Math.PI, TAU);
    ctx.strokeStyle = "#8D96A5"; ctx.lineWidth = 0.05;
    for (let k = 0; k < 4; k++) { const a = turn + (k * TAU) / 4; ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(Math.cos(a), Math.sin(a) * ry); ctx.stroke(); }
    // The mast through the hub, with a solar panel at each end.
    ctx.fillStyle = "#8D96A5"; ctx.fillRect(-0.03, -1.05, 0.06, 2.1);
    for (const s of [-1, 1]) {
      const g = ctx.createLinearGradient(-0.4, 0, 0.4, 0); g.addColorStop(0, "#1D3F7A"); g.addColorStop(0.5, "#3F78C8"); g.addColorStop(1, "#1D3F7A");
      ctx.fillStyle = g; ctx.fillRect(-0.4, s * 0.86 - 0.17, 0.8, 0.34);
      ctx.strokeStyle = "rgba(255,255,255,0.35)"; ctx.lineWidth = 0.012;
      for (let q = 1; q < 6; q++) { ctx.beginPath(); ctx.moveTo(-0.4 + q * 0.133, s * 0.86 - 0.17); ctx.lineTo(-0.4 + q * 0.133, s * 0.86 + 0.17); ctx.stroke(); }
    }
    const hub = ctx.createRadialGradient(-0.06, -0.08, 0.02, 0, 0, 0.26); hub.addColorStop(0, "#FFFFFF"); hub.addColorStop(1, "#6B7483");
    ctx.fillStyle = hub; ctx.beginPath(); ctx.arc(0, 0, 0.24, 0, TAU); ctx.fill();
    ctx.fillStyle = `rgb(${tint})`; ctx.beginPath(); ctx.arc(0, 0, 0.08, 0, TAU); ctx.fill();
    ringHalf(0, Math.PI);
    ctx.restore();
  }
  // A jump gate: a great ring of machinery with a sheet of light across it and lamps running round it.
  function drawGate(ctx, x, y, size, tint, alpha, now) {
    ctx.save(); ctx.translate(x, y); ctx.rotate(0.25); ctx.scale(size * 0.62, size); ctx.globalAlpha *= alpha;
    const film = ctx.createRadialGradient(0, 0, 0, 0, 0, 0.92), pulse = 0.5 + 0.5 * Math.sin(now * 0.0016);
    film.addColorStop(0, `rgba(${tint},${0.1 + 0.08 * pulse})`); film.addColorStop(0.7, `rgba(${tint},${0.2 + 0.1 * pulse})`); film.addColorStop(1, `rgba(${tint},0.55)`);
    ctx.fillStyle = film; ctx.beginPath(); ctx.arc(0, 0, 0.92, 0, TAU); ctx.fill();
    ctx.strokeStyle = "#454C59"; ctx.lineWidth = 0.2; ctx.beginPath(); ctx.arc(0, 0, 1, 0, TAU); ctx.stroke();
    ctx.strokeStyle = "#C9CFD9"; ctx.lineWidth = 0.1; ctx.beginPath(); ctx.arc(-0.02, -0.02, 1, 0, TAU); ctx.stroke();
    for (let k = 0; k < 12; k++) {
      const a = (k / 12) * TAU, on = (Math.floor(now * 0.004) + k) % 4 === 0;
      ctx.save(); ctx.rotate(a); ctx.fillStyle = "#5C6472"; ctx.fillRect(0.9, -0.09, 0.24, 0.18);
      ctx.fillStyle = on ? "#FFFFFF" : `rgba(${tint},0.9)`; ctx.fillRect(0.96, -0.035, 0.1, 0.07); ctx.restore();
    }
    ctx.restore();
  }

  // ---- One system, laid out for this size of screen: a backdrop painted once, and things at their depths.
  function buildScene(i, W, H, dpr) {
    const def = SYSTEMS[i], r = rng(1000 + i * 7919), m = Math.min(W, H), cx = W / 2, cy = H / 2 + 20, roomy = W >= 1000;
    const sc = { i, W, H, things: [], pending: [], bg: null, def };
    // The sun sits top right or down the left, and the biggest planet in a corner on the right; the bottom left is kept
    // clear for the words.
    const sunTop = def.sun ? def.sun !== "left" : r() < 0.6;
    const sunAt = def.sun === "corner" ? [W - m * 0.07, m * 0.04] : sunTop ? [(0.76 + r() * 0.14) * W, (0.16 + r() * 0.2) * H] : [(0.05 + r() * 0.07) * W, (0.6 + r() * 0.1) * H];
    const taken = [];
    const free = (x, y, rad) => Math.hypot(x - cx, y - cy) > m * 0.45 + rad + 8 && taken.every((t) => Math.hypot(x - t[0], y - t[1]) > rad + t[2] + m * 0.03)
      && !(x < Math.min(W * 0.6, 480) + rad && y > H - 170 - rad) && !(roomy && x < 380 + rad && y < 540 + rad && y > 60);
    const spot = (rad) => {
      for (let k = 0; k < 240; k++) { const x = (0.03 + r() * 0.94) * W, y = (0.07 + r() * 0.87) * H; if (free(x, y, rad)) return [x, y]; }
      const a = r() * TAU; return [cx + Math.cos(a) * (m * 0.5 + rad), cy + Math.sin(a) * (m * 0.5 + rad) * 0.9];
    };
    const add = (t) => { t.ox = t.x - cx; t.oy = t.y - cy; sc.things.push(t); return t; };
    const later = (t, make) => sc.pending.push(() => { t.art = make(); });
    if (def.suns.length) {
      const main = def.suns[0], group = add({ kind: "suns", x: sunAt[0], y: sunAt[1], z: 3.6, suns: [] });
      taken.push([sunAt[0], sunAt[1], main.r * m * (main.giant ? 1.2 : 2.4)]);
      def.suns.forEach((s, k) => {
        const one = { def: s, r: s.r * m, kind: s.kind || "sun" };
        group.suns.push(one);
        later(one, () => (s.kind === "hole" ? renderHole(s.col, Math.max(6, one.r * 0.5)) : renderSun(s.col, Math.max(6, one.r), 77 + i * 13 + k, s)));
      });
    }
    const planets = def.planets.map((p) => ({ ...p })).sort((a, b) => (b.hero ? 1 : 0) - (a.hero ? 1 : 0));
    for (const p of planets) {
      const rad = p.r * m;
      let x, y;
      if (p.hero) {
        // Tucked into its corner, part of it off the screen, and pushed out if it would crowd the world.
        [x, y] = (p.heroAt ? p.heroAt === "br" : sunTop) ? [(0.86 + r() * 0.1) * W, (0.8 + r() * 0.12) * H] : [(0.86 + r() * 0.1) * W, (0.1 + r() * 0.14) * H];
        const d = Math.hypot(x - cx, y - cy), need = m * 0.47 + rad;
        if (d < need) { x = cx + ((x - cx) / d) * need; y = cy + ((y - cy) / d) * need; }
      } else [x, y] = spot(rad);
      taken.push([x, y, rad * (p.ring ? 2 : 1)]);
      const toSun = def.suns.length ? [sunAt[0] - x, sunAt[1] - y] : [0.7, -0.7], tl = Math.hypot(toSun[0], toSun[1]) || 1;
      const spec = { type: p.type, pal: p.pal, seed: 31 + i * 101 + sc.things.length * 17, tilt: (r() - 0.5) * 0.9, obliq: 0.16 + r() * 0.34, light: [toSun[0] / tl, toSun[1] / tl, -0.45 + r() * 0.9], atmo: p.atmo, sea: p.sea, dim: def.dim };
      if (p.ring) spec.ring = { in: 1.3 + r() * 0.25, out: 2 + r() * 0.45, col: lerp3((PAL[p.pal] || PAL.rock)[3], [235, 225, 205], 0.5) };
      const t = add({ kind: "planet", x, y, z: p.hero ? 0.75 + r() * 0.35 : 0.9 + r() * 1.3, r: rad, spec, moons: [] });
      later(t, () => renderPlanet(spec, clamp(rad * dpr * 1.2, 10, 280)));
      for (let k = 0; k < (p.moons || 0); k++) {
        const mr = rad * (0.06 + r() * 0.09), moon = { r: mr, orbit: rad * (1.5 + k * 0.55 + r() * 0.3) * (p.ring ? 1.7 : 1), flat: 0.18 + r() * 0.2, lean: spec.tilt + (r() - 0.5) * 0.3, phase: r() * TAU, period: 50000 + r() * 70000 };
        t.moons.push(moon);
        const ms = { type: "rock", pal: r() < 0.5 ? "rock" : "rust", seed: spec.seed + 200 + k, tilt: r(), obliq: 0.3, light: spec.light, dim: def.dim };
        later(moon, () => renderPlanet(ms, clamp(mr * dpr * 1.3, 4, 40)));
      }
    }
    for (const s of def.ships || []) {
      if (s.kind) { const rad = s.r * m, [x, y] = spot(rad * 1.2); taken.push([x, y, rad * 1.2]); add({ kind: s.kind, x, y, z: 0.8 + r() * 0.6, r: rad, tint: s.kind === "gate" ? "120,220,255" : "130,220,255" }); continue; }
      // A lane across the sky: ships in line astern (or a fleet round its flagship), in from one side and out of the other.
      const left = !s.back, y0 = (0.1 + r() * 0.8) * H, y1 = (0.1 + r() * 0.8) * H, phase = r();
      s.lane.forEach((kind, k) => {
        const big = s.size * m * (kind === "cruiser" ? 1.5 : 0.85 + r() * 0.3), gap = s.fleet ? 0.035 : 0.06 + r() * 0.02;
        add({ kind: "ship", ship: kind, x: cx, y: cy, z: 0.6 + r() * 0.5, size: big, a: [left ? -0.12 : 1.12, y0 / H], b: [left ? 1.12 : -0.12, y1 / H], every: s.every, phase: phase + k * gap * (s.fleet ? 0.6 : 1),
          off: s.fleet && kind !== "cruiser" ? (k % 2 ? 1 : -1) * big * (2.4 + k * 0.5) : (r() - 0.5) * big * 1.2, tint: r() < 0.3 ? "255,170,120" : "130,220,255", seed: r() });
      });
    }
    if (def.belt) {
      // A belt of tumbling rocks right across the sky, some near and some far.
      const rocks = Array.from({ length: 5 }, (_, k) => { const o = {}; later(o, () => renderPlanet({ type: "rock", pal: k % 2 ? "rust" : "rock", seed: 900 + k * 37, tilt: k, obliq: 0.3, light: [sunAt[0] - cx, sunAt[1] - cy, 0.3], lumpy: true }, 26 * dpr)); return o; });
      for (let k = 0; k < 90; k++) {
        const f = r(), spread = (r() + r() + r() - 1.5) * 0.11;
        add({ kind: "rock", x: (-0.08 + f * 1.16) * W, y: (0.86 - f * 0.62 + spread) * H, z: 0.35 + r() * 1.6, r: m * (0.004 + r() * r() * 0.022), rock: rocks[k % 5], spin: (r() - 0.5) * 0.0004, turn: r() * TAU });
      }
    }
    if (def.comet) { const [x, y] = spot(m * 0.08); add({ kind: "comet", x, y, z: 1.4, r: m * 0.012, ang: -0.5 - r() * 0.6 }); }
    sc.things.sort((a, b) => b.z - a.z);
    sc.pending.push(() => { sc.bg = backdrop(def, i, W, H, sunAt); });
    sc.pending.reverse(); // the backdrop first, then the rest as there is time
    return sc;
  }
  // The far sky of a system: wisps of nebula in its two colours, dust, stars, and for some a galaxy or a cluster.
  function backdrop(def, i, W, H, sunAt) {
    const c = sheet(W, H), x = c.getContext("2d"), r = rng(500 + i * 331), { fbm } = noise3(40 + i * 7), m = Math.min(W, H), u = m / 900;
    const sky = def.sky || [[2, 4, 11], [5, 9, 22]], bg = x.createLinearGradient(0, 0, W, H);
    bg.addColorStop(0, rgb(sky[0])); bg.addColorStop(1, rgb(sky[1]));
    x.fillStyle = bg; x.fillRect(0, 0, W, H);
    if (def.haze) {
      // A wash of the system's colour, deepest towards its sun.
      const g = x.createRadialGradient(sunAt[0], sunAt[1], 0, sunAt[0], sunAt[1], Math.max(W, H) * 1.1);
      g.addColorStop(0, rgb(def.haze, 0.3)); g.addColorStop(0.5, rgb(def.haze, 0.1)); g.addColorStop(1, rgb(def.haze, 0.02));
      x.fillStyle = g; x.fillRect(0, 0, W, H);
    }
    const nw = 320, nh = Math.max(40, Math.round((nw * H) / W)), small = sheet(nw, nh), sx = small.getContext("2d"), img = sx.createImageData(nw, nh), D = img.data;
    const [c1, c2] = def.neb, K = def.nebK === undefined ? 1 : def.nebK, ox = r() * 50, oy = r() * 50, asp = H / W;
    // A galaxy's band across the sky: like our Milky Way, but each at its own slant and in its own light.
    const band = def.band, bs = band ? Math.sin(band.ang) : 0, bc = band ? Math.cos(band.ang) : 1, bo = band ? 0.5 * asp + (r() - 0.5) * 0.1 * asp : 0;
    const bandAt = (fx, fy) => ((fx - 0.5) * bs - (fy * asp - bo) * bc) / band.w;
    for (let j = 0; j < nh; j++) for (let k = 0; k < nw; k++) {
      const px = (k / nw) * 3.2 + ox, py = (j / nh) * 3.2 * asp + oy;
      const warp = fbm(px * 0.9, py * 0.9, 3.3, 3) * 1.6, cloud = fbm(px + warp, py + warp * 0.7, 1.1, 5), mixv = fbm(px * 0.7 + 9, py * 0.7, 5.5, 3), dust = fbm(px * 1.7 + 4, py * 1.7 + warp, 8.8, 4);
      const wisp = 1 - Math.abs(2 * fbm(px * 1.3 + warp, py * 1.3, 2.2, 4) - 1);
      let a = clamp((smooth(0.42, 0.9, cloud) * 0.75 + smooth(0.8, 1, wisp) * cloud * 0.5) * (1 - smooth(0.55, 0.85, dust) * 0.8) * K * 0.62);
      const hot = smooth(0.75, 1, cloud) * 0.5, o = (j * nw + k) * 4;
      let R = c1[0] + (c2[0] - c1[0]) * mixv + (255 - c1[0]) * hot, G = c1[1] + (c2[1] - c1[1]) * mixv + (255 - c1[1]) * hot, B = c1[2] + (c2[2] - c1[2]) * mixv + (255 - c1[2]) * hot;
      if (band) {
        const q = bandAt(k / nw, j / nh), lane = 1 - Math.abs(2 * fbm(px * 2.2 + 3, py * 2.2, 6.1, 4) - 1);
        // Bright either side of a ragged dark lane of dust down its middle.
        const glow = Math.exp(-q * q) * (0.45 + 0.55 * fbm(px * 2.6, py * 2.6, 9.4, 4)) * (1 - smooth(0.45, 0, Math.abs(q + (dust - 0.5) * 0.9)) * smooth(0.5, 0.85, lane) * 0.9) * band.k * 0.6;
        const t = glow / (glow + a + 0.0001);
        R += (band.col[0] - R) * t; G += (band.col[1] - G) * t; B += (band.col[2] - B) * t; a = clamp(a + glow);
      }
      D[o] = R; D[o + 1] = G; D[o + 2] = B; D[o + 3] = a * 255;
    }
    sx.putImageData(img, 0, 0);
    x.imageSmoothingQuality = "high"; x.drawImage(small, 0, 0, W, H);
    x.globalCompositeOperation = "lighter";
    const starK = def.starK || 1;
    if (band) for (let k = 0; k < 2600; k++) {
      // The band's own stars, thick along it.
      const fx = r(), fy = r(), q = bandAt(fx, fy);
      if (r() > Math.exp(-q * q * 0.8)) continue;
      x.fillStyle = rgb(lerp3(band.col, [255, 255, 255], r()), 0.15 + r() * 0.5); x.fillRect(fx * W, fy * H, 0.9, 0.9);
    }
    if (def.andromeda) {
      // A great spiral galaxy filling a quarter of the sky, tipped over, with dust lanes and two small companions.
      const gx = W * 0.84, gy = H * 0.25, gr = m * 0.56, flat = 0.36;
      x.save(); x.translate(gx, gy); x.rotate(-0.62); x.scale(1, flat);
      const haze = x.createRadialGradient(0, 0, 0, 0, 0, gr); haze.addColorStop(0, "rgba(225,220,255,0.5)"); haze.addColorStop(0.3, "rgba(180,190,255,0.24)"); haze.addColorStop(0.7, "rgba(150,170,255,0.08)"); haze.addColorStop(1, "rgba(150,170,255,0)");
      x.fillStyle = haze; x.beginPath(); x.arc(0, 0, gr, 0, TAU); x.fill();
      const n = Math.round(26000 * Math.min(1.5, u * u + 0.3));
      for (let k = 0; k < n; k++) {
        // Most of its stars lie along two loose arms; the rest fill the disc between them, thinning outwards.
        const loose = r() < 0.4, t = loose ? Math.pow(r(), 1.5) : Math.pow(r(), 1.15), arm = Math.floor(r() * 2) * Math.PI;
        const a = loose ? r() * TAU : arm + t * 4.4 + (r() + r() + r() - 1.5) * (0.5 + t * 0.35), d = (0.06 + t * 0.94) * gr * (1 + (r() - 0.5) * 0.2), knot = !loose && r() < 0.03;
        x.fillStyle = knot ? `rgba(255,150,190,${0.35 + r() * 0.4})` : rgb(lerp3([255, 232, 200], [165, 195, 255], clamp(t * 1.3)), (0.08 + r() * 0.3) * (loose ? 0.7 : 1) * (1 - t * 0.4));
        const s = knot ? 2 : 0.7 + r() * 0.9; x.fillRect(Math.cos(a) * d, Math.sin(a) * d, s, s / flat);
      }
      x.globalCompositeOperation = "source-over";
      for (let k = 0; k < n / 18; k++) {
        const t = Math.pow(r(), 1.2) * 0.75, arm = Math.floor(r() * 2) * Math.PI, a = arm + t * 4.4 - 0.5 + (r() - 0.5) * 0.3, d = (0.1 + t * 0.9) * gr, s = (2 + r() * 5) * u;
        x.fillStyle = "rgba(4,4,12,0.06)"; x.fillRect(Math.cos(a) * d, Math.sin(a) * d, s, s / flat);
      }
      x.globalCompositeOperation = "lighter";
      const core = x.createRadialGradient(0, 0, 0, 0, 0, gr * 0.3); core.addColorStop(0, "rgba(255,246,226,1)"); core.addColorStop(0.2, "rgba(255,226,180,0.6)"); core.addColorStop(1, "rgba(255,220,170,0)");
      x.fillStyle = core; x.beginPath(); x.arc(0, 0, gr * 0.3, 0, TAU); x.fill();
      x.restore();
      for (const [fx, fy, rad, rot] of [[-0.52, 0.5, 0.055, 0.4], [0.3, -0.62, 0.035, -0.3]]) {
        x.save(); x.translate(gx + fx * gr, gy + fy * gr); x.rotate(rot); x.scale(1, 0.6);
        const g = x.createRadialGradient(0, 0, 0, 0, 0, gr * rad); g.addColorStop(0, "rgba(255,240,215,0.75)"); g.addColorStop(0.3, "rgba(220,220,255,0.22)"); g.addColorStop(1, "rgba(200,210,255,0)");
        x.fillStyle = g; x.beginPath(); x.arc(0, 0, gr * rad, 0, TAU); x.fill(); x.restore();
      }
    }
    if (def.remnant) {
      // What a dead star threw off: a ragged shell of glowing threads round the pulsar it left.
      const rr = m * 0.3, g = x.createRadialGradient(sunAt[0], sunAt[1], rr * 0.5, sunAt[0], sunAt[1], rr * 1.15);
      g.addColorStop(0, "rgba(80,120,255,0.05)"); g.addColorStop(0.75, "rgba(255,90,110,0.13)"); g.addColorStop(1, "rgba(255,90,110,0)");
      x.fillStyle = g; x.fillRect(0, 0, W, H); x.lineCap = "round";
      const cols = [[255, 90, 100], [90, 235, 220], [255, 170, 110], [190, 210, 255]];
      for (let k = 0; k < 800; k++) {
        const a = r() * TAU, lump = fbm(Math.cos(a) * 1.6 + 5, Math.sin(a) * 1.6 + 5, 0.5, 3), d = rr * (0.5 + lump * 0.65) * (0.7 + r() * r() * 0.4), len = 0.12 + r() * 0.5;
        x.strokeStyle = rgb(cols[Math.floor(r() * r() * 4)], 0.03 + r() * 0.13); x.lineWidth = (0.5 + r() * 1.6) * u;
        x.beginPath(); x.ellipse(sunAt[0], sunAt[1], d, d * (0.9 + r() * 0.14), r() * 0.4, a, a + len); x.stroke();
      }
    }
    for (let k = 0; k < 1100 * starK; k++) {
      const a = 0.15 + r() * r() * 0.85, s = r() < 0.07 ? 1.7 : r() < 0.4 ? 1.1 : 0.8, hue = r();
      x.fillStyle = hue < 0.14 ? `rgba(255,214,180,${a})` : hue > 0.84 ? `rgba(180,205,255,${a})` : `rgba(255,255,255,${a})`;
      x.fillRect(r() * W, r() * H, s, s);
    }
    // A few bright stars with a soft glow, and a whole knot of them in a cluster.
    const bright = (bx, by, rad, col) => {
      const g = x.createRadialGradient(bx, by, 0, bx, by, rad * 6); g.addColorStop(0, rgb(col, 0.9)); g.addColorStop(0.12, rgb(col, 0.3)); g.addColorStop(1, rgb(col, 0));
      x.fillStyle = g; x.fillRect(bx - rad * 6, by - rad * 6, rad * 12, rad * 12);
      x.strokeStyle = rgb(col, 0.35); x.lineWidth = 0.7; x.beginPath(); x.moveTo(bx - rad * 7, by); x.lineTo(bx + rad * 7, by); x.moveTo(bx, by - rad * 7); x.lineTo(bx, by + rad * 7); x.stroke();
      x.fillStyle = "#fff"; x.beginPath(); x.arc(bx, by, rad * 0.55, 0, TAU); x.fill();
    };
    const tints = [[255, 255, 255], [190, 212, 255], [255, 226, 190], [255, 200, 170]];
    for (let k = 0; k < 14 * starK; k++) bright(r() * W, r() * H, (0.8 + r() * 1.3) * u, tints[Math.floor(r() * 4)]);
    if (def.cluster) {
      const kx = W * (0.2 + r() * 0.1), ky = H * (0.22 + r() * 0.08);
      for (let k = 0; k < 190; k++) { const a = r() * TAU, d = Math.pow(r(), 1.5) * 330 * u; bright(kx + Math.cos(a) * d, ky + Math.sin(a) * d * 0.8, (0.7 + r() * r() * 3) * u, tints[Math.floor(r() * 3)]); }
    }
    return c;
  }

  function create() {
    const hd = { t0: 0, at: 0, scenes: new Map() };
    const stars = (() => { const r = rng(11); return { r, list: Array.from({ length: 460 }, () => ({ x: r() * 2 - 1, y: r() * 2 - 1, z: r() })) }; })();
    const state = (now) => {
      if (!hd.t0) hd.t0 = now;
      if (hd.fixed !== undefined) return stateAt(hd.fixed, hd.at, SYSTEMS.length);
      let s = stateAt(now - hd.t0, hd.at, SYSTEMS.length);
      // Held (on the tour): it stays cruising where it is until it is told to jump.
      if (hd.held && (s.phase === "count" || (s.phase === "cruise" && s.since > HD.cruise - 100))) { const arrived = s.phase === "cruise" && !s.first; hd.at = s.i - (arrived ? 1 : 0); hd.t0 = now - HD.cruise * 0.6 - (arrived ? HD_CYCLE : 0); s = stateAt(now - hd.t0, hd.at, SYSTEMS.length); }
      return s;
    };
    function scene(i, W, H, dpr) {
      const key = `${i}:${Math.round(W)}x${Math.round(H)}`;
      if (!hd.scenes.has(key)) {
        if (hd.scenes.size > 2) hd.scenes.delete(hd.scenes.keys().next().value);
        hd.scenes.set(key, buildScene(i, W, H, dpr));
      }
      return hd.scenes.get(key);
    }
    const finish = (sc) => { while (sc.pending.length) sc.pending.pop()(); };
    // Stars rushing past, for the count and the jump: longer streaks the faster it goes.
    let streakT = 0;
    function streakField(ctx, W, H, cx, cy, speed, width, alpha) {
      const now = performance.now(), dt = streakT ? Math.min(64, now - streakT) : 16; streakT = now;
      const move = (dt * 0.00022 * speed) / 16, F = Math.max(W, H) * 0.5, r = stars.r;
      ctx.save(); ctx.lineCap = "round";
      for (const st of stars.list) {
        const z0 = st.z; st.z -= move;
        if (st.z <= 0.03) { st.x = r() * 2 - 1; st.y = r() * 2 - 1; st.z = 1; continue; }
        const x0 = cx + (st.x / z0) * F * 0.35, y0 = cy + (st.y / z0) * F * 0.35, x1 = cx + (st.x / st.z) * F * 0.35, y1 = cy + (st.y / st.z) * F * 0.35;
        if (x1 < -50 || x1 > W + 50 || y1 < -50 || y1 > H + 50) { st.x = r() * 2 - 1; st.y = r() * 2 - 1; st.z = 1; continue; }
        ctx.strokeStyle = `rgba(215,228,255,${Math.min(1, (1 - st.z) * 1.4) * alpha})`; ctx.lineWidth = (0.5 + (1 - st.z) * 1.6) * width;
        ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
      }
      ctx.restore();
    }
    // Everything in a system, each thing where it is once the world has travelled d: nearer things move and grow more,
    // and one the world has passed is gone.
    function drawThings(ctx, sc, cx, cy, d, alpha, now) {
      const { W, H } = sc;
      for (const t of sc.things) {
        const dz = t.z - d;
        if (dz <= 0.03) continue;
        const k = t.z / dz;
        if (k > 45) continue;
        let x = cx + t.ox * k, y = cy + t.oy * k;
        ctx.globalAlpha = alpha * (k < 0.06 ? k / 0.06 : 1);
        if (t.kind === "planet") {
          const rad = t.r * k, reach = rad * (t.spec.ring ? t.spec.ring.out : 1.2);
          const moon = (front) => { for (const mn of t.moons) {
            const a = mn.phase + (now / mn.period) * TAU, s = Math.sin(a);
            if ((s > 0) !== front || !mn.art) continue;
            const mx = Math.cos(a) * mn.orbit * k, my = s * mn.orbit * mn.flat * k, cl = Math.cos(mn.lean), sl = Math.sin(mn.lean), q = mn.art, f = (mn.r * k) / q.rpx;
            if (!front && Math.hypot(mx, my) < rad) continue; // behind the planet
            ctx.drawImage(q.c, x + mx * cl - my * sl - q.half * f, y + mx * sl + my * cl - q.half * f, q.half * 2 * f, q.half * 2 * f);
          } };
          if (x + reach < -200 || x - reach > W + 200 || y + reach < -200 || y - reach > H + 200) continue;
          moon(false);
          if (t.art) { const f = rad / t.art.rpx; ctx.drawImage(t.art.c, x - t.art.half * f, y - t.art.half * f, t.art.half * 2 * f, t.art.half * 2 * f); }
          moon(true);
        } else if (t.kind === "suns") {
          ctx.save(); ctx.globalCompositeOperation = "lighter";
          t.suns.forEach((s, n) => {
            if (!s.art) return;
            // More than one sun: they circle each other, slowly.
            let sx = x, sy = y;
            if (t.suns.length > 1) { const a = now * 0.00006 + (n * TAU) / t.suns.length, far = (t.suns[0].r * (n ? 3.1 + n * 0.5 : 1.1)) * k; sx += Math.cos(a) * far; sy += Math.sin(a) * far * 0.45; }
            const f = (s.r * k) / s.art.rpx * (s.kind === "hole" ? 0.5 : 1), w = s.art.half * 2 * f;
            if (s.kind === "hole") ctx.globalCompositeOperation = "source-over";
            if (s.kind === "pulsar") {
              // A pulsar: two beams sweeping round like a lighthouse, and a beat.
              const a = now * 0.0011, beat = 0.55 + 0.45 * Math.pow(Math.abs(Math.sin(now * 0.004)), 6), len = Math.min(W, H) * 0.5 * k * (0.6 + 0.4 * Math.abs(Math.cos(a)));
              for (const dir of [1, -1]) {
                const bx = Math.cos(a) * dir, by = Math.sin(a) * 0.35 * dir - 0.5 * dir * Math.abs(Math.cos(a)) * 0.3, g = ctx.createLinearGradient(sx, sy, sx + bx * len, sy + by * len);
                g.addColorStop(0, rgb(s.def.col, 0.55 * beat)); g.addColorStop(1, rgb(s.def.col, 0));
                ctx.fillStyle = g; ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(sx + bx * len - by * len * 0.07, sy + by * len + bx * len * 0.07); ctx.lineTo(sx + bx * len + by * len * 0.07, sy + by * len - bx * len * 0.07); ctx.closePath(); ctx.fill();
              }
              ctx.globalAlpha = alpha * (0.7 + 0.3 * beat);
            }
            ctx.drawImage(s.art.c, sx - w / 2, sy - w / 2, w, w);
          });
          ctx.restore();
        } else if (t.kind === "rock") {
          if (!t.rock.art || x < -60 || x > W + 60 || y < -60 || y > H + 60) continue;
          const q = t.rock.art, f = (t.r * k) / q.rpx;
          ctx.save(); ctx.translate(x, y); ctx.rotate(t.turn + now * t.spin); ctx.drawImage(q.c, -q.half * f, -q.half * f, q.half * 2 * f, q.half * 2 * f); ctx.restore();
        } else if (t.kind === "ship") {
          const u = ((now / t.every + t.phase) % 1.3 + 1.3) % 1.3;
          if (u > 1) continue;
          const px = (t.a[0] + (t.b[0] - t.a[0]) * u) * W, py = (t.a[1] + (t.b[1] - t.a[1]) * u) * H + Math.sin(u * Math.PI) * H * 0.05 + t.off;
          drawShip(ctx, t.ship, cx + (px - cx) * k, cy + (py - cy) * k, Math.atan2((t.b[1] - t.a[1]) * H + Math.cos(u * Math.PI) * H * 0.15, (t.b[0] - t.a[0]) * W), t.size * k, t.tint, 1, now, t.seed);
        } else if (t.kind === "station") drawStation(ctx, x, y, t.r * k, t.tint, 1, now);
        else if (t.kind === "gate") drawGate(ctx, x, y, t.r * k, t.tint, 1, now);
        else if (t.kind === "comet") {
          const len = t.r * 22 * k, g = ctx.createLinearGradient(x, y, x + Math.cos(t.ang) * len, y + Math.sin(t.ang) * len);
          g.addColorStop(0, "rgba(210,235,255,0.75)"); g.addColorStop(1, "rgba(150,200,255,0)");
          ctx.save(); ctx.globalCompositeOperation = "lighter"; ctx.fillStyle = g;
          ctx.beginPath(); ctx.moveTo(x - Math.sin(t.ang) * t.r * k, y + Math.cos(t.ang) * t.r * k); ctx.lineTo(x + Math.cos(t.ang - 0.07) * len, y + Math.sin(t.ang - 0.07) * len); ctx.lineTo(x + Math.cos(t.ang + 0.09) * len * 0.8, y + Math.sin(t.ang + 0.09) * len * 0.8); ctx.lineTo(x + Math.sin(t.ang) * t.r * k, y - Math.cos(t.ang) * t.r * k); ctx.closePath(); ctx.fill();
          const head = ctx.createRadialGradient(x, y, 0, x, y, t.r * 3 * k); head.addColorStop(0, "rgba(255,255,255,1)"); head.addColorStop(0.3, "rgba(190,225,255,0.5)"); head.addColorStop(1, "rgba(190,225,255,0)");
          ctx.fillStyle = head; ctx.beginPath(); ctx.arc(x, y, t.r * 3 * k, 0, TAU); ctx.fill(); ctx.restore();
        }
      }
      ctx.globalAlpha = 1;
    }
    // Behind the world. Gives back how big to draw the world: it pulls back a little as it jumps.
    function draw(ctx, W, H, dpr, cx, cy, now, soft) {
      const s = state(now), sc = scene(s.i, W, H, dpr);
      finish(sc);
      const next = (s.i + 1) % SYSTEMS.length;
      // Get the next system painted ahead of the jump, a piece each frame so nothing stutters.
      if (s.phase !== "cruise" || s.since > 4000) { const nx = scene(next, W, H, dpr); if (nx.pending.length) nx.pending.pop()(); }
      if (soft) {
        // Reduce motion: nothing moves, and the next system fades in over the count and the jump.
        ctx.drawImage(sc.bg, 0, 0, W, H); drawThings(ctx, sc, cx, cy, 0, 1, now);
        if (s.phase !== "cruise") {
          const nx = scene(next, W, H, dpr), a = s.phase === "count" ? s.p * 0.5 : 0.5 + s.p * 0.5;
          finish(nx);
          ctx.globalAlpha = a; ctx.drawImage(nx.bg, 0, 0, W, H); ctx.globalAlpha = 1; drawThings(ctx, nx, cx, cy, 0, a, now);
        }
        return 1;
      }
      const d = travel(s);
      if (s.phase === "jump") {
        const p = s.p, zoom = 1 + p * 0.7, fade = Math.max(0, 1 - p * 1.7);
        // The far sky swells and gives way to the tunnel; the planets and the sun do not fade, they go by.
        ctx.globalAlpha = fade; ctx.drawImage(sc.bg, cx - cx * zoom, cy - cy * zoom, W * zoom, H * zoom); ctx.globalAlpha = 1;
        const tunnel = ctx.createRadialGradient(cx, cy, 0, cx, cy, Math.max(W, H) * 0.7);
        tunnel.addColorStop(0, `rgba(60,90,200,${0.25 * p})`); tunnel.addColorStop(1, `rgba(10,20,60,${0.5 * p})`);
        ctx.fillStyle = tunnel; ctx.fillRect(0, 0, W, H);
        streakField(ctx, W, H, cx, cy, 16 * (1 + 40 * p * p), 1 + p * 3, 1);
        // A faint trail behind each thing as it goes, then the thing itself.
        const back = 9 * Math.pow(Math.max(0, p - 0.012), 2.6) + DRIFT + GATHER;
        if (p > 0.15) drawThings(ctx, sc, cx, cy, back, 0.3, now);
        drawThings(ctx, sc, cx, cy, d, 1, now);
        return 1 - 0.12 * Math.sin(Math.PI * Math.min(1, p * 1.2));
      }
      ctx.drawImage(sc.bg, 0, 0, W, H);
      if (s.phase === "count") streakField(ctx, W, H, cx, cy, 16 * (1 + 3 * s.p), 1, 0.9);
      else if (!s.first && s.since < ARRIVE) streakField(ctx, W, H, cx, cy, 16 * (1 + 30 * Math.pow(1 - s.since / ARRIVE, 3)), 1 + 2 * (1 - s.since / ARRIVE), 1 - s.since / ARRIVE);
      drawThings(ctx, sc, cx, cy, d, 1, now);
      return 1;
    }

    // ---- The words, at the bottom left, clear of the world and of the travel stats (bottom right). inset lifts them
    // over anything else sitting there, fonts.left sets them in from the left and fonts.top puts them at the top instead;
    // label (the tour's year) goes on the end of the transmission's heading.
    function text(ctx, W, H, now, soft, inset, fonts, label) {
      const s = state(now), phone = W < 760, pad = (phone ? 16 : 28) + (fonts.left || 0), sans = fonts.sans, mono = fonts.mono, def = SYSTEMS[s.i], next = SYSTEMS[(s.i + 1) % SYSTEMS.length];
      // From the foot of the screen up, or (fonts.top, on the tour) from that far down the screen.
      const footOf = (h) => (fonts.top ? fonts.top + h : H - (phone ? 16 : 28) - (inset || 0));
      let foot = footOf(104);
      ctx.save(); ctx.textAlign = "left"; ctx.textBaseline = "alphabetic";
      const set = (font, spacing) => { ctx.font = font; try { ctx.letterSpacing = spacing; } catch {} };
      const line = (str, font, spacing, x, y, a, col = "#EAF1FF") => {
        set(font, spacing); ctx.globalAlpha = a; ctx.shadowColor = "rgba(120,170,255,0.75)"; ctx.shadowBlur = 14; ctx.fillStyle = col; ctx.fillText(str, x, y); ctx.shadowBlur = 0;
      };
      const width = (str, font, spacing) => { set(font, spacing); return ctx.measureText(str).width; };
      // A soft dark patch behind the words, so they read over a planet or a nebula.
      const shade = (x, y, w, h, a) => {
        ctx.save(); ctx.globalAlpha = 1; ctx.translate(x + w * 0.45, y + h * 0.5); ctx.scale(w * 1.15, h * 1.25);
        const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
        g.addColorStop(0, `rgba(2,5,16,${0.62 * a})`); g.addColorStop(0.5, `rgba(2,5,16,${0.42 * a})`); g.addColorStop(1, "rgba(2,5,16,0)");
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(0, 0, 1, 0, TAU); ctx.fill(); ctx.restore();
      };
      const small = `600 11px ${mono}`, sp = "0.18em";
      if (s.phase === "count" || (s.phase === "jump" && !soft)) {
        const count = s.phase === "count", a = count ? Math.min(1, s.p * 6) : Math.max(0, 1 - s.p * 2.2);
        const top = count ? "ENGAGING HYPERDRIVE" : "HYPERDRIVE", dest = `NEXT · ${next.name.toUpperCase()}`;
        const w = Math.max(width("ENGAGING HYPERDRIVE", small, sp), width(dest, small, sp)), x = pad;
        if (a > 0) {
          shade(x, foot - 104, w, 104, a);
          line(top, small, sp, x, foot - 92, a, "#A9C8FF");
          if (count) {
            const n = Math.max(1, 3 - Math.floor(s.p * 3)), f = (s.p * 3) % 1;
            line(String(n), `700 64px ${sans}`, "0", x - 3, foot - 26, a * (1 - f * 0.65));
            // Three pips beside the number, going out one by one.
            for (let k = 0; k < 3; k++) { ctx.globalAlpha = a * (k < n ? 0.95 : 0.2); ctx.fillStyle = "#A9C8FF"; ctx.fillRect(x + 62 + k * 16, foot - 44, 10, 3); }
          } else {
            const run = Math.floor(now / 90) % 12;
            for (let k = 0; k < 12; k++) { ctx.globalAlpha = a * (k === run || k === (run + 11) % 12 ? 1 : 0.25); ctx.fillStyle = "#A9C8FF"; ctx.fillRect(x + k * 14, foot - 56, 9, 3); }
          }
          line(dest, small, sp, x, foot, a * 0.85, "#C9D8F5");
        }
        if (!count && s.p > 0.8) { ctx.globalAlpha = (s.p - 0.8) / 0.2; ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, W, H); }
      } else if (s.phase === "cruise" && !s.first) {
        if (s.since < 700 && !soft) { ctx.globalAlpha = 1 - s.since / 700; ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, W, H); }
        // The arrival, typed out a letter at a time as it comes in from Earth.
        const head = "TRANSMISSION FROM EARTH" + (label ? " · " + label : ""), nameFont = `600 ${phone ? 24 : 30}px ${sans}`, body = `500 12px ${mono}`;
        const words = def.note, // no "system 3 of 17"
           maxW = Math.max(160, Math.min(W - pad - 40, 460));
        // Wrap the message to the width there is.
        const rows = []; let row = "";
        for (const wd of words.split(" ")) { const tryRow = row ? row + " " + wd : wd; if (row && width(tryRow, body, "0.02em") > maxW) { rows.push(row); row = wd; } else row = tryRow; }
        rows.push(row);
        const lines = [{ str: head, font: small, sp, cps: 42, col: "#A9C8FF", h: 0, gap: 14 }, { str: def.name, font: nameFont, sp: "0.01em", cps: 15, col: "#F3F7FF", h: phone ? 30 : 36, gap: 0 },
          ...rows.map((str, k) => ({ str, font: body, sp: "0.02em", cps: 36, col: "#C9D8F5", h: k ? 18 : 24, gap: 0 }))];
        let t = (s.since - 900) / 1000, end = 0;
        for (const l of lines) { l.from = end; end += l.str.length / l.cps + 0.18; }
        const hold = end + 6.5, a = t < 0 ? 0 : t < hold ? 1 : Math.max(0, 1 - (t - hold) / 0.9);
        if (a > 0) {
          const w = Math.max(...lines.map((l) => width(l.str, l.font, l.sp))) + 26, total = lines.reduce((h, l) => h + l.h, 0), x = pad + 22;
          foot = footOf(total + 14);
          shade(x - 22, foot - total - 14, w, total + 14, a);
          // A signal light that beats while it is coming in, then stays lit.
          const typing = t < end;
          ctx.globalAlpha = a * (typing ? 0.45 + 0.55 * Math.abs(Math.sin(now * 0.012)) : 0.9); ctx.fillStyle = "#7DF0B4"; ctx.shadowColor = "#7DF0B4"; ctx.shadowBlur = 10;
          ctx.beginPath(); ctx.arc(x - 14, foot - total - 4, 3.5, 0, TAU); ctx.fill(); ctx.shadowBlur = 0;
          let y = foot - total;
          for (const l of lines) {
            y += l.h;
            const shown = soft ? l.str.length : clamp(Math.floor((t - l.from) * l.cps), 0, l.str.length);
            if (shown > 0) line(l.str.slice(0, shown), l.font, l.sp, x, y, a, l.col);
            // The cursor, at the letter being typed (and blinking at the end once it is all in).
            const here = shown < l.str.length ? t >= l.from : l === lines[lines.length - 1];
            if (here && !soft && (shown < l.str.length || Math.floor(now / 420) % 2 === 0)) {
              const cw = shown ? width(l.str.slice(0, shown), l.font, l.sp) : 0, ch = l === lines[1] ? (phone ? 22 : 27) : 11;
              ctx.globalAlpha = a * 0.9; ctx.fillStyle = "#EAF1FF"; ctx.fillRect(x + cw + 3, y - ch + 1, l === lines[1] ? 12 : 7, ch);
            }
          }
        }
      }
      ctx.restore();
    }
    return {
      // Picked from the menu: a few seconds in a system at random, then the first jump.
      pick(now) { hd.fixed = undefined; hd.t0 = now - (HD.cruise - 5000); hd.at = Math.floor(Math.random() * SYSTEMS.length); },
      // For looking at one moment: system i, this far into its loop (having jumped in, if arrived), stopped there if still.
      seek(now, i, ms, arrived, still) { hd.at = i - (arrived ? 1 : 0); hd.t0 = now - ms - (arrived ? HD_CYCLE : 0); hd.fixed = still ? ms + (arrived ? HD_CYCLE : 0) : undefined; },
      hold(on) { hd.held = !!on; },
      // Jump now, from wherever it is cruising (nothing if it is already jumping).
      jump(now) { const s = state(now); if (s.phase === "jump" || hd.fixed !== undefined) return; hd.at = s.i; hd.t0 = now - HD.cruise - HD.count; },
      draw, text, state,
    };
  }

  root.TMHyperdrive = { SYSTEMS, HD, HD_CYCLE, stateAt, travel, create, drawShip, SHIP_LEN };
})();
