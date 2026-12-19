# Globe imagery

The globe's Real Earth, City lights and Dots looks draw on three pictures of the whole world in `public/globe/`
(plate carrée, 2:1). All three are NASA imagery, which is public domain: credit "NASA" is asked for but not required,
and commercial use is fine. The land mask for the sea's shine and for Dots is drawn in the browser from the
countries' own shapes (`public/geo/world.json`), so it needs no picture.

| File | What | Source |
| --- | --- | --- |
| `earth-day.jpg` (4096 × 2048) | Blue Marble with shaded sea floor | NASA Visible Earth, Blue Marble (Reto Stöckli, NASA GSFC) |
| `earth-lights.jpg` (2048 × 1024) | City lights at night | NASA Visible Earth, Earth's City Lights (Craig Mayhew and Robert Simmon, NASA GSFC, DMSP data) |
| `earth-clouds.jpg` (2048 × 1024, grey) | Clouds | NASA Visible Earth, Blue Marble clouds (cloud_combined_2048) |

They were re-saved as JPEG to keep them small (1.7 MB together). The app loads them only when the globe opens,
and falls back to the Illustrated globe if they or WebGL 2 are missing (the one-file build carries none of them).
