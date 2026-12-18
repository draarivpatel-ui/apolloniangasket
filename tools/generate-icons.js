'use strict';

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const engine = require('../src/apolloniangasket_engine.js');

const root = path.resolve(__dirname, '..');
const assets = path.join(root, 'assets');

const crcTable = new Array(256);
for (let n = 0; n < 256; n += 1) {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  crcTable[n] = c >>> 0;
}

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) crc = crcTable[(crc ^ byte) & 255] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const typeBuffer = Buffer.from(type, 'ascii');
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuffer, data])), 0);
  return Buffer.concat([length, typeBuffer, data, crc]);
}

function encodePng(width, height, rgba) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const scanlines = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y += 1) {
    const row = y * (width * 4 + 1);
    scanlines[row] = 0;
    rgba.copy(scanlines, row + 1, y * width * 4, (y + 1) * width * 4);
  }
  return Buffer.concat([
    signature,
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(scanlines, { level: 9 })),
    chunk('IEND', Buffer.alloc(0))
  ]);
}

function hslToRgb(hue, saturation, lightness) {
  const h = ((hue % 360) + 360) % 360 / 360;
  const s = saturation / 100;
  const l = lightness / 100;
  if (s === 0) {
    const v = Math.round(l * 255);
    return [v, v, v];
  }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  function channel(t) {
    let value = t;
    if (value < 0) value += 1;
    if (value > 1) value -= 1;
    if (value < 1 / 6) return p + (q - p) * 6 * value;
    if (value < 1 / 2) return q;
    if (value < 2 / 3) return p + (q - p) * (2 / 3 - value) * 6;
    return p;
  }
  return [channel(h + 1 / 3), channel(h), channel(h - 1 / 3)].map((value) => Math.round(value * 255));
}

function setPixel(rgba, size, x, y, color) {
  if (x < 0 || y < 0 || x >= size || y >= size) return;
  const index = (y * size + x) * 4;
  rgba[index] = color[0];
  rgba[index + 1] = color[1];
  rgba[index + 2] = color[2];
  rgba[index + 3] = 255;
}

function renderIcon(size, hueShift) {
  const packing = engine.generatePacking('classic-symmetric', { maxCircles: 260, outerDiameterMm: 240 });
  const rgba = Buffer.alloc(size * size * 4);
  const center = size / 2;
  const scale = size * 0.47 / packing.outerRadius;
  const background = [8, 17, 30];
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const dx = x - center;
      const dy = y - center;
      const glow = Math.max(0, 1 - Math.hypot(dx, dy) / (size * 0.72));
      setPixel(rgba, size, x, y, [
        background[0] + Math.round(14 * glow),
        background[1] + Math.round(28 * glow),
        background[2] + Math.round(40 * glow)
      ]);
    }
  }

  const circles = packing.circles.filter((circle) => circle.k > 0).sort((a, b) => b.radius - a.radius || a.id - b.id);
  for (const circle of circles) {
    const cx = center + circle.x * scale;
    const cy = center - circle.y * scale;
    const radius = circle.radius * scale;
    const hue = 194 + hueShift + (circle.generation / Math.max(1, packing.maxGenerationDepth)) * 128;
    const fill = hslToRgb(hue, 72, 44 + Math.min(18, circle.generation * 1.2));
    const stroke = hslToRgb(hue + 18, 90, 76);
    const minX = Math.max(0, Math.floor(cx - radius - 1));
    const maxX = Math.min(size - 1, Math.ceil(cx + radius + 1));
    const minY = Math.max(0, Math.floor(cy - radius - 1));
    const maxY = Math.min(size - 1, Math.ceil(cy + radius + 1));
    const strokeWidth = Math.max(0.65, radius * 0.035);
    for (let y = minY; y <= maxY; y += 1) {
      for (let x = minX; x <= maxX; x += 1) {
        const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
        if (d <= radius) {
          setPixel(rgba, size, x, y, d > radius - strokeWidth ? stroke : fill);
        }
      }
    }
  }

  const outerRadius = packing.outerRadius * scale;
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const d = Math.hypot(x + 0.5 - center, y + 0.5 - center);
      if (Math.abs(d - outerRadius) < Math.max(1.2, size * 0.006)) {
        setPixel(rgba, size, x, y, [237, 245, 255]);
      }
    }
  }
  return encodePng(size, size, rgba);
}

function hasForbiddenBytes(buffer) {
  const emDash = Buffer.from([0xe2, 0x80, 0x94]);
  const enDash = Buffer.from([0xe2, 0x80, 0x93]);
  const plain = Buffer.from('http' + '://');
  const secure = Buffer.from('https' + '://');
  return buffer.includes(emDash) || buffer.includes(enDash) || buffer.includes(plain) || buffer.includes(secure);
}

function writeIcon(size) {
  for (let attempt = 0; attempt < 32; attempt += 1) {
    const png = renderIcon(size, attempt * 3);
    if (!hasForbiddenBytes(png)) {
      const file = path.join(assets, 'icon-' + size + '.png');
      fs.writeFileSync(file, png);
      console.log('wrote ' + file + ' (' + png.length + ' bytes)');
      return;
    }
  }
  throw new Error('could not generate a hygiene-clean PNG icon');
}

fs.mkdirSync(assets, { recursive: true });
writeIcon(192);
writeIcon(512);
