// Makes the Microsoft Store package's icons in build/appx/ from build/icon.png.
// Run after changing the icon: node scripts/build-store-icons.cjs
const fs = require('fs');
const path = require('path');
const sharp = require('sharp');

const source = path.join(__dirname, '..', 'build', 'icon.png');
const outDir = path.join(__dirname, '..', 'build', 'appx');

const icons = [];
for (const [name, width, height] of [
  ['StoreLogo', 50, 50],
  ['Square44x44Logo', 44, 44],
  ['Square150x150Logo', 150, 150],
  ['Wide310x150Logo', 310, 150],
]) {
  icons.push([name, width, height], [`${name}.scale-200`, width * 2, height * 2]);
}
// Taskbar and Start menu sizes. Without "unplated", Windows draws them on a tile.
for (const size of [16, 24, 32, 48, 256]) {
  icons.push([`Square44x44Logo.targetsize-${size}`, size, size]);
  icons.push([`Square44x44Logo.targetsize-${size}_altform-unplated`, size, size]);
}

(async () => {
  fs.mkdirSync(outDir, { recursive: true });
  for (const [name, width, height] of icons) {
    await sharp(source)
      .resize(width, height, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
      .png({ compressionLevel: 9 })
      .toFile(path.join(outDir, `${name}.png`));
  }
  console.log(`Wrote ${icons.length} icons to ${outDir}`);
})();
