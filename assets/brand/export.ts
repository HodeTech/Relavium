// Regenerate the transparent app marks and the standalone website copies on macOS.
import { execFileSync } from 'node:child_process';
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';

const brand = import.meta.dirname;
const site = resolve(brand, '../../site/assets');
const source = join(brand, 'relavium.svg');
const temp = mkdtempSync(join(brand, '.export-'));
const png = (size: number) => join(temp, 'png', 'relavium-' + size + '.png');
const sizes = [16, 20, 24, 32, 40, 48, 64, 96, 128, 180, 192, 256, 512, 1024];

// Keep the original proportions in a square. Only the home screen icon needs
// an opaque background and extra space for a system-applied mask.
function render(size: number, output: string, touch = false) {
  const svg = readFileSync(source, 'utf8');
  const frame = touch ? '-9 -10 62 62' : '0 -1 44 44';
  const matte = touch ? '<rect x="-9" y="-10" width="62" height="62" fill="#f9f7ef"/>' : '';
  const square = svg.replace(
    'viewBox="0 0 44 42">',
    `width="${size}" height="${size}" viewBox="${frame}">${matte}`,
  );
  if (svg === square) throw new Error('Check the mark viewBox before exporting.');
  const input = join(temp, 'mark.svg');
  writeFileSync(input, square);
  execFileSync('/usr/bin/sips', ['-s', 'format', 'png', input, '--out', output]);
  const data = readFileSync(output);
  if (data.readUInt32BE(16) !== size || data.readUInt32BE(20) !== size) {
    throw new Error('Unexpected PNG dimensions for ' + output);
  }
}

// ICO supports PNG frames, with 0 in either dimension representing 256.
function windowsIcon() {
  const frames = [16, 24, 32, 48, 64, 128, 256];
  const header = Buffer.alloc(6 + 16 * frames.length);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(frames.length, 4);
  let offset = header.length;
  const images = frames.map((size, index) => {
    const image = readFileSync(png(size));
    const pos = 6 + 16 * index;
    header[pos] = header[pos + 1] = size % 256;
    header.writeUInt16LE(1, pos + 4);
    header.writeUInt16LE(32, pos + 6);
    header.writeUInt32LE(image.length, pos + 8);
    header.writeUInt32LE(offset, pos + 12);
    offset += image.length;
    return image;
  });
  writeFileSync(join(temp, 'relavium.ico'), Buffer.concat([header, ...images]));
}

function macIcon() {
  const set = join(temp, 'relavium.iconset');
  mkdirSync(set);
  for (const size of [16, 32, 128, 256, 512]) {
    const name = 'icon_' + size + 'x' + size;
    copyFileSync(png(size), join(set, name + '.png'));
    copyFileSync(png(size * 2), join(set, name + '@2x.png'));
  }
  execFileSync('/usr/bin/iconutil', ['-c', 'icns', set, '-o', join(temp, 'relavium.icns')]);
}

try {
  mkdirSync(join(temp, 'png'));
  for (const size of sizes) render(size, png(size));
  windowsIcon();
  macIcon();
  copyFileSync(source, join(temp, 'favicon.svg'));
  copyFileSync(png(32), join(temp, 'favicon-32.png'));
  render(180, join(temp, 'apple-touch-icon.png'), true);

  // Finish all rendering before touching tracked files. Stage on the same
  // filesystem so each rename replaces a complete file in one operation.
  mkdirSync(join(brand, 'png'), { recursive: true });
  for (const size of sizes) {
    renameSync(png(size), join(brand, 'png', 'relavium-' + size + '.png'));
  }
  for (const name of ['relavium.ico', 'relavium.icns']) {
    renameSync(join(temp, name), join(brand, name));
  }
  for (const name of ['favicon.svg', 'favicon-32.png', 'apple-touch-icon.png']) {
    renameSync(join(temp, name), join(site, name));
  }
} finally {
  rmSync(temp, { force: true, recursive: true });
}
