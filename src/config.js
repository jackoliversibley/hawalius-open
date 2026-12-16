// Settings for this copy of the app. Trips themselves live in trips/, one JSON file each.
window.TRAVEL_CONFIG = {
  title: "Travel memories",
  defaultMode: "satellite",
  // How much ground a stop shows when it opens, so every stop opens at the same height.
  stopSpanKm: 30,
  layers: {
    // Satellite: Esri World Imagery (sharpest, city-level detail), with the app's own town labels on top (Esri's
    // label tiles came out large and blurry over the imagery).
    // (CARTO's free basemaps now need an API key and draw "API KEY REQUIRED" on every tile, so Esri serves both views.)
    // Esri's terms: https://www.esri.com/en-us/legal/terms/full-master-agreement (personal, non-commercial use with
    // attribution). For a fully open alternative, use EOX Sentinel-2 cloudless (CC BY 4.0) as in imagery below.
    satellite: {
      url: "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
      attribution: 'Imagery &copy; Esri, Maxar, Earthstar Geographics &middot; Labels &copy; Esri, HERE, Garmin',
    },
    // Map: Esri's plain canvas (light grey by day, dark grey at night), with its matching labels on top.
    map: {
      url: {
        light: "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}",
        dark: "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}",
      },
      labels: {
        light: "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Reference/MapServer/tile/{z}/{y}/{x}",
        dark: "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}",
      },
      maxNativeZoom: 16,
      attribution: 'Map &copy; Esri, HERE, Garmin, &copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    },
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
