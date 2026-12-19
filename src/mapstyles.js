// The designed map styles: Atlas, Terrain, Clean and Night. Each one recolours the same open
// OpenStreetMap vector tiles (OpenMapTiles schema, served free by OpenFreeMap or by your own copy) and adds shaded
// relief from open elevation tiles, so they cost nothing extra and can be self-hosted. Drawn by MapLibre GL under
// the Leaflet map (src/app.js); satellite stays a Leaflet tile layer.
window.MapStyles = (() => {
  // base: which OpenFreeMap style the design starts from. relief: how strongly hills are shaded (0 to 1).
  const LOOKS = {
    atlas: { name: "Atlas", hint: "Warm paper map with soft hills", base: "liberty", dark: false,
      land: "#f3ede0", water: "#a9cdd8", wood: "#d8dfc0", grass: "#e6e6cc", farm: "#efe8d6", sand: "#efe2c4", ice: "#ffffff", urban: "#eadccb", park: "#d9e2bf",
      road: "#fffaf0", major: "#f6dfb4", casing: "#cdbb98", rail: "#b9a88a", building: "#e2d4c0", border: "#b49a78",
      text: "#4b3d2e", halo: "#f3ede0", waterText: "#4d7f91", shade: "#7c6a4c", highlight: "#fffaf0", relief: 0.35 },
    terrain: { name: "Terrain", hint: "Forests, parks and strong hill shading", base: "liberty", dark: false,
      land: "#eef0e1", water: "#86bfdc", wood: "#a9cc8e", grass: "#cfe2ad", farm: "#e4ebc9", sand: "#ede0b8", ice: "#f4f9fb", urban: "#e3e0d6", park: "#b8d69a",
      road: "#ffffff", major: "#ffd98a", casing: "#b7b39f", rail: "#9a968a", building: "#d8d3c6", border: "#8a7d9a",
      text: "#26331f", halo: "#ffffffcc", waterText: "#2f6f92", shade: "#3e4a2c", highlight: "#ffffff", relief: 0.7 },
    clean: { name: "Clean", hint: "Almost white, so the photos lead", base: "positron", dark: false,
      land: "#f7f7f4", water: "#d3dee6", wood: "#eaeee4", grass: "#eff1e8", farm: "#f3f3ee", sand: "#f2efe6", ice: "#ffffff", urban: "#efeeea", park: "#e7ece0",
      road: "#ffffff", major: "#ffffff", casing: "#dedcd6", rail: "#d4d2cc", building: "#e8e6e1", border: "#c9c5bd",
      text: "#5e5e5a", halo: "#f7f7f4", waterText: "#7d93a3", shade: "#8b8b84", highlight: "#ffffff", relief: 0.18 },
    night: { name: "Night", hint: "Deep blue-black with faint hills", base: "liberty", dark: true,
      land: "#151c26", water: "#0a1018", wood: "#17231f", grass: "#18211f", farm: "#171e25", sand: "#1e2229", ice: "#26303b", urban: "#1d2530", park: "#17251f",
      road: "#2b3644", major: "#3d4a5b", casing: "#151c26", rail: "#2f3a47", building: "#222c38", border: "#4a5668",
      text: "#c9d3de", halo: "#151c26", waterText: "#5d7a96", shade: "#000000", highlight: "#3a4d63", relief: 0.45 },
  };

  // Layers left out: 3D buildings, points of interest, house numbers and one-way arrows clutter a trip map.
  const DROP = new Set(["poi", "aerodrome_label", "housenumber"]);

  // A design applied to a base style (its JSON, as OpenFreeMap serves it). Returns a new style object.
  function build(base, id, opts = {}) {
    const c = LOOKS[id];
    const style = JSON.parse(JSON.stringify(base));
    const layers = [];
    for (const l of style.layers) {
      const sl = l["source-layer"] || "", lid = l.id || "";
      const paint = (l.paint = l.paint || {}), layout = (l.layout = l.layout || {});
      if (l.type === "fill-extrusion" || DROP.has(sl) || lid.includes("oneway")) continue;
      if (l.type === "background") paint["background-color"] = c.land;
      else if (sl === "water" && l.type === "fill") { paint["fill-color"] = c.water; delete paint["fill-pattern"]; paint["fill-opacity"] = 1; }
      else if (sl === "waterway" && l.type === "line") paint["line-color"] = c.water;
      else if (sl === "landcover" && l.type === "fill") {
        paint["fill-color"] = ["match", ["get", "class"], ["wood", "forest"], c.wood, "farmland", c.farm, "sand", c.sand, "ice", c.ice, c.grass];
        delete paint["fill-pattern"]; paint["fill-opacity"] = 0.9; paint["fill-antialias"] = false; paint["fill-outline-color"] = c.grass;
      }
      else if (sl === "landuse" && l.type === "fill") { paint["fill-color"] = c.urban; paint["fill-outline-color"] = c.urban; delete paint["fill-pattern"]; paint["fill-opacity"] = 0.8; }
      else if (sl === "park") { if (l.type !== "fill") continue; paint["fill-color"] = c.park; paint["fill-outline-color"] = c.park; delete paint["fill-pattern"]; paint["fill-opacity"] = 0.6; }
      else if (sl === "building" && l.type === "fill") { paint["fill-color"] = c.building; paint["fill-outline-color"] = c.building; }
      else if (sl === "boundary" && l.type === "line") paint["line-color"] = c.border;
      else if (sl === "aeroway") { if (l.type === "fill") paint["fill-color"] = c.urban; else if (l.type === "line") paint["line-color"] = c.road; }
      else if (sl === "transportation" && l.type === "line") {
        const f = JSON.stringify(l.filter || "");
        if (/rail|transit/.test(f) || lid.includes("rail")) paint["line-color"] = c.rail;
        else if (lid.includes("casing") || lid.includes("case")) paint["line-color"] = c.casing;
        else if (/motorway|trunk|primary/.test(f)) paint["line-color"] = c.major;
        else paint["line-color"] = c.road;
        if (/path|track|pedestrian/.test(f)) paint["line-opacity"] = 0.5;
      }
      if (l.type === "symbol") {
        delete layout["icon-image"];
        paint["text-color"] = sl === "water_name" || sl === "waterway" ? c.waterText : c.text;
        paint["text-halo-color"] = c.halo; paint["text-halo-width"] = 1.4; paint["text-halo-blur"] = 0.3;
        if (sl === "transportation_name") paint["text-opacity"] = 0.75;
      }
      layers.push(l);
    }
    style.layers = layers;
    // Shaded relief sits above land cover and under water, roads and names.
    if (opts.terrain) {
      style.sources.relief = { type: "raster-dem", tiles: [opts.terrain], encoding: opts.terrainEncoding || "terrarium", tileSize: 256, maxzoom: 14, attribution: opts.terrainAttribution };
      const at = Math.max(0, layers.findIndex((l) => l["source-layer"] === "water"));
      layers.splice(at, 0, { id: "relief", type: "hillshade", source: "relief",
        paint: { "hillshade-shadow-color": c.shade, "hillshade-highlight-color": c.highlight, "hillshade-accent-color": c.shade, "hillshade-exaggeration": c.relief, "hillshade-illumination-direction": 315 } });
    }
    if (opts.attribution) for (const s of Object.values(style.sources)) if (s.type === "vector") s.attribution = opts.attribution;
    return style;
  }

  // Satellite imagery (a raster tile source, { url, attribution, maxNativeZoom }) with every sea, lake and river
  // tinted from the same open vector tiles. Esri's mosaic joins captures from different days, and at sea the seams
  // (haze, sun glare) show as hard edges. A tint, not solid paint: solid made big stretches of sea a dead flat block
  //, while a tint evens out the captures and keeps the water's texture. No outline:
  // vector polygons are cut at tile edges, so a stroke draws a grid.
  const SEA = "#0f2433";
  function satellite(base, imagery, opts = {}) {
    const [key, vec] = Object.entries(base.sources).find(([, x]) => x.type === "vector");
    return {
      version: 8, glyphs: base.glyphs, sprite: base.sprite,
      sources: {
        [key]: { ...vec, ...(opts.attribution ? { attribution: opts.attribution } : {}) },
        imagery: { type: "raster", tiles: [imagery.url], tileSize: 256, maxzoom: imagery.maxNativeZoom || 19, attribution: imagery.attribution },
      },
      layers: [
        { id: "background", type: "background", paint: { "background-color": SEA } },
        { id: "imagery", type: "raster", source: "imagery", paint: { "raster-fade-duration": 0 } },
        { id: "sea", type: "fill", source: key, "source-layer": "water", paint: { "fill-color": SEA, "fill-opacity": opts.seaTint ?? 0.62, "fill-antialias": false } },
      ],
    };
  }

  return { LOOKS, build, satellite };
})();
