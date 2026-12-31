// Thin, lazy-initialised wrapper around PDFium for PDF page rendering.
//
// Mirrors lib/magick.js in shape: the WASM engine starts on first use and is
// kept for the life of the process.
//
// PDF pages are vector content with no intrinsic pixel size — like SVG, we
// rasterise at a caller-chosen density. PDF points are 72 dpi, so the render
// scale is density / 72 (the default 192 dpi gives a crisp ~2.7× render).
//
// API:
//   - renderPageToPng(buffer, { page, density }) → { png: Buffer, pageCount }
//     `page` is 1-based (what users type); out-of-range values are clamped
//     so "page 99 of a 3-page doc" renders the last page instead of erroring.
//   - countPages(buffer) → number

const fs = require('fs');
const path = require('path');
const sharp = require('sharp');

// PDFium can't see the computer's fonts, and draws nothing at all for Chinese,
// Japanese or Korean text whose font isn't embedded in the file. This one font
// covers all three. PDFium looks for it by name ("WenQuanYi Micro Hei").
const CJK_FONT = path.join(__dirname, 'fonts', 'wqy-microhei.ttc');

// sharp's own default limit. A page can claim to be 200 inches wide or more,
// and a bitmap that size doesn't fit in PDFium's memory.
const MAX_PIXELS = 0x3fff * 0x3fff;

let _initPromise;

function getPdfium() {
  if (!_initPromise) {
    _initPromise = (async () => {
      const { PDFiumLibrary } = require('@hyzyla/pdfium');
      const library = await PDFiumLibrary.init();
      // The wrapper has no call for adding fonts, so put the file where PDFium
      // looks, in the engine's in-memory file system. Nothing touches the disk.
      const { FS } = library.module;
      FS.createPath('/', 'usr/share/fonts', true, true);
      FS.writeFile('/usr/share/fonts/wqy-microhei.ttc', await fs.promises.readFile(CJK_FONT));
      return library;
    })();
    // Let the next conversion try again if starting up failed.
    _initPromise.catch(() => { _initPromise = undefined; });
  }
  return _initPromise;
}

async function withDocument(buffer, use) {
  const library = await getPdfium();
  const doc = await library.loadDocument(buffer);
  try {
    return await use(doc);
  } finally {
    doc.destroy();
  }
}

function renderPageToPng(buffer, { page = 1, density = 192 } = {}) {
  return withDocument(buffer, async (doc) => {
    const pageCount = doc.getPageCount();
    const pageIndex = Math.min(Math.max(1, Math.trunc(page) || 1), pageCount) - 1;
    const pdfPage = doc.getPage(pageIndex);

    // Round up so a page never loses its last row or column. The small
    // allowance keeps an exact size exact despite floating-point error.
    const { originalWidth, originalHeight } = pdfPage.getOriginalSize();
    const toPixels = (points) => Math.max(1, Math.ceil(points * density / 72 - 0.001));
    const width = toPixels(originalWidth);
    const height = toPixels(originalHeight);
    if (width * height > MAX_PIXELS) {
      throw new Error(`This PDF page is too large to convert (${width} × ${height} pixels).`);
    }

    const { data } = await pdfPage.render({ scale: 1, width, height, renderFormFields: true });
    // The page is drawn on white, so drop the alpha channel.
    const png = await sharp(data, { raw: { width, height, channels: 4 } }).removeAlpha().png().toBuffer();
    return { png, pageCount };
  });
}

// Cheap page-count probe — used by /api/pdf-info so the frontend can cap
// its page picker and drive "All pages" batch conversion.
function countPages(buffer) {
  return withDocument(buffer, (doc) => doc.getPageCount());
}

module.exports = { renderPageToPng, countPages };
