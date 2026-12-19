// Settings for this copy of the app. Trips themselves live in trips/, one JSON file each.
window.TRAVEL_CONFIG = {
  title: "Travel memories",
  // The map style a visitor sees until they pick one in the layers menu: "atlas", "terrain", "clean", "night" or
  // "satellite". "auto" is Atlas in light mode and Night in dark mode.
  defaultMode: "auto",
  // How much ground a stop shows when it opens, so every stop opens at the same height.
  stopSpanKm: 12,
  layers: {
    // Satellite: Esri World Imagery (sharpest, city-level detail).
    // Esri's terms: https://www.esri.com/en-us/legal/terms/full-master-agreement (personal, non-commercial use with
    // attribution). BEFORE ANY COMMERCIAL USE, buy a licence or switch to open imagery such as EOX Sentinel-2
    // cloudless 2016 (CC BY 4.0), as in imagery below.
    satellite: {
      url: "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
      attribution: 'Imagery &copy; Esri, Maxar, Earthstar Geographics &middot; Labels &copy; Esri, HERE, Garmin',
    },
  },
  // The designed maps (src/mapstyles.js) recolour these open vector styles and add shaded relief from the elevation
  // tiles. OpenFreeMap: free, commercial use allowed, no key (https://openfreemap.org). To self-host, point the
  // styles at your own OpenFreeMap or PMTiles copy. Terrain Tiles on AWS (Mapzen/Tilezen): open data with credit,
  // https://github.com/tilezen/joerd/blob/master/docs/attribution.md.
  vector: {
    styles: { liberty: "https://tiles.openfreemap.org/styles/liberty", positron: "https://tiles.openfreemap.org/styles/positron" },
    terrain: "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png",
    attribution: '<a href="https://openfreemap.org">OpenFreeMap</a> &copy; <a href="https://www.openmaptiles.org/">OpenMapTiles</a> Data from <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
    terrainAttribution: 'Relief: <a href="https://github.com/tilezen/joerd/blob/master/docs/attribution.md">Terrain Tiles</a>',
  },
  // Where npm run imagery downloads satellite tiles to bake into offline previews. Sentinel-2 cloudless 2016 by
  // EOX IT Services GmbH, CC BY 4.0 (contains modified Copernicus Sentinel data 2016).
  imagery: {
    url: "https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless_3857/default/g/{z}/{y}/{x}.jpg",
    maxZoom: 14,
    attribution: '<a href="https://s2maps.eu">Sentinel-2 cloudless</a> by EOX IT Services GmbH (contains modified Copernicus Sentinel data 2016)',
  },
  offlineAttribution: 'Map data <a href="https://www.naturalearthdata.com">Natural Earth</a>',
};
