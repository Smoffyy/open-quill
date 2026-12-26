import fs from 'fs';
import path from 'path';

const VIDEO = /\.(mp4|webm)$/i;

export function sizeOf(file) {
  const data = fs.readFileSync(file);
  if (data.toString('latin1', 1, 4) === 'PNG') return { width: data.readUInt32BE(16), height: data.readUInt32BE(20) };
  if (data.toString('latin1', 8, 12) !== 'WEBP') return {};
  const kind = data.toString('latin1', 12, 16);
  if (kind === 'VP8 ') return { width: data.readUInt16LE(26) & 0x3fff, height: data.readUInt16LE(28) & 0x3fff };
  if (kind === 'VP8X') return { width: data.readUIntLE(24, 3) + 1, height: data.readUIntLE(27, 3) + 1 };
  const bits = data.readUInt32LE(21);
  return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
}

export function imageFinder(folder, address, owner) {
  return (href) => {
    const file = path.join(folder, href);
    if (!fs.existsSync(file)) throw new Error(`${owner} shows "${href}", but there is no such file next to it.`);
    const url = address + href;
    if (VIDEO.test(href)) return { url, video: true };
    const darkHref = href.replace(/(\.\w+)$/, '-dark$1');
    const darkFile = path.join(folder, darkHref);
    return { url, ...sizeOf(file), dark: fs.existsSync(darkFile) ? { url: address + darkHref, ...sizeOf(darkFile) } : null };
  };
}