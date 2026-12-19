// Runs in the page's head, before anything is drawn. The globe is the home page, but its code and the
// trips arrive a moment after the page does, and in that moment the map used to show and then jump to the globe on
// every reload. With no trip or stop in the address, this covers the map in the globe's own dark space until the
// globe opens (app.js takes the cover off).
if (!location.hash.slice(1)) document.documentElement.classList.add("tm-home-boot");
