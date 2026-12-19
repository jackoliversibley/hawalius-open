// What the globe's travel stats count against (src/globe.js), keyed by the country names in public/geo/world.json
// (Natural Earth). Loaded with the globe.
//
// UN: the 193 member states of the United Nations. Places that aren't members (Taiwan, Kosovo, Hong Kong, Greenland,
// Puerto Rico and so on) still count as countries you've been to, just not towards "of the UN's 193".
// CONTINENTS: the usual seven. Russia counts as Europe, Turkey and the Caucasus as Asia, Cyprus as Europe, and the
// islands round Antarctica as Antarctica.
// PEOPLE: how many live in each country, for "of the world's people".
// CO2: a rough footprint per km for each way of travelling, in kg CO2e, from the UK government's conversion factors
// (DESNZ). Flights are per passenger, with the warming from contrails and so on at high altitude included, and the
// rate depends on the flight's length. Cars, electric cars and campervans count the whole vehicle, however many were
// in it. Walking and anything marked other count nothing.
window.TM_WORLD = (function () {
  const UN = [
    // Africa
    "Algeria", "Angola", "Benin", "Botswana", "Burkina Faso", "Burundi", "Cabo Verde", "Cameroon", "Central African Rep.", "Chad",
    "Comoros", "Congo", "Dem. Rep. Congo", "Côte d'Ivoire", "Djibouti", "Egypt", "Eq. Guinea", "Eritrea", "eSwatini", "Ethiopia",
    "Gabon", "Gambia", "Ghana", "Guinea", "Guinea-Bissau", "Kenya", "Lesotho", "Liberia", "Libya", "Madagascar", "Malawi", "Mali",
    "Mauritania", "Mauritius", "Morocco", "Mozambique", "Namibia", "Niger", "Nigeria", "Rwanda", "São Tomé and Principe", "Senegal",
    "Seychelles", "Sierra Leone", "Somalia", "South Africa", "S. Sudan", "Sudan", "Tanzania", "Togo", "Tunisia", "Uganda", "Zambia",
    "Zimbabwe",
    // Asia
    "Afghanistan", "Armenia", "Azerbaijan", "Bahrain", "Bangladesh", "Bhutan", "Brunei", "Cambodia", "China", "Cyprus", "Georgia",
    "India", "Indonesia", "Iran", "Iraq", "Israel", "Japan", "Jordan", "Kazakhstan", "Kuwait", "Kyrgyzstan", "Laos", "Lebanon",
    "Malaysia", "Maldives", "Mongolia", "Myanmar", "Nepal", "North Korea", "Oman", "Pakistan", "Philippines", "Qatar", "Saudi Arabia",
    "Singapore", "South Korea", "Sri Lanka", "Syria", "Tajikistan", "Thailand", "Timor-Leste", "Turkey", "Turkmenistan",
    "United Arab Emirates", "Uzbekistan", "Vietnam", "Yemen",
    // Europe
    "Albania", "Andorra", "Austria", "Belarus", "Belgium", "Bosnia and Herz.", "Bulgaria", "Croatia", "Czechia", "Denmark", "Estonia",
    "Finland", "France", "Germany", "Greece", "Hungary", "Iceland", "Ireland", "Italy", "Latvia", "Liechtenstein", "Lithuania",
    "Luxembourg", "Malta", "Moldova", "Monaco", "Montenegro", "Netherlands", "North Macedonia", "Norway", "Poland", "Portugal",
    "Romania", "Russia", "San Marino", "Serbia", "Slovakia", "Slovenia", "Spain", "Sweden", "Switzerland", "Ukraine", "United Kingdom",
    // The Americas
    "Antigua and Barb.", "Argentina", "Bahamas", "Barbados", "Belize", "Bolivia", "Brazil", "Canada", "Chile", "Colombia", "Costa Rica",
    "Cuba", "Dominica", "Dominican Rep.", "Ecuador", "El Salvador", "Grenada", "Guatemala", "Guyana", "Haiti", "Honduras", "Jamaica",
    "Mexico", "Nicaragua", "Panama", "Paraguay", "Peru", "St. Kitts and Nevis", "Saint Lucia", "St. Vin. and Gren.", "Suriname",
    "Trinidad and Tobago", "United States of America", "Uruguay", "Venezuela",
    // Oceania
    "Australia", "Fiji", "Kiribati", "Marshall Is.", "Micronesia", "Nauru", "New Zealand", "Palau", "Papua New Guinea", "Samoa",
    "Solomon Is.", "Tonga", "Tuvalu", "Vanuatu",
  ];
  const by = {
    Africa: ["Algeria", "Angola", "Benin", "Bir Tawil", "Botswana", "Burkina Faso", "Burundi", "Cabo Verde", "Cameroon", "Central African Rep.",
      "Chad", "Comoros", "Congo", "Dem. Rep. Congo", "Côte d'Ivoire", "Djibouti", "Egypt", "Eq. Guinea", "Eritrea", "eSwatini", "Ethiopia",
      "Gabon", "Gambia", "Ghana", "Guinea", "Guinea-Bissau", "Kenya", "Lesotho", "Liberia", "Libya", "Madagascar", "Malawi", "Mali",
      "Mauritania", "Mauritius", "Morocco", "Mozambique", "Namibia", "Niger", "Nigeria", "Rwanda", "Saint Helena", "São Tomé and Principe",
      "Senegal", "Seychelles", "Sierra Leone", "Somalia", "Somaliland", "South Africa", "S. Sudan", "Sudan", "Tanzania", "Togo", "Tunisia",
      "Uganda", "W. Sahara", "Zambia", "Zimbabwe"],
    Antarctica: ["Antarctica", "Fr. S. Antarctic Lands", "Heard I. and McDonald Is.", "S. Geo. and the Is."],
    Asia: ["Afghanistan", "Armenia", "Azerbaijan", "Bahrain", "Baikonur", "Bangladesh", "Bhutan", "Br. Indian Ocean Ter.", "Brunei", "Cambodia",
      "China", "Georgia", "Hong Kong", "India", "Indian Ocean Ter.", "Indonesia", "Iran", "Iraq", "Israel", "Japan", "Jordan", "Kazakhstan",
      "Kuwait", "Kyrgyzstan", "Laos", "Lebanon", "Macao", "Malaysia", "Maldives", "Mongolia", "Myanmar", "Nepal", "North Korea", "Oman",
      "Pakistan", "Palestine", "Philippines", "Qatar", "Saudi Arabia", "Scarborough Reef", "Siachen Glacier", "Singapore", "South Korea",
      "Spratly Is.", "Sri Lanka", "Syria", "Taiwan", "Tajikistan", "Thailand", "Timor-Leste", "Turkey", "Turkmenistan",
      "United Arab Emirates", "Uzbekistan", "Vietnam", "Yemen"],
    Europe: ["Akrotiri", "Åland", "Albania", "Andorra", "Austria", "Belarus", "Belgium", "Bosnia and Herz.", "Bulgaria", "Croatia", "Cyprus",
      "Cyprus U.N. Buffer Zone", "Czechia", "Denmark", "Dhekelia", "Estonia", "Faeroe Is.", "Finland", "France", "Germany", "Gibraltar",
      "Greece", "Guernsey", "Hungary", "Iceland", "Ireland", "Isle of Man", "Italy", "Jersey", "Kosovo", "Latvia", "Liechtenstein",
      "Lithuania", "Luxembourg", "Malta", "Moldova", "Monaco", "Montenegro", "N. Cyprus", "Netherlands", "North Macedonia", "Norway",
      "Poland", "Portugal", "Romania", "Russia", "San Marino", "Serbia", "Slovakia", "Slovenia", "Spain", "Sweden", "Switzerland", "Ukraine",
      "United Kingdom", "Vatican"],
    "North America": ["Anguilla", "Antigua and Barb.", "Aruba", "Bahamas", "Bajo Nuevo Bank", "Barbados", "Belize", "Bermuda",
      "British Virgin Is.", "Canada", "Cayman Is.", "Clipperton I.", "Costa Rica", "Cuba", "Curaçao", "Dominica", "Dominican Rep.",
      "El Salvador", "Greenland", "Grenada", "Guatemala", "Haiti", "Honduras", "Jamaica", "Mexico", "Montserrat", "Nicaragua", "Panama",
      "Puerto Rico", "Saint Lucia", "Serranilla Bank", "Sint Maarten", "St-Barthélemy", "St-Martin", "St. Kitts and Nevis",
      "St. Pierre and Miquelon", "St. Vin. and Gren.", "Trinidad and Tobago", "Turks and Caicos Is.", "U.S. Virgin Is.",
      "United States of America", "USNB Guantanamo Bay"],
    "South America": ["Argentina", "Bolivia", "Brazil", "Brazilian I.", "Chile", "Colombia", "Ecuador", "Falkland Is.", "Guyana",
      "Paraguay", "Peru", "Southern Patagonian Ice Field", "Suriname", "Uruguay", "Venezuela"],
    Oceania: ["American Samoa", "Ashmore and Cartier Is.", "Australia", "Cook Is.", "Coral Sea Is.", "Fiji", "Fr. Polynesia", "Guam",
      "Kiribati", "Marshall Is.", "Micronesia", "N. Mariana Is.", "Nauru", "New Caledonia", "New Zealand", "Niue", "Norfolk Island",
      "Palau", "Papua New Guinea", "Pitcairn Is.", "Samoa", "Solomon Is.", "Tonga", "Tuvalu", "U.S. Minor Outlying Is.", "Vanuatu",
      "Wallis and Futuna Is."],
  };
  // People in each country, in millions (UN World Population Prospects, 2024, rounded), and the world's.
  const PEOPLE = {
    "Afghanistan": 42.6, "Albania": 2.8, "Algeria": 46.8, "Andorra": 0.08, "Angola": 37.9, "Antigua and Barb.": 0.09,
    "Argentina": 45.7, "Armenia": 2.97, "Australia": 26.7, "Austria": 9.1, "Azerbaijan": 10.3, "Bahamas": 0.4,
    "Bahrain": 1.6, "Bangladesh": 173.6, "Barbados": 0.28, "Belarus": 9.1, "Belgium": 11.8, "Belize": 0.42, "Benin": 14.5,
    "Bhutan": 0.79, "Bolivia": 12.4, "Bosnia and Herz.": 3.2, "Botswana": 2.5, "Brazil": 211.9, "Brunei": 0.46,
    "Bulgaria": 6.8, "Burkina Faso": 23.5, "Burundi": 14, "Cabo Verde": 0.52, "Cambodia": 17.6, "Cameroon": 29.1,
    "Canada": 39.7, "Central African Rep.": 5.3, "Chad": 20.3, "Chile": 19.8, "China": 1419.3, "Colombia": 52.9,
    "Comoros": 0.87, "Congo": 6.3, "Dem. Rep. Congo": 109.3, "Costa Rica": 5.1, "Côte d'Ivoire": 31.9, "Croatia": 3.9,
    "Cuba": 11, "Cyprus": 0.96, "Czechia": 10.7, "Denmark": 6, "Djibouti": 1.2, "Dominica": 0.07, "Dominican Rep.": 11.4,
    "Ecuador": 18.1, "Egypt": 116.5, "El Salvador": 6.3, "Eq. Guinea": 1.9, "Eritrea": 3.5, "Estonia": 1.36,
    "eSwatini": 1.24, "Ethiopia": 132.1, "Fiji": 0.93, "Finland": 5.6, "France": 66.5, "Gabon": 2.5, "Gambia": 2.8,
    "Georgia": 3.8, "Germany": 84.6, "Ghana": 34.4, "Greece": 10, "Grenada": 0.12, "Guatemala": 18.4, "Guinea": 14.8,
    "Guinea-Bissau": 2.2, "Guyana": 0.83, "Haiti": 11.8, "Honduras": 10.8, "Hungary": 9.7, "Iceland": 0.39, "India": 1450.9,
    "Indonesia": 283.5, "Iran": 91.6, "Iraq": 46, "Ireland": 5.3, "Israel": 9.4, "Italy": 59.3, "Jamaica": 2.8,
    "Japan": 123.8, "Jordan": 11.6, "Kazakhstan": 20.6, "Kenya": 56.4, "Kiribati": 0.13, "Kuwait": 4.9, "Kyrgyzstan": 7.2,
    "Laos": 7.8, "Latvia": 1.87, "Lebanon": 5.8, "Lesotho": 2.3, "Liberia": 5.6, "Libya": 7.4, "Liechtenstein": 0.04,
    "Lithuania": 2.87, "Luxembourg": 0.67, "Madagascar": 31.9, "Malawi": 21.7, "Malaysia": 35.6, "Maldives": 0.53,
    "Mali": 24.5, "Malta": 0.54, "Marshall Is.": 0.04, "Mauritania": 5.2, "Mauritius": 1.27, "Mexico": 130.9,
    "Micronesia": 0.11, "Moldova": 3, "Monaco": 0.04, "Mongolia": 3.5, "Montenegro": 0.64, "Morocco": 38.1,
    "Mozambique": 34.6, "Myanmar": 54.5, "Namibia": 3, "Nauru": 0.01, "Nepal": 29.7, "Netherlands": 18.2,
    "New Zealand": 5.2, "Nicaragua": 7, "Niger": 27, "Nigeria": 232.7, "North Korea": 26.5, "North Macedonia": 1.8,
    "Norway": 5.6, "Oman": 5.3, "Pakistan": 251.3, "Palau": 0.02, "Panama": 4.5, "Papua New Guinea": 10.6, "Paraguay": 6.9,
    "Peru": 34.2, "Philippines": 115.8, "Poland": 38.5, "Portugal": 10.4, "Qatar": 3, "Romania": 19, "Russia": 144.8,
    "Rwanda": 14.3, "St. Kitts and Nevis": 0.05, "Saint Lucia": 0.18, "St. Vin. and Gren.": 0.1, "Samoa": 0.22,
    "San Marino": 0.03, "São Tomé and Principe": 0.24, "Saudi Arabia": 33.9, "Senegal": 18.5, "Serbia": 6.7,
    "Seychelles": 0.13, "Sierra Leone": 8.6, "Singapore": 5.8, "Slovakia": 5.5, "Slovenia": 2.1, "Solomon Is.": 0.82,
    "Somalia": 12.4, "South Africa": 64, "South Korea": 51.7, "S. Sudan": 11.9, "Spain": 47.9, "Sri Lanka": 23.1,
    "Sudan": 50.4, "Suriname": 0.63, "Sweden": 10.6, "Switzerland": 8.9, "Syria": 24.7, "Tajikistan": 10.6,
    "Tanzania": 68.6, "Thailand": 71.7, "Timor-Leste": 1.4, "Togo": 9.5, "Tonga": 0.1, "Trinidad and Tobago": 1.5,
    "Tunisia": 12.3, "Turkey": 87.5, "Turkmenistan": 7.5, "Tuvalu": 0.01, "Uganda": 50, "Ukraine": 38,
    "United Arab Emirates": 11, "United Kingdom": 69.1, "United States of America": 345.4, "Uruguay": 3.4,
    "Uzbekistan": 36.4, "Vanuatu": 0.33, "Venezuela": 28.4, "Vietnam": 101, "Yemen": 40.6, "Zambia": 21.3, "Zimbabwe": 16.6,
    "Taiwan": 23.4, "Hong Kong": 7.4, "Macao": 0.71, "Kosovo": 1.6, "Palestine": 5.5, "Puerto Rico": 3.2, "W. Sahara": 0.59,
    "Somaliland": 5.7, "N. Cyprus": 0.38, "Greenland": 0.056, "New Caledonia": 0.29, "Fr. Polynesia": 0.28, "Guam": 0.17,
    "Curaçao": 0.19, "Aruba": 0.11, "Jersey": 0.1, "Guernsey": 0.064, "Isle of Man": 0.084, "Faeroe Is.": 0.055,
    "Bermuda": 0.064, "Cayman Is.": 0.07, "Gibraltar": 0.033, "American Samoa": 0.045, "N. Mariana Is.": 0.044,
    "U.S. Virgin Is.": 0.1, "British Virgin Is.": 0.03, "Turks and Caicos Is.": 0.046, "Sint Maarten": 0.044,
    "St-Martin": 0.032, "Åland": 0.03, "Vatican": 0.0008,
  };
  const WORLD_PEOPLE = 8161;
  const CO2 = { campervan: 0.25, car: 0.17, road: 0.17, ev: 0.05, bus: 0.05, train: 0.035, ferry: 0.11, boat: 0.11, walk: 0, other: 0 };
  // A flight's rate by its length: domestic, short haul (up to 3,700 km) and long haul.
  const flightCo2 = (km) => (km < 500 ? 0.25 : km < 3700 ? 0.16 : 0.15);
  const continentOf = {};
  for (const [c, list] of Object.entries(by)) for (const n of list) continentOf[n] = c;
  return { UN: new Set(UN), continentOf, continents: Object.keys(by), people: PEOPLE, worldPeople: WORLD_PEOPLE, co2: CO2, flightCo2 };
})();
