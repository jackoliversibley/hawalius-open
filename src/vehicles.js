// Vehicle designs for journeys. Each mode has a few designs; the first is the default.
// Every design has up to three colour zones (c1 main, c2 accent, c3 trim) that people can recolour.
// Ground vehicles are drawn side-on facing right in a 64x40 box (trains 72x40); aircraft from above, nose up, in 48x48.
// Shared classes: c1 c2 c3 (colour zones), glass, wheel, hub, ink (outline only), rail.
const VEHICLES = (() => {
  const W = (x, y, r = 5) => `<circle class="wheel" cx="${x}" cy="${y}" r="${r}"/><circle class="hub" cx="${x}" cy="${y}" r="${r * 0.4}"/>`;
  const svg = (body, box = "0 0 64 40") => `<svg viewBox="${box}" aria-hidden="true">${body}</svg>`;
  const T = (body) => svg(body, "0 0 72 40");
  const A = (body) => svg(body, "0 0 48 48");
  return {
    campervan: [
      { id: "poptop", name: "Pop-top van", colours: ["#F4F1E8", "#B4441C", "#B4441C"],
        svg: svg(`<path class="c2" d="M14 12 L22 3 L46 7 L46 12 Z"/><rect class="c1" x="4" y="11" width="52" height="19" rx="6"/><path class="c1" d="M50 13 Q60 15 60 24 L60 27 Q60 30 56 30 L50 30 Z"/><rect class="c3" x="4" y="22" width="56" height="3"/><rect class="glass" x="44" y="14" width="10" height="7" rx="2"/><rect class="glass" x="10" y="14" width="13" height="6" rx="1.5"/><rect class="glass" x="26" y="14" width="14" height="6" rx="1.5"/>${W(16, 31)}${W(48, 31)}`) },
      { id: "retro", name: "Retro camper", colours: ["#7FB7A8", "#F4F1E8", "#F4F1E8"],
        svg: svg(`<path class="c1" d="M6 18 Q6 7 16 7 L48 7 Q58 7 59 18 L60 28 Q60 31 57 31 L7 31 Q5 31 5 28 Z"/><path class="c3" d="M6 18 Q6 7 16 7 L48 7 Q58 7 59 18 Z"/><path class="c2" d="M52 31 L52 22 L59 19 L60 28 Q60 31 57 31 Z"/><rect class="glass" x="10" y="10" width="8" height="6" rx="1.5"/><rect class="glass" x="21" y="10" width="8" height="6" rx="1.5"/><rect class="glass" x="32" y="10" width="8" height="6" rx="1.5"/><path class="glass" d="M44 10 L53 10 Q56 11 57 16 L44 16 Z"/><path class="c2" d="M50 25 L60 21 L60 23 L50 27 Z"/>${W(16, 31)}${W(48, 31)}`) },
      { id: "hightop", name: "High-top van", colours: ["#FFFFFF", "#2F4250", "#B4441C"],
        svg: svg(`<path class="c2" d="M6 12 L8 3 L44 3 L46 12 Z"/><rect class="c1" x="4" y="11" width="44" height="19" rx="3"/><path class="c1" d="M46 11 L52 11 Q60 15 60 24 L60 30 L46 30 Z"/><rect class="c3" x="4" y="23" width="56" height="2.5"/><path class="glass" d="M48 13 L52 13 Q57 15 58 20 L48 20 Z"/><rect class="glass" x="9" y="14" width="12" height="6" rx="1.5"/><rect class="glass" x="25" y="14" width="12" height="6" rx="1.5"/>${W(14, 31)}${W(50, 31)}`) },
      { id: "motorhome", name: "Motorhome", colours: ["#F4F1E8", "#2F4250", "#B4441C"],
        svg: svg(`<rect class="c1" x="2" y="4" width="44" height="26" rx="3"/><path class="c1" d="M36 4 L54 4 Q58 4 58 9 L58 12 L36 12 Z"/><path class="c1" d="M44 12 L54 12 Q61 15 61 24 L61 30 L44 30 Z"/><path class="c2" d="M2 20 L61 20 L61 23 L2 23 Z"/><path class="c3" d="M2 25 L61 25 L61 26.5 L2 26.5 Z"/><path class="glass" d="M48 14 L54 14 Q59 16 59 20 L48 20 Z"/><rect class="glass" x="7" y="8" width="10" height="7" rx="1.5"/><rect class="glass" x="22" y="8" width="8" height="7" rx="1.5"/><rect class="glass" x="40" y="6" width="12" height="4" rx="1"/>${W(12, 31)}${W(50, 31)}`) },
      { id: "rooftent", name: "Car with roof tent", colours: ["#3F5A3A", "#E0A23B", "#2B2B2B"],
        svg: svg(`<path class="c2" d="M12 14 L20 2 L44 2 L44 14 Z"/><path class="c3" d="M10 14 L46 14 L46 15.5 L10 15.5 Z"/><path class="c1" d="M4 29 L4 21 Q4 17 9 16 L46 16 L54 21 Q60 22 60 26 L60 29 Z"/><path class="glass" d="M10 18 L22 18 L22 22 L10 22 Z M25 18 L37 18 L37 22 L25 22 Z M40 18 L45 18 L51 22 L40 22 Z"/><path class="c3" d="M3 27 L10 27 L10 30 L3 30 Z M54 27 L61 27 L61 30 L54 30 Z"/>${W(16, 30)}${W(48, 30)}`) },
    ],
    car: [
      { id: "hatch", name: "Hatchback", colours: ["#DCE5EC", "#B4441C", "#2B2B2B"],
        svg: svg(`<path class="c1" d="M6 28 L6 22 Q6 19 10 18 L20 17 L28 9 L44 9 L52 17 Q60 18 60 23 L60 28 Z"/><path class="glass" d="M23 17 L30 11 L36 11 L36 17 Z M39 17 L39 11 L43 11 L49 17 Z"/><rect class="c2" x="6" y="22" width="54" height="2"/><path class="c3" d="M4 26 L10 26 L10 29 L4 29 Z M56 26 L62 26 L62 29 L56 29 Z"/>${W(18, 29)}${W(48, 29)}`) },
      { id: "saloon", name: "Saloon", colours: ["#2F4250", "#DCE5EC", "#BBBBBB"],
        svg: svg(`<path class="c1" d="M3 28 L3 22 Q3 19 8 18 L18 17 L26 10 L42 10 L50 17 L58 18 Q62 19 62 23 L62 28 Z"/><path class="glass" d="M21 17 L27 12 L33 12 L33 17 Z M36 17 L36 12 L41 12 L47 17 Z"/><rect class="c2" x="3" y="21" width="59" height="1.5"/><path class="c3" d="M1 26 L8 26 L8 29 L1 29 Z M57 26 L63 26 L63 29 L57 29 Z"/>${W(15, 29)}${W(50, 29)}`) },
      { id: "estate", name: "Estate", colours: ["#8E2F2B", "#F4F1E8", "#2B2B2B"],
        svg: svg(`<path class="c1" d="M4 28 L4 13 Q4 10 8 10 L40 10 L50 17 Q60 18 60 23 L60 28 Z"/><path class="glass" d="M8 12 L19 12 L19 17 L8 17 Z M22 12 L34 12 L34 17 L22 17 Z M37 12 L40 12 L47 17 L37 17 Z"/><path class="c3" d="M8 8 L38 8 L38 9.5 L8 9.5 Z"/><rect class="c2" x="4" y="21" width="56" height="2"/>${W(16, 29)}${W(48, 29)}`) },
      { id: "fourbyfour", name: "4x4", colours: ["#C9B68A", "#2B2B2B", "#F4F1E8"],
        svg: svg(`<path class="c1" d="M5 29 L5 10 Q5 7 8 7 L42 7 L48 15 L58 16 Q61 17 61 21 L61 29 Z"/><path class="glass" d="M9 10 L20 10 L20 16 L9 16 Z M23 10 L34 10 L34 16 L23 16 Z M37 10 L41 10 L46 16 L37 16 Z"/><rect class="c2" x="5" y="20" width="56" height="3"/><path class="c3" d="M8 5 L40 5 L40 7 L8 7 Z"/><circle class="wheel" cx="3" cy="19" r="4"/>${W(16, 30, 5.5)}${W(50, 30, 5.5)}`) },
      { id: "convertible", name: "Convertible", colours: ["#E0A23B", "#2B2B2B", "#F4F1E8"],
        svg: svg(`<path class="c1" d="M3 28 L3 21 Q3 18 8 17 L26 17 L34 17 L42 17 L44 15 L48 17 Q61 18 61 23 L61 28 Z"/><path class="glass" d="M40 17 L43 11 L45 11 L44 17 Z"/><path class="c3" d="M22 17 Q24 12 28 12 Q32 12 33 17 Z"/><rect class="c2" x="3" y="22" width="58" height="2"/>${W(15, 29)}${W(50, 29)}`) },
    ],
    bus: [
      { id: "coach", name: "Coach", colours: ["#F2C230", "#2F4250", "#2F4250"],
        svg: svg(`<rect class="c1" x="2" y="6" width="60" height="25" rx="4"/><rect class="c2" x="2" y="22" width="60" height="3"/><path class="c3" d="M2 28 L62 28 L62 29 Q62 31 60 31 L4 31 Q2 31 2 29 Z"/><g class="glass"><rect x="6" y="10" width="9" height="8" rx="1"/><rect x="18" y="10" width="9" height="8" rx="1"/><rect x="30" y="10" width="9" height="8" rx="1"/><rect x="42" y="10" width="9" height="8" rx="1"/><rect x="54" y="10" width="6" height="12" rx="1"/></g>${W(14, 32)}${W(50, 32)}`) },
      { id: "doubledecker", name: "Double-decker", colours: ["#C8352B", "#F4F1E8", "#2B2B2B"],
        svg: svg(`<rect class="c1" x="4" y="1" width="56" height="30" rx="4"/><rect class="c2" x="4" y="15" width="56" height="2"/><path class="c3" d="M8 1 L56 1 Q60 1 60 4 L4 4 Q4 1 8 1 Z"/><g class="glass"><rect x="8" y="6" width="9" height="7" rx="1"/><rect x="20" y="6" width="9" height="7" rx="1"/><rect x="32" y="6" width="9" height="7" rx="1"/><rect x="44" y="6" width="13" height="7" rx="1"/><rect x="8" y="19" width="9" height="6" rx="1"/><rect x="20" y="19" width="9" height="6" rx="1"/><rect x="32" y="19" width="9" height="6" rx="1"/><rect x="50" y="19" width="7" height="10" rx="1"/></g>${W(15, 32)}${W(49, 32)}`) },
      { id: "minibus", name: "Minibus", colours: ["#FFFFFF", "#3C7DBF", "#2B2B2B"],
        svg: svg(`<path class="c1" d="M6 30 L6 8 Q6 5 9 5 L44 5 Q48 5 50 9 L54 15 Q60 17 60 22 L60 30 Z"/><g class="glass"><rect x="10" y="9" width="8" height="7" rx="1"/><rect x="21" y="9" width="8" height="7" rx="1"/><rect x="32" y="9" width="8" height="7" rx="1"/><path d="M43 9 L47 9 L52 16 L43 16 Z"/></g><rect class="c2" x="6" y="20" width="54" height="3"/><path class="c3" d="M4 27 L60 27 L60 30 L4 30 Z"/>${W(16, 31)}${W(48, 31)}`) },
      { id: "sleeper", name: "Sleeper bus", colours: ["#F4F1E8", "#2C8C7A", "#B4441C"],
        svg: svg(`<rect class="c1" x="1" y="4" width="62" height="27" rx="4"/><path class="c2" d="M1 22 Q20 14 40 20 Q52 24 63 18 L63 26 L1 26 Z"/><path class="c3" d="M1 26 L63 26 L63 27.5 L1 27.5 Z"/><g class="glass"><rect x="5" y="7" width="7" height="5" rx="1"/><rect x="14" y="7" width="7" height="5" rx="1"/><rect x="23" y="7" width="7" height="5" rx="1"/><rect x="32" y="7" width="7" height="5" rx="1"/><rect x="41" y="7" width="7" height="5" rx="1"/><rect x="5" y="14" width="7" height="4" rx="1"/><rect x="14" y="14" width="7" height="4" rx="1"/><rect x="23" y="14" width="7" height="4" rx="1"/><rect x="32" y="14" width="7" height="4" rx="1"/><rect x="51" y="7" width="10" height="13" rx="1.5"/></g>${W(12, 32)}${W(24, 32)}${W(52, 32)}`) },
      { id: "songthaew", name: "Shared pickup", colours: ["#C8352B", "#2F4250", "#F4F1E8"],
        svg: svg(`<path class="c2" d="M4 8 Q4 5 7 5 L38 5 L38 9 L4 9 Z"/><path class="c3" d="M5 9 L5 22 M15 9 L15 22 M26 9 L26 22 M37 9 L37 22" stroke-width="2"/><path class="c1" d="M3 30 L3 21 L40 21 L40 11 L50 11 L55 18 Q61 19 61 23 L61 30 Z"/><path class="glass" d="M42 13 L49 13 L53 18 L42 18 Z"/><g class="glass"><rect x="6" y="12" width="8" height="6" rx="1" opacity="0.5"/><rect x="16" y="12" width="9" height="6" rx="1" opacity="0.5"/><rect x="27" y="12" width="9" height="6" rx="1" opacity="0.5"/></g>${W(14, 31)}${W(50, 31)}`) },
    ],
    train: [
      { id: "electric", name: "Electric train", colours: ["#DCE5EC", "#2F4250", "#B4441C"],
        svg: T(`<path class="rail" d="M0 35.5 H72"/><path class="ink" d="M24 10 L30 3 M30 3 L36 10"/><rect class="c1" x="1" y="10" width="33" height="20" rx="3"/><path class="c1" d="M37 10 L58 10 Q70 12 70 26 L70 30 L37 30 Z"/><rect class="c2" x="1" y="22" width="69" height="3"/><rect class="c3" x="1" y="26" width="69" height="1.5"/><g class="glass"><rect x="5" y="14" width="7" height="6" rx="1"/><rect x="15" y="14" width="7" height="6" rx="1"/><rect x="25" y="14" width="6" height="6" rx="1"/><rect x="40" y="14" width="7" height="6" rx="1"/><rect x="50" y="14" width="6" height="6" rx="1"/><path d="M59 14 L63 14 Q67 16 68 20 L59 20 Z"/></g>${W(7, 31.5, 3)}${W(27, 31.5, 3)}${W(43, 31.5, 3)}${W(63, 31.5, 3)}`) },
      { id: "steam", name: "Steam engine", colours: ["#2E4A3B", "#B4441C", "#E0A23B"],
        svg: T(`<path class="rail" d="M0 35.5 H72"/><rect class="c1" x="2" y="14" width="18" height="16" rx="2"/><rect class="c1" x="24" y="6" width="16" height="24" rx="1"/><path class="c3" d="M22 4 L42 4 L42 7 L22 7 Z"/><rect class="c1" x="40" y="13" width="26" height="14" rx="6"/><rect class="c3" x="47" y="13" width="2" height="14"/><rect class="c3" x="56" y="13" width="2" height="14"/><rect class="c1" x="58" y="5" width="5" height="9"/><path class="c3" d="M57 4 L64 4 L64 6 L57 6 Z"/><path class="c2" d="M38 27 L70 27 L70 30 L38 30 Z"/><rect class="glass" x="28" y="10" width="8" height="7" rx="1"/>${W(10, 31, 3.5)}${W(32, 31, 3.5)}${W(46, 30.5, 4.5)}${W(58, 30.5, 4.5)}`) },
      { id: "bullet", name: "High-speed train", colours: ["#F4F1E8", "#2F5DA8", "#2B2B2B"],
        svg: T(`<path class="rail" d="M0 35.5 H72"/><path class="c1" d="M1 30 L1 12 Q1 10 3 10 L44 10 Q58 10 71 26 Q71 30 66 30 Z"/><path class="c2" d="M1 24 L70 24 Q71 26 70 27 L1 27 Z"/><path class="c3" d="M1 15 L48 15 Q54 15 58 19 L1 19 Z"/><g class="glass"><rect x="5" y="15.5" width="6" height="3" rx="1"/><rect x="14" y="15.5" width="6" height="3" rx="1"/><rect x="23" y="15.5" width="6" height="3" rx="1"/><rect x="32" y="15.5" width="6" height="3" rx="1"/></g><path class="glass" d="M50 13 Q57 14 61 19 L52 19 Z"/>${W(8, 31.5, 2.5)}${W(20, 31.5, 2.5)}${W(44, 31.5, 2.5)}${W(56, 31.5, 2.5)}`) },
      { id: "diesel", name: "Diesel engine", colours: ["#E0A23B", "#2B2B2B", "#C8352B"],
        svg: T(`<path class="rail" d="M0 35.5 H72"/><rect class="c1" x="4" y="12" width="46" height="16" rx="2"/><path class="c1" d="M48 6 L64 6 Q68 6 68 10 L68 28 L48 28 Z"/><path class="c2" d="M4 22 L68 22 L68 24 L4 24 Z"/><path class="c3" d="M2 26 L70 26 L70 29 L2 29 Z"/><g class="glass"><rect x="52" y="9" width="5" height="6" rx="1"/><rect x="59" y="9" width="6" height="6" rx="1"/></g><g class="c2"><rect x="10" y="15" width="2" height="5"/><rect x="14" y="15" width="2" height="5"/><rect x="18" y="15" width="2" height="5"/><rect x="34" y="15" width="2" height="5"/><rect x="38" y="15" width="2" height="5"/></g>${W(12, 31, 3.5)}${W(22, 31, 3.5)}${W(50, 31, 3.5)}${W(60, 31, 3.5)}`) },
      { id: "sleeper", name: "Sleeper carriage", colours: ["#2F4250", "#B4441C", "#F4F1E8"],
        svg: T(`<path class="rail" d="M0 35.5 H72"/><path class="c2" d="M3 9 Q3 6 8 6 L64 6 Q69 6 69 9 Z"/><rect class="c1" x="3" y="9" width="66" height="21" rx="1"/><rect class="c3" x="3" y="12" width="66" height="8"/><g class="glass"><rect x="7" y="13" width="7" height="6" rx="1"/><rect x="17" y="13" width="7" height="6" rx="1"/><rect x="27" y="13" width="7" height="6" rx="1"/><rect x="37" y="13" width="7" height="6" rx="1"/><rect x="47" y="13" width="7" height="6" rx="1"/><rect x="58" y="12" width="5" height="14" rx="1"/></g>${W(10, 31.5, 3)}${W(18, 31.5, 3)}${W(54, 31.5, 3)}${W(62, 31.5, 3)}`) },
    ],
    ferry: [
      { id: "carferry", name: "Car ferry", colours: ["#F4F1E8", "#B4441C", "#2F4250"],
        svg: svg(`<path class="c3" d="M2 24 L62 24 L56 33 L8 33 Z"/><rect class="c1" x="14" y="14" width="34" height="10" rx="2"/><rect class="c1" x="20" y="8" width="20" height="7" rx="2"/><rect class="c2" x="40" y="3" width="5" height="8" rx="1"/><path class="c2" d="M4 26 L60 26 L59 28 L5 28 Z"/><g class="glass"><rect x="17" y="17" width="4" height="3"/><rect x="24" y="17" width="4" height="3"/><rect x="31" y="17" width="4" height="3"/><rect x="38" y="17" width="4" height="3"/><rect x="24" y="10" width="12" height="3"/></g>`) },
      { id: "catamaran", name: "Catamaran", colours: ["#FFFFFF", "#2F5DA8", "#2B2B2B"],
        svg: svg(`<path class="c1" d="M4 27 L58 27 L62 23 L62 30 Q62 33 58 33 L8 33 Z"/><path class="c2" d="M4 29 L62 29 L62 30.5 L5 30.5 Z"/><path class="c1" d="M10 27 L10 15 Q10 12 14 12 L44 12 Q50 12 54 18 L56 27 Z"/><path class="c3" d="M18 12 L18 7 L40 7 Q44 7 46 12 Z"/><g class="glass"><rect x="14" y="16" width="7" height="5" rx="1"/><rect x="24" y="16" width="7" height="5" rx="1"/><rect x="34" y="16" width="7" height="5" rx="1"/><path d="M44 16 L50 16 L52 21 L44 21 Z"/></g>`) },
      { id: "junk", name: "Junk boat", colours: ["#7A4A2A", "#C8352B", "#E8D9B5"],
        svg: svg(`<path class="c2" d="M14 26 L16 2 Q24 6 30 4 L30 26 Z"/><path class="c2" d="M33 26 L35 5 Q42 9 48 7 L48 26 Z"/><path class="ink" d="M15 8 L30 8 M15 14 L30 14 M15 20 L30 20 M34 11 L48 11 M34 17 L48 17 M34 22 L48 22"/><rect class="c3" x="20" y="21" width="22" height="6" rx="1"/><path class="c1" d="M2 22 Q6 26 12 26 L54 26 Q60 24 63 19 L60 33 L8 33 Q4 30 2 22 Z"/>`) },
      { id: "longtail", name: "Longtail boat", colours: ["#2C8C7A", "#E0A23B", "#C8352B"],
        svg: svg(`<path class="c2" d="M14 22 L14 14 Q30 10 46 14 L46 22"/><path class="ink" d="M16 14 L16 25 M44 14 L44 25"/><path class="c1" d="M1 30 Q4 26 14 26 L54 26 Q60 24 63 14 Q63 30 56 33 L10 33 Q4 33 1 30 Z"/><path class="c3" d="M10 28 L58 28 L57 29.5 L10 29.5 Z"/><path class="ink" d="M6 25 L-2 33" stroke-width="1.6"/><rect class="c3" x="4" y="22" width="5" height="4" rx="1"/>`) },
      { id: "yacht", name: "Sailing boat", colours: ["#FFFFFF", "#F4F1E8", "#2F4250"],
        svg: svg(`<path class="ink" d="M30 1 L30 27"/><path class="c2" d="M31 2 L52 25 L31 25 Z"/><path class="c2" d="M29 5 L12 25 L29 25 Z"/><path class="c1" d="M4 26 L60 26 L54 33 L10 33 Z"/><path class="c3" d="M5 27.5 L59 27.5 L58 29 L6 29 Z"/>`) },
    ],
    flight: [
      { id: "airliner", name: "Airliner", colours: ["#FFFFFF", "#B4441C", "#2F4250"],
        svg: A(`<path class="c1" d="M24 2 C26 2 27 5 27 8 L27 18 L45 28 L45 32 L27 27 L27 38 L32 42 L32 45 L24 43 L16 45 L16 42 L21 38 L21 27 L3 32 L3 28 L21 18 L21 8 C21 5 22 2 24 2 Z"/><path class="c2" d="M24 37 L32 42 L32 45 L24 43 L16 45 L16 42 Z"/><ellipse class="c3" cx="13" cy="25" rx="2" ry="3.5"/><ellipse class="c3" cx="35" cy="25" rx="2" ry="3.5"/>`) },
      { id: "jumbo", name: "Jumbo jet", colours: ["#FFFFFF", "#2F5DA8", "#2F4250"],
        svg: A(`<path class="c1" d="M24 1 C27 1 28 5 28 9 L28 19 L47 30 L47 33 L28 28 L28 38 L33 42 L33 45 L24 43 L15 45 L15 42 L20 38 L20 28 L1 33 L1 30 L20 19 L20 9 C20 5 21 1 24 1 Z"/><path class="c2" d="M22 4 Q24 2 26 4 L26 12 L22 12 Z"/><path class="c2" d="M24 37 L33 42 L33 45 L24 43 L15 45 L15 42 Z"/><g class="c3"><ellipse cx="9" cy="26" rx="1.8" ry="3"/><ellipse cx="15" cy="23" rx="1.8" ry="3"/><ellipse cx="33" cy="23" rx="1.8" ry="3"/><ellipse cx="39" cy="26" rx="1.8" ry="3"/></g>`) },
      { id: "prop", name: "Propeller plane", colours: ["#F4F1E8", "#C8352B", "#2B2B2B"],
        svg: A(`<path class="c1" d="M24 4 C26 4 26.5 7 26.5 10 L26.5 38 L33 41 L33 44 L15 44 L15 41 L21.5 38 L21.5 10 C21.5 7 22 4 24 4 Z"/><rect class="c1" x="2" y="15" width="44" height="6" rx="3"/><path class="c2" d="M2 15 L8 15 L8 21 L2 21 Z M40 15 L46 15 L46 21 L40 21 Z"/><path class="c2" d="M15 41 L33 41 L33 44 L15 44 Z"/><g class="c3"><ellipse cx="14" cy="13" rx="2" ry="4"/><ellipse cx="34" cy="13" rx="2" ry="4"/></g><g class="prop"><path class="ink" d="M9 10 L19 10 M29 10 L39 10" stroke-width="1.2"/></g>`) },
      { id: "bizjet", name: "Small jet", colours: ["#FFFFFF", "#2B2B2B", "#E0A23B"],
        svg: A(`<path class="c1" d="M24 3 C25.5 3 26 6 26 9 L26 20 L40 30 L40 32 L26 28 L26 38 L31 42 L31 44 L17 44 L17 42 L22 38 L22 28 L8 32 L8 30 L22 20 L22 9 C22 6 22.5 3 24 3 Z"/><path class="c2" d="M23 6 Q24 4.5 25 6 L25 9 L23 9 Z"/><g class="c3"><ellipse cx="20" cy="35" rx="1.6" ry="3"/><ellipse cx="28" cy="35" rx="1.6" ry="3"/></g><path class="c2" d="M17 42 L31 42 L31 44 L17 44 Z"/>`) },
      { id: "helicopter", name: "Helicopter", colours: ["#C8352B", "#F4F1E8", "#2B2B2B"],
        svg: A(`<rect class="c1" x="22.5" y="24" width="3" height="20" rx="1.5"/><path class="c1" d="M19 44 L29 44 L29 46 L19 46 Z"/><ellipse class="c1" cx="24" cy="18" rx="7" ry="10"/><ellipse class="glass" cx="24" cy="13" rx="5" ry="4"/><path class="c2" d="M17.5 20 L30.5 20 L30 23 L18 23 Z"/><g class="rotor"><path class="c3" d="M4 17 L44 19 L44 17 L4 15 Z"/><path class="c3" d="M23 -2 L25 -2 L25 38 L23 38 Z" transform="rotate(8 24 18)"/></g>`) },
    ],
  };
})();
VEHICLES.road = VEHICLES.car;
VEHICLES.ev = VEHICLES.car; // an electric car looks like any other car
VEHICLES.boat = VEHICLES.ferry;

// The design and colours to use for a mode: the trip's choice if it has one, else the mode's default.
function vehicleFor(mode, choice) {
  const list = VEHICLES[mode];
  if (!list) return null;
  const d = list.find((x) => x.id === choice?.design) || list[0];
  const colours = d.colours.map((c, n) => (/^#[0-9a-f]{6}$/i.test(choice?.colours?.[n] || "") ? choice.colours[n] : c));
  return { ...d, colours, style: colours.map((c, n) => `--c${n + 1}:${c}`).join(";") };
}
