// All trips on a globe, and the countries you've
// been to, shaded on it when you want. Loaded only when first opened (assets/globe.js, with d3-geo). It reaches the
// app through window.TM.globeKit (trips, me, trip, openTrip, loadGeo, allPhotos, heroOf, esc, css, store, stored).
//
// Countries visited are worked out from where your own trips' photos and stops are (trips you're a Trip admin or
// Collaborator on), then you can add or take away countries by hand. Your changes are saved with your account
// (GET/PUT api/me/countries), or on this device when you're not signed in or use a shared code.
//
// Each country keeps every year you went, not just the first: the
// years your trips were there, plus any you type, less any you take off. Saved as { add, remove, years, skip }, where
// years holds the years typed by hand and skip the trip years taken off (an older save's single year still reads).
(function () {
  const $ = (id) => document.getElementById(id);
  const d3 = window.d3;
  const K = window.TM.globeKit;
  const { trips, openTrip, loadGeo, allPhotos, heroOf, esc, css, store, stored } = K;
  const TAU = Math.PI * 2;
  let world = null, names = [], canvas, ctx, W = 0, H = 0, dpr = 1;
  let rot = [0, -20], scale = 1, spin = true, raf = 0, lastT = 0, drag = null, hover = -1, shade = stored("tm-globe-shade") !== "off";
  let pins = [], auto = new Set(), autoYears = new Map(), saved = { add: [], remove: [], years: {}, skip: {} }, editing = false;
  let tl = null; // the timeline, while it's on: { year, from, to, playing, next }
  const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

  // A trip's middle, for its pin: the middle of its stops, by the median so a long flight out doesn't drag it.
  const middle = (t) => {
    const s = t.stops.filter((x) => Number.isFinite(x.lat) && Number.isFinite(x.lng));
    if (!s.length) return null;
    const med = (a) => { const b = [...a].sort((x, y) => x - y); return b[Math.floor(b.length / 2)]; };
    return [med(s.map((x) => x.lng)), med(s.map((x) => x.lat))];
  };
  const mine = (t) => t.manage || t.access === "edit";
  const when = (t) => [...t.stops.map((s) => s.date), ...allPhotos(t).map((p) => p.taken)].filter(Boolean).sort()[0] || (t.year ? String(t.year) : "");
  const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const monthYear = (w) => (w.length >= 7 ? `${MONTHS[+w.slice(5, 7) - 1]} ${w.slice(0, 4)}` : w);

  function visited() {
    const out = new Set([...auto].filter((n) => !saved.remove.includes(n)));
    for (const n of saved.add) out.add(n);
    // On the timeline, only the countries you'd been to by that year (a country with no year stays off it).
    if (tl) for (const n of [...out]) { const y = yearOf(n); if (!y || y > tl.year) out.delete(n); }
    return out;
  }
  // Every year you went: the years of your photos and stops there, less any you took off, plus any you typed.
  const yearList = (v) => (Array.isArray(v) ? v : Number.isInteger(v) ? [v] : []);
  function yearsOf(n) {
    const skip = yearList(saved.skip?.[n]);
    const out = new Set([...(autoYears.get(n) || [])].filter((y) => !skip.includes(y)));
    for (const y of yearList(saved.years?.[n])) out.add(y);
    return [...out].sort((a, b) => a - b);
  }
  // The year you first went.
  const yearOf = (n) => yearsOf(n)[0] || null;
  const tripYear = (t) => +String(when(t)).slice(0, 4) || null;

  async function loadSaved() {
    const local = () => { try { return JSON.parse(stored("tm-countries") || "null"); } catch { return null; } };
    if (K.me && !K.me.shared) {
      try { const r = await fetch("api/me/countries"); if (r.ok) { saved = { add: [], remove: [], years: {}, skip: {}, ...(await r.json()) }; return; } } catch {}
    }
    saved = { add: [], remove: [], years: {}, skip: {}, ...(local() || {}) };
  }
  let saveTimer = 0;
  function save() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(async () => {
      if (K.me && !K.me.shared) {
        try { const r = await fetch("api/me/countries", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(saved) }); if (r.ok) return; } catch {}
      }
      store("tm-countries", JSON.stringify(saved));
    }, 400);
  }

  // Which countries your own trips touched: every stop and every photo with a location, tested against each
  // country's shape (bounding boxes first, so it stays quick with thousands of photos). Each country gets every
  // year a trip was there.
  function workOutAuto() {
    auto = new Set(); autoYears = new Map();
    const pts = [];
    const yr = (d, t) => +String(d || "").slice(0, 4) || tripYear(t) || 0;
    for (const t of trips.filter(mine)) {
      for (const s of t.stops) if (Number.isFinite(s.lat)) pts.push([s.lng, s.lat, yr(s.date, t)]);
      for (const p of allPhotos(t)) if (Number.isFinite(p.lat) && Number.isFinite(p.lng)) pts.push([p.lng, p.lat, yr(p.taken, t)]);
    }
    // The country a point is in. The world's outlines are simplified, so a photo on the coast (Manhattan, a harbour)
    // can land just out at sea: then try a ring of points about 20 km round it, and take the first country hit.
    const inside = (pt) => {
      for (const f of world.features) {
        const [[x0, y0], [x1, y1]] = f.bbox;
        if (pt[1] < y0 || pt[1] > y1) continue;
        // A box that crosses the date line runs from x0 east round to x1 (the USA's, with Alaska's islands, runs
        // from 172.7 to -67.0), so a point is in it when it's east of x0 or west of x1.
        if (x0 <= x1 ? pt[0] < x0 || pt[0] > x1 : pt[0] < x0 && pt[0] > x1) continue;
        if (d3.geoContains(f, pt)) return f.properties.NAME;
      }
      return null;
    };
    const near = (pt) => {
      const k = 0.18, c = Math.cos((pt[1] * Math.PI) / 180) || 1;
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * TAU, n = inside([pt[0] + (k * Math.cos(a)) / c, pt[1] + k * Math.sin(a)]);
        if (n) return n;
      }
      return null;
    };
    const seen = new Set();
    for (const pt of pts) {
      const key = pt[0].toFixed(2) + "," + pt[1].toFixed(2) + "," + pt[2];
      if (seen.has(key)) continue;
      seen.add(key);
      const n = inside(pt) || near(pt);
      if (!n) continue;
      auto.add(n);
      if (pt[2]) { if (!autoYears.has(n)) autoYears.set(n, new Set()); autoYears.get(n).add(pt[2]); }
    }
  }

  function layout() {
    const r = canvas.getBoundingClientRect();
    dpr = Math.min(2, devicePixelRatio || 1);
    W = r.width; H = r.height;
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
  }
  const radius = () => Math.min(W, H) * 0.4 * scale;
  const projection = () => d3.geoOrthographic().scale(radius()).translate([W / 2, H / 2 + 20]).rotate(rot).clipAngle(90).precision(0.4);

  // Deep space. Always dark, whatever the app's theme: it's space.
  const stars = Array.from({ length: 700 }, (_, i) => {
    const r = (n) => { const x = Math.sin(i * 12.9898 + n * 78.233) * 43758.5453; return x - Math.floor(x); };
    return { x: r(1), y: r(2), z: 0.25 + r(3) * 0.75, s: r(4) < 0.04 ? 1.6 : r(4) < 0.25 ? 1.1 : 0.7, tw: r(5) * TAU, hue: r(6) };
  });
  // Where the sun is overhead right now, so the night side is the real one.
  function sun(now = new Date()) {
    const day = (Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) - Date.UTC(now.getUTCFullYear(), 0, 0)) / 864e5;
    const hours = now.getUTCHours() + now.getUTCMinutes() / 60;
    return [-(hours - 12) * 15, 23.44 * Math.sin((TAU * (day - 81)) / 365)];
  }
  // The night side as a small picture, worked out per point on the ball from where the sun is, then scaled up:
  // smooth twilight, and no seams where shapes are cut at the edge of the world.
  const SH = 160, shadeCanvas = document.createElement("canvas"), shadeImg = new ImageData(SH, SH);
  shadeCanvas.width = shadeCanvas.height = SH;
  function shadeOf(sunAt) {
    const [l, f] = d3.geoRotation(rot)(sunAt).map((d) => (d * Math.PI) / 180);
    const sx = Math.cos(f) * Math.sin(l), sy = -Math.sin(f), sz = Math.cos(f) * Math.cos(l);
    const px = shadeImg.data;
    for (let j = 0; j < SH; j++) for (let i = 0; i < SH; i++) {
      const x = (i + 0.5) / SH * 2 - 1, y = (j + 0.5) / SH * 2 - 1, rr = x * x + y * y, k = (j * SH + i) * 4;
      if (rr > 1) { px[k + 3] = 0; continue; }
      const z = Math.sqrt(1 - rr), lit = x * sx + y * sy + z * sz;
      const t = Math.min(1, Math.max(0, (0.12 - lit) / 0.3)); // twilight from just past sunset to full night
      px[k] = 2; px[k + 1] = 6; px[k + 2] = 20; px[k + 3] = Math.round(150 * t * t * (3 - 2 * t));
    }
    shadeCanvas.getContext("2d").putImageData(shadeImg, 0, 0);
    return shadeCanvas;
  }
  const anti = ([lng, lat]) => [lng > 0 ? lng - 180 : lng + 180, -lat];
  let clock = 0;

  function draw() {
    const p = projection(), path = d3.geoPath(p, ctx), R = radius(), cx = W / 2, cy = H / 2 + 20;
    const clay = "#F2A07B", clayDeep = "#B4441C";
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    // Space: a deep blue-black with a faint nebula, and stars that drift as the world turns.
    const bg = ctx.createRadialGradient(cx, cy, R * 0.6, cx, cy, Math.max(W, H));
    bg.addColorStop(0, "#0B1530"); bg.addColorStop(0.5, "#060B1C"); bg.addColorStop(1, "#02040B");
    ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
    const neb = ctx.createRadialGradient(W * 0.82, H * 0.2, 0, W * 0.82, H * 0.2, Math.max(W, H) * 0.55);
    neb.addColorStop(0, "rgba(120,80,170,0.16)"); neb.addColorStop(1, "rgba(120,80,170,0)");
    ctx.fillStyle = neb; ctx.fillRect(0, 0, W, H);
    const neb2 = ctx.createRadialGradient(W * 0.12, H * 0.85, 0, W * 0.12, H * 0.85, Math.max(W, H) * 0.5);
    neb2.addColorStop(0, "rgba(40,110,160,0.14)"); neb2.addColorStop(1, "rgba(40,110,160,0)");
    ctx.fillStyle = neb2; ctx.fillRect(0, 0, W, H);
    for (const st of stars) {
      const x = (((st.x * W + rot[0] * 2.2 * st.z) % W) + W) % W, y = (((st.y * H - rot[1] * 1.6 * st.z) % H) + H) % H;
      const a = 0.35 + 0.65 * st.z * (0.75 + 0.25 * Math.sin(clock * 0.0015 + st.tw));
      ctx.fillStyle = st.hue < 0.15 ? `rgba(255,214,180,${a})` : st.hue > 0.85 ? `rgba(180,205,255,${a})` : `rgba(255,255,255,${a})`;
      ctx.fillRect(x, y, st.s, st.s);
    }
    // The atmosphere: a blue glow round the world.
    const halo = ctx.createRadialGradient(cx, cy, R * 0.96, cx, cy, R * 1.22);
    halo.addColorStop(0, "rgba(110,180,255,0.55)"); halo.addColorStop(0.25, "rgba(80,150,255,0.22)"); halo.addColorStop(1, "rgba(60,120,255,0)");
    ctx.beginPath(); ctx.arc(cx, cy, R * 1.22, 0, TAU); ctx.fillStyle = halo; ctx.fill();
    // The sea, the land, and the countries you've been to, glowing.
    const sea = ctx.createRadialGradient(cx - R * 0.35, cy - R * 0.4, R * 0.05, cx, cy, R);
    sea.addColorStop(0, "#2A6B9C"); sea.addColorStop(0.6, "#123E63"); sea.addColorStop(1, "#071D33");
    ctx.beginPath(); ctx.arc(cx, cy, R, 0, TAU); ctx.fillStyle = sea; ctx.fill();
    ctx.beginPath(); path(d3.geoGraticule10()); ctx.strokeStyle = "rgba(160,210,255,0.07)"; ctx.lineWidth = 0.6; ctx.stroke();
    const vis = shade ? visited() : new Set();
    for (const f of world.features) {
      const on = vis.has(f.properties.NAME), lit = on && (!tl?.went || tl.went.has(f.properties.NAME));
      ctx.beginPath(); path(f);
      ctx.fillStyle = lit ? clayDeep : on ? "#7E4A36" : "#557A63"; // on the timeline, earlier years are muted
      ctx.fill();
      if (lit) { ctx.save(); ctx.shadowColor = clay; ctx.shadowBlur = 14; ctx.strokeStyle = clay; ctx.lineWidth = 0.9; ctx.stroke(); ctx.restore(); }
      else { ctx.strokeStyle = "rgba(200,230,210,0.14)"; ctx.lineWidth = 0.5; ctx.stroke(); }
    }
    // Night: the real night side, with a soft twilight edge.
    const night = anti(sun());
    ctx.drawImage(shadeOf(sun()), cx - R, cy - R, R * 2, R * 2);
    // Light from the sun's side and shade round the edge, so it reads as a ball.
    const g = ctx.createRadialGradient(cx - R * 0.3, cy - R * 0.35, R * 0.1, cx, cy, R);
    g.addColorStop(0, "rgba(255,255,255,0.10)"); g.addColorStop(0.65, "rgba(0,0,0,0)"); g.addColorStop(1, "rgba(0,4,16,0.55)");
    ctx.beginPath(); ctx.arc(cx, cy, R, 0, TAU); ctx.fillStyle = g; ctx.fill();
    const rim = ctx.createRadialGradient(cx, cy, R * 0.9, cx, cy, R);
    rim.addColorStop(0, "rgba(120,190,255,0)"); rim.addColorStop(1, "rgba(120,190,255,0.35)");
    ctx.beginPath(); ctx.arc(cx, cy, R, 0, TAU); ctx.fillStyle = rim; ctx.fill();
    // Each trip's route as a line of light, with sparks flowing along it in the direction you travelled.
    const centre = [-rot[0], -rot[1]];
    const seen = (pt) => d3.geoDistance(pt, centre) < Math.PI / 2 - 0.01;
    ctx.lineCap = "round"; ctx.lineJoin = "round";
    ctx.save(); ctx.globalCompositeOperation = "lighter";
    for (const pin of pins) {
      if (pin.line.length < 2 || !pinOn(pin)) continue;
      ctx.beginPath(); path({ type: "LineString", coordinates: pin.line });
      ctx.strokeStyle = "rgba(255,170,120,0.18)"; ctx.lineWidth = 5; ctx.stroke();
      ctx.strokeStyle = "rgba(255,200,160,0.65)"; ctx.lineWidth = 1.2; ctx.stroke();
      const along = pin.along;
      for (let k = 0; k < pin.sparks; k++) {
        const d = ((clock * 0.00004 * Math.PI + pin.phase + (k / pin.sparks) * along.total) % along.total + along.total) % along.total;
        const pt = along.at(d);
        if (!pt || !seen(pt)) continue;
        const [x, y] = p(pt);
        const glow = ctx.createRadialGradient(x, y, 0, x, y, 7);
        glow.addColorStop(0, "rgba(255,240,215,0.95)"); glow.addColorStop(0.3, "rgba(255,180,120,0.5)"); glow.addColorStop(1, "rgba(255,140,80,0)");
        ctx.fillStyle = glow; ctx.beginPath(); ctx.arc(x, y, 7, 0, TAU); ctx.fill();
      }
      // Every stop is a small warm light, brightest on the night side.
      for (const st of pin.stops) {
        if (!seen(st)) continue;
        const [x, y] = p(st), dark = d3.geoDistance(st, night) < Math.PI / 2 ? 1 : 0.55;
        const glow = ctx.createRadialGradient(x, y, 0, x, y, 5);
        glow.addColorStop(0, `rgba(255,225,170,${0.9 * dark})`); glow.addColorStop(1, "rgba(255,190,120,0)");
        ctx.fillStyle = glow; ctx.beginPath(); ctx.arc(x, y, 5, 0, TAU); ctx.fill();
      }
    }
    ctx.restore();
    // The pins: a beacon that breathes.
    pins.forEach((pin, i) => {
      pin.xy = null;
      if (!pinOn(pin)) return;
      if (d3.geoDistance(pin.at, centre) > Math.PI / 2 - 0.02) return;
      const [x, y] = p(pin.at);
      pin.xy = [x, y];
      const big = i === hover || pin.t === K.trip, r = big ? 7 : 5;
      const pulse = (clock * 0.0006 + pin.phase) % 1;
      ctx.beginPath(); ctx.arc(x, y, r + 4 + pulse * 18, 0, TAU); ctx.strokeStyle = `rgba(242,160,123,${0.6 * (1 - pulse)})`; ctx.lineWidth = 1.5; ctx.stroke();
      ctx.save(); ctx.shadowColor = clay; ctx.shadowBlur = 18;
      ctx.beginPath(); ctx.arc(x, y, r + 2, 0, TAU); ctx.fillStyle = "#fff"; ctx.fill(); ctx.restore();
      ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fillStyle = clayDeep; ctx.fill();
    });
  }

  const pinOn = (pin) => !tl || (tripYear(pin.t) || 0) <= tl.year;

  // A route measured along the globe, so sparks move at a steady speed whatever the leg's length.
  function measure(line) {
    const legs = [];
    let total = 0;
    for (let i = 1; i < line.length; i++) {
      const d = d3.geoDistance(line[i - 1], line[i]);
      if (d > 0) { legs.push({ from: total, d, f: d3.geoInterpolate(line[i - 1], line[i]) }); total += d; }
    }
    return { total: total || 1, at: (x) => { const l = legs.find((g) => x >= g.from && x <= g.from + g.d) || legs[legs.length - 1]; return l ? l.f((x - l.from) / l.d) : null; } };
  }

  function frame(t) {
    const dt = lastT ? Math.min(64, t - lastT) : 16;
    lastT = t;
    if (!reduced()) clock = t;
    if (tl?.target && !drag) {
      // Fly towards the countries new this year, the short way round.
      const dl = ((tl.target[0] - rot[0] + 540) % 360) - 180, dp = tl.target[1] - rot[1];
      const k = reduced() ? 1 : Math.min(1, dt * 0.004);
      rot = [rot[0] + dl * k, rot[1] + dp * k];
      if (Math.abs(dl) < 0.05 && Math.abs(dp) < 0.05) tl.target = null;
    } else if (spin && !drag && hover < 0 && !reduced()) rot = [rot[0] + dt * (tl ? 0.003 : 0.006), rot[1]];
    if (tl?.playing && t >= tl.next) step(1);
    draw();
    raf = requestAnimationFrame(frame);
  }

  function tip() {
    const el = $("globe-tip"), pin = pins[hover];
    if (!pin?.xy) { el.hidden = true; return; }
    const hero = heroOf(pin.t), ph = allPhotos(pin.t).find((x) => x.src === hero);
    el.innerHTML = `${ph ? `<img src="${esc(ph.thumb || ph.src)}" alt="">` : ""}<span><strong>${esc(pin.t.title)}</strong><small>${esc([monthYear(when(pin.t)), `${pin.t.stops.length} ${pin.t.stops.length === 1 ? "stop" : "stops"}`].filter(Boolean).join(" · "))}</small></span>`;
    el.hidden = false;
    el.style.left = pin.xy[0] + "px"; el.style.top = pin.xy[1] + "px";
  }
  const nearest = (x, y) => {
    let best = -1, bd = 16;
    pins.forEach((pin, i) => { if (!pin.xy) return; const d = Math.hypot(pin.xy[0] - x, pin.xy[1] - y); if (d < bd) { bd = d; best = i; } });
    return best;
  };

  function summary() {
    const n = visited().size, t = pins.filter(pinOn).length;
    $("globe-count").textContent = [tl ? `By ${tl.year}` : "", `${t} ${t === 1 ? "trip" : "trips"}`, n ? `${n} ${n === 1 ? "country" : "countries"}` : ""].filter(Boolean).join(" · ");
    $("globe-shade").setAttribute("aria-pressed", String(shade));
    $("globe-edit").hidden = !shade;
  }

  // Edit countries works two ways round: by country (tick it, then its years) or by year (pick a
  // year, then tick the countries you went to that year).
  let mode = "country", pickYear = new Date().getFullYear();
  const HELP = {
    country: "Ticked from where your photos were taken. Tick any others you've been to, or untick one to leave it out. Under each, the years you went: your trips fill them in, and you can add or take off years to change your timeline.",
    year: "Pick a year, then tick every country you went to that year. Your trips tick them for you; untick one to take that year off it.",
  };
  function renderCountries() {
    $("globe-help").textContent = HELP[mode];
    $("globe-yearpick").hidden = mode !== "year";
    for (const b of $("globe-mode").children) b.setAttribute("aria-selected", String(b.dataset.mode === mode));
    if (mode === "year") return renderYear();
    const q = $("globe-q").value.toLowerCase().trim(), vis = visited();
    const list = names.filter((n) => !q || n.toLowerCase().includes(q));
    // Ticked ones first, so you see what's counted; then the rest, A to Z.
    list.sort((a, b) => (vis.has(b) - vis.has(a)) || a.localeCompare(b));
    $("globe-list").innerHTML = list.map((n) => {
      // Ticked: every year you went, under the name, to change as text ("2014, 2019, 2024").
      const on = vis.has(n);
      const years = on ? `<input class="tm-country-years" type="text" autocomplete="off" spellcheck="false" data-year="${esc(n)}" value="${esc(yearsOf(n).join(", "))}" placeholder="Years you went, like 2019, 2024" aria-label="Years you went to ${esc(n)}">` : "";
      return `<div class="tm-country-row"><label class="tm-country"><input type="checkbox" data-country="${esc(n)}"${on ? " checked" : ""}><span>${esc(n)}</span>${auto.has(n) ? "<small>From your photos</small>" : ""}</label>${years}</div>`;
    }).join("") || '<p class="tm-note">No country by that name.</p>';
  }

  // One year: every country, those you went to that year ticked first, each with the other years you went.
  function renderYear() {
    const now = new Date().getFullYear(), y = pickYear;
    $("globe-ysel").max = now; $("globe-ysel").value = y;
    $("globe-yprev").disabled = y <= 1900; $("globe-ynext").disabled = y >= now;
    const q = $("globe-q").value.toLowerCase().trim(), vis = visited();
    const went = (n) => vis.has(n) && yearsOf(n).includes(y);
    const list = names.filter((n) => !q || n.toLowerCase().includes(q));
    list.sort((a, b) => (went(b) - went(a)) || a.localeCompare(b));
    $("globe-list").innerHTML = list.map((n) => {
      const other = vis.has(n) ? yearsOf(n).filter((v) => v !== y) : [];
      return `<div class="tm-country-row"><label class="tm-country"><input type="checkbox" data-went="${esc(n)}"${went(n) ? " checked" : ""}><span>${esc(n)}</span>${other.length ? `<small>${esc(other.join(", "))}</small>` : ""}</label></div>`;
    }).join("") || '<p class="tm-note">No country by that name.</p>';
  }
  function setVisited(n, on) {
    const add = new Set(saved.add), remove = new Set(saved.remove);
    if (on) { remove.delete(n); if (!auto.has(n)) add.add(n); }
    else { add.delete(n); if (auto.has(n)) remove.add(n); }
    saved = { ...saved, add: [...add].sort(), remove: [...remove].sort() };
  }
  // Ticking a country for a year counts the country as visited and adds the year; unticking takes just that year off
  // (a trip's year is skipped, a typed one dropped), and the country stays ticked.
  function setWent(n, y, on) {
    const years = { ...(saved.years || {}) }, skip = { ...(saved.skip || {}) };
    const typed = new Set(yearList(years[n])), off = new Set(yearList(skip[n])), fromTrips = autoYears.get(n)?.has(y);
    if (on) { if (!allVisited().has(n)) setVisited(n, true); if (fromTrips) off.delete(y); else typed.add(y); }
    else if (fromTrips) off.add(y); else typed.delete(y);
    const put = (m, set) => { if (set.size) m[n] = [...set].sort((a, b) => a - b); else delete m[n]; };
    put(years, typed); put(skip, off);
    saved = { ...saved, years, skip };
  }

  async function open() {
    const el = $("globe");
    el.hidden = false;
    canvas = $("globe-canvas"); ctx = canvas.getContext("2d");
    layout();
    if (!world) {
      world = await loadGeo("world");
      // d3 reads ring order the other way round from most GeoJSON: a country that comes out bigger than half the
      // world is wound backwards, so turn its rings round (on a copy; the flat map uses the original).
      world = { ...world, features: world.features.map((f) => {
        const g = structuredClone(f);
        if (d3.geoArea(g) > TAU) {
          const flip = (poly) => poly.map((ring) => [...ring].reverse());
          g.geometry.coordinates = g.geometry.type === "Polygon" ? flip(g.geometry.coordinates) : g.geometry.coordinates.map(flip);
        }
        return g;
      }) };
      for (const f of world.features) f.bbox = d3.geoBounds(f);
      names = [...new Set(world.features.map((f) => f.properties.NAME))].sort((a, b) => a.localeCompare(b));
    }
    pins = trips.map((t, i) => {
      const line = t.stops.filter((s) => Number.isFinite(s.lat)).map((s) => [s.lng, s.lat]);
      const along = measure(line);
      return { t, at: middle(t), line, stops: line, along, sparks: Math.max(1, Math.min(6, Math.round(along.total * 4))), phase: (i * 0.618) % 1 };
    }).filter((x) => x.at);
    workOutAuto();
    await loadSaved();
    const here = pins.find((x) => x.t === K.trip) || pins[0];
    if (here) rot = [-here.at[0], -Math.max(-40, Math.min(40, here.at[1]))];
    scale = 1; spin = true; hover = -1; lastT = 0;
    summary();
    cancelAnimationFrame(raf); raf = requestAnimationFrame(frame);
    $("globe-close").focus();
  }
  function close() {
    $("globe").hidden = true; cancelAnimationFrame(raf); setEditing(false); stopTimeline();
  }

  // ---- Your travels by year. The years run from your first country to this year; each year lights up every country
  // you went to that year, says which were your first time, flies the globe to them, and shows that year's trips. The countries you'd been to before stay shaded, without the glow. Countries with no year aren't on it.
  const PAUSE = '<svg viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/></svg>';
  const PLAY = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.5-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5z"/></svg>';
  function allVisited() { const keep = tl; tl = null; const v = visited(); tl = keep; return v; }
  function startTimeline() {
    const ys = [...allVisited()].flatMap(yearsOf).concat(pins.map((p) => tripYear(p.t))).filter(Boolean);
    if (!ys.length) { $("globe-new").textContent = ""; return; }
    setEditing(false);
    if (!shade) { shade = true; summary(); }
    const from = Math.min(...ys), to = Math.max(new Date().getFullYear(), ...ys);
    tl = { from, to, year: from - 1, playing: true, next: 0, target: null, went: null };
    const r = $("globe-range");
    r.min = from; r.max = to; r.step = 1;
    $("globe-time").hidden = false;
    $("globe-play").setAttribute("aria-pressed", "true");
    spin = true;
    step(1);
  }
  function stopTimeline() {
    tl = null;
    $("globe-time").hidden = true;
    $("globe-play").setAttribute("aria-pressed", "false");
    if (canvas && !$("globe").hidden) summary();
  }
  function step(by, to) {
    if (!tl) return;
    tl.year = to ?? Math.min(tl.to, tl.year + by);
    const all = allVisited();
    const went = [...all].filter((n) => yearsOf(n).includes(tl.year)).sort((a, b) => a.localeCompare(b));
    const fresh = went.filter((n) => yearOf(n) === tl.year);
    const tripsThen = pins.filter((p) => tripYear(p.t) === tl.year);
    tl.went = new Set(went);
    $("globe-year").textContent = tl.year;
    $("globe-range").value = tl.year;
    $("globe-new").textContent = went.length
      ? [went.join(", "), fresh.length ? `First time in ${fresh.join(", ")}` : ""].filter(Boolean).join(" · ")
      : tripsThen.length ? tripsThen.map((p) => p.t.title).join(" · ") : "";
    const shapes = world.features.filter((f) => tl.went.has(f.properties.NAME));
    const at = shapes.length ? d3.geoCentroid({ type: "FeatureCollection", features: shapes }) : tripsThen[0]?.at;
    if (at) tl.target = [-at[0], -Math.max(-45, Math.min(45, at[1]))];
    // Busy years linger; quiet ones pass quickly.
    tl.next = performance.now() + (went.length || tripsThen.length ? 2400 : 500);
    if (tl.year >= tl.to) setPlaying(false);
    summary();
  }
  function setPlaying(on) {
    if (!tl) return;
    if (on && tl.year >= tl.to) { tl.year = tl.from - 1; tl.next = 0; }
    tl.playing = on;
    $("globe-pause").innerHTML = on ? PAUSE : PLAY;
    $("globe-pause").setAttribute("aria-label", on ? "Pause" : "Play");
    if (on && tl.year < tl.from) tl.next = 0;
  }
  function setEditing(on) {
    editing = on;
    $("globe-sheet").hidden = !on;
    if (on) { $("globe-q").value = ""; renderCountries(); $("globe-q").focus(); }
  }

  window.TM = window.TM || {};
  window.TM.openGlobe = open;
  window.TM.closeGlobe = close;

  addEventListener("resize", () => { if (!$("globe").hidden) layout(); });
  $("globe-close").addEventListener("click", close);
  // Every photo of every trip, in the Photo manager (src/photos.js); its Globe button comes back here.
  $("globe-photos").addEventListener("click", () => { close(); window.TM.openPhotos?.({ trips: null, back: { from: "globe", trip: K.trip?.id, idx: -1 } }); });
  $("globe").addEventListener("keydown", (e) => { if (e.key === "Escape") { e.stopPropagation(); editing ? setEditing(false) : tl ? stopTimeline() : close(); } });
  $("globe-shade").addEventListener("click", () => { shade = !shade; store("tm-globe-shade", shade ? "on" : "off"); summary(); if (!shade) setEditing(false); });
  $("globe-edit").addEventListener("click", () => { stopTimeline(); setEditing(!editing); });
  $("globe-play").addEventListener("click", () => { if (tl) stopTimeline(); else { startTimeline(); setPlaying(true); } });
  $("globe-pause").addEventListener("click", () => setPlaying(!tl?.playing));
  $("globe-range").addEventListener("input", (e) => { setPlaying(false); step(0, +e.target.value); });
  $("globe-done").addEventListener("click", () => setEditing(false));
  $("globe-q").addEventListener("input", renderCountries);
  $("globe-mode").addEventListener("click", (e) => {
    const m = e.target.closest("[data-mode]")?.dataset.mode;
    if (!m || m === mode) return;
    mode = m;
    // Start on the latest year you went anywhere, or this year.
    if (mode === "year") pickYear = Math.max(0, ...[...allVisited()].flatMap(yearsOf)) || new Date().getFullYear();
    renderCountries();
  });
  const toYear = (y) => { const now = new Date().getFullYear(); if (y >= 1900 && y <= now) { pickYear = y; renderCountries(); } };
  $("globe-yprev").addEventListener("click", () => toYear(pickYear - 1));
  $("globe-ynext").addEventListener("click", () => toYear(pickYear + 1));
  $("globe-ysel").addEventListener("change", (e) => { toYear(parseInt(e.target.value, 10)); e.target.value = pickYear; });
  $("globe-list").addEventListener("change", (e) => {
    const y = e.target.dataset.year;
    if (y) {
      // The years as typed, any order or separator: the trips' years you left out are taken off, new ones added.
      const now = new Date().getFullYear(), from = [...(autoYears.get(y) || [])];
      const typed = [...new Set((e.target.value.match(/\d{4}/g) || []).map(Number).filter((v) => v >= 1900 && v <= now))];
      const years = { ...(saved.years || {}) }, skip = { ...(saved.skip || {}) };
      const add = typed.filter((v) => !from.includes(v)).sort(), off = from.filter((v) => !typed.includes(v)).sort();
      if (add.length) years[y] = add; else delete years[y];
      if (off.length) skip[y] = off; else delete skip[y];
      saved = { ...saved, years, skip };
      e.target.value = yearsOf(y).join(", ");
      save(); return;
    }
    const w = e.target.dataset.went;
    if (w) { setWent(w, pickYear, e.target.checked); save(); summary(); return; }
    const n = e.target.dataset.country;
    if (!n) return;
    setVisited(n, e.target.checked);
    save(); summary();
    // Ticked by hand: ask for the year straight away, so it can go on the timeline.
    if (e.target.checked && !auto.has(n)) {
      renderCountries();
      const box = [...$("globe-list").querySelectorAll("[data-year]")].find((x) => x.dataset.year === n);
      box?.focus();
    }
  });

  // Drag to turn it, wheel or pinch to zoom, hover a pin to see the trip, click to open it.
  canvas = $("globe-canvas");
  canvas.addEventListener("pointerdown", (e) => { drag = { x: e.clientX, y: e.clientY, rot: [...rot], moved: false }; canvas.setPointerCapture(e.pointerId); });
  canvas.addEventListener("pointermove", (e) => {
    const r = canvas.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
    if (drag) {
      const k = 0.25 / scale, dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (Math.hypot(dx, dy) > 3) drag.moved = true;
      rot = [drag.rot[0] + dx * k, Math.max(-80, Math.min(80, drag.rot[1] - dy * k))];
      return;
    }
    hover = nearest(x, y);
    canvas.style.cursor = hover >= 0 ? "pointer" : "grab";
    tip();
  });
  canvas.addEventListener("pointerleave", () => { if (!drag) { hover = -1; tip(); } });
  canvas.addEventListener("pointerup", (e) => {
    const was = drag; drag = null;
    if (was?.moved) { spin = false; return; }
    const r = canvas.getBoundingClientRect(), i = nearest(e.clientX - r.left, e.clientY - r.top);
    if (i >= 0) { close(); openTrip(pins[i].t.id, -1); }
  });
  canvas.addEventListener("wheel", (e) => { e.preventDefault(); scale = Math.max(0.7, Math.min(4, scale * Math.exp(-e.deltaY * 0.0015))); }, { passive: false });
})();
