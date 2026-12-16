// Export in the browser: the site streams the zip as an ordinary download (worker/export.js), which carries on if
// the page is left. Where there is no site (the static preview), the same files are made here and zipped in memory.
// The files themselves are made by scripts/export-files.mjs, included before this by the build.
{
async function exportHere(trip, photos, want, onStep = () => {}) {
  const files = {};
  const get = async (src) => { const r = await fetch(src); return r.ok ? new Uint8Array(await r.arrayBuffer()) : null; };
  let photoFiles = 0, missed = 0;
  for await (const [path, bytes] of exportEntries(trip, photos, want, async (src) => { const b = await get(src).catch(() => null); if (!b) missed++; return b; }, onStep)) {
    files[path] = [bytes, { level: /\.(jpe?g|png|heic)$/i.test(path) ? 0 : 6 }];
    if (/\/photos(-for-sharing)?\//.test(path)) photoFiles++;
  }
  const zip = fflate.zipSync(files);
  const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(new Blob([zip], { type: "application/zip" })), download: `${trip.id}-export.zip` });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  return { photos: photoFiles, missed };
}
window.TM.exportHere = exportHere;
window.TM.EXPORTS = EXPORTS;
window.TM.BOOK_STYLES = BOOK_STYLES;
window.TM.exportSize = exportSize;
}
