'use strict';
// Loads a PNG logo and converts it to a 1-bit raster for ESC/POS (GS v 0).
// No npm packages needed: PNG is decoded with Node's built-in zlib.

const fs = require('fs');
const zlib = require('zlib');

function decodePng(buf) {
  if (buf.length < 8 || buf.readUInt32BE(0) !== 0x89504e47) throw new Error('not a PNG file');
  let pos = 8;
  let width, height, depth, colorType, interlace;
  let palette = null, trns = null;
  const idat = [];
  while (pos + 8 <= buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString('ascii', pos + 4, pos + 8);
    const data = buf.subarray(pos + 8, pos + 8 + len);
    pos += 12 + len;
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      depth = data[8];
      colorType = data[9];
      interlace = data[12];
    } else if (type === 'PLTE') palette = data;
    else if (type === 'tRNS') trns = data;
    else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
  }
  if (!width || !height) throw new Error('PNG has no image header');
  if (interlace) throw new Error('interlaced PNG is not supported - re-save the logo without interlacing');
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[colorType];
  if (!channels) throw new Error('unsupported PNG colour type ' + colorType);

  const bitsPP = channels * depth;
  const bpp = Math.max(1, bitsPP >> 3);
  const stride = Math.ceil((width * bitsPP) / 8);
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const pixels = Buffer.alloc(stride * height);
  let prev = Buffer.alloc(stride);

  // Undo PNG row filters
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)];
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    const cur = pixels.subarray(y * stride, (y + 1) * stride);
    for (let i = 0; i < stride; i++) {
      const a = i >= bpp ? cur[i - bpp] : 0;
      const b = prev[i];
      const c = i >= bpp ? prev[i - bpp] : 0;
      let x = line[i];
      if (f === 1) x += a;
      else if (f === 2) x += b;
      else if (f === 3) x += (a + b) >> 1;
      else if (f === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        x += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      cur[i] = x & 0xff;
    }
    prev = cur;
  }

  // Convert to 8-bit grey, with transparency treated as white paper
  const maxv = (1 << Math.min(depth, 8)) - 1;
  const sample = (row, idx) => {
    if (depth === 8) return row[idx];
    if (depth === 16) return row[idx * 2];
    return (row[(idx * depth) >> 3] >> (8 - depth - ((idx * depth) & 7))) & maxv;
  };
  const scale = v => (depth < 8 ? Math.round((v * 255) / maxv) : v);
  const gray = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    const row = pixels.subarray(y * stride, (y + 1) * stride);
    for (let x = 0; x < width; x++) {
      let r, g, b, a = 255;
      if (colorType === 0) { r = g = b = scale(sample(row, x)); }
      else if (colorType === 2) { r = sample(row, x * 3); g = sample(row, x * 3 + 1); b = sample(row, x * 3 + 2); }
      else if (colorType === 3) {
        const i = sample(row, x);
        r = palette[i * 3]; g = palette[i * 3 + 1]; b = palette[i * 3 + 2];
        if (trns && i < trns.length) a = trns[i];
      }
      else if (colorType === 4) { r = g = b = sample(row, x * 2); a = sample(row, x * 2 + 1); }
      else { r = sample(row, x * 4); g = sample(row, x * 4 + 1); b = sample(row, x * 4 + 2); a = sample(row, x * 4 + 3); }
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      gray[y * width + x] = Math.round(255 - ((255 - lum) * a) / 255);
    }
  }
  return { width, height, gray };
}

// Resize (area average when shrinking) and convert to 1-bit.
function toRaster(img, targetWidth, { threshold = 160, dither = false } = {}) {
  const tw = Math.max(8, Math.round(targetWidth));
  const th = Math.max(1, Math.round((img.height * tw) / img.width));
  const sx = img.width / tw, sy = img.height / th;
  const g = new Float32Array(tw * th);
  for (let y = 0; y < th; y++) {
    const y0 = Math.floor(y * sy), y1 = Math.max(y0 + 1, Math.floor((y + 1) * sy));
    for (let x = 0; x < tw; x++) {
      const x0 = Math.floor(x * sx), x1 = Math.max(x0 + 1, Math.floor((x + 1) * sx));
      let sum = 0, n = 0;
      for (let yy = y0; yy < y1 && yy < img.height; yy++)
        for (let xx = x0; xx < x1 && xx < img.width; xx++) { sum += img.gray[yy * img.width + xx]; n++; }
      g[y * tw + x] = n ? sum / n : 255;
    }
  }
  const widthBytes = Math.ceil(tw / 8);
  const data = Buffer.alloc(widthBytes * th);
  for (let y = 0; y < th; y++) {
    for (let x = 0; x < tw; x++) {
      const i = y * tw + x;
      const old = g[i];
      const black = old < threshold;
      if (black) data[y * widthBytes + (x >> 3)] |= 0x80 >> (x & 7);
      if (dither) { // Floyd-Steinberg, for photos
        const err = old - (black ? 0 : 255);
        if (x + 1 < tw) g[i + 1] += (err * 7) / 16;
        if (y + 1 < th) {
          if (x > 0) g[i + tw - 1] += (err * 3) / 16;
          g[i + tw] += (err * 5) / 16;
          if (x + 1 < tw) g[i + tw + 1] += err / 16;
        }
      }
    }
  }
  return { widthBytes, height: th, width: tw, data };
}

// options: { threshold, dither }
function loadLogo(file, targetWidth, options = {}) {
  if (!/\.png$/i.test(file)) throw new Error('logo must be a .png file');
  const img = decodePng(fs.readFileSync(file));
  return toRaster(img, Math.min(targetWidth, Math.max(img.width, 8) * 4), options);
}

module.exports = { decodePng, toRaster, loadLogo };
