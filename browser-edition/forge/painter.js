/**
 * Lokarta Forge - pure 64x64 sprite painter core.
 *
 * Uses a plain RGBA byte buffer instead of a DOM canvas so the same code runs
 * in Node tests. PNG encoding is implemented with uncompressed (stored) DEFLATE
 * blocks, which keeps it dependency-free and deterministic while producing a
 * standards-compliant PNG data URL.
 */

export const PAINTER_SIZE = 64;

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes) {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function adler32(bytes) {
  let a = 1;
  let b = 0;
  for (let i = 0; i < bytes.length; i++) {
    a = (a + bytes[i]) % 65521;
    b = (b + a) % 65521;
  }
  return ((b << 16) | a) >>> 0;
}

function u32(value) {
  return new Uint8Array([
    (value >>> 24) & 0xff,
    (value >>> 16) & 0xff,
    (value >>> 8) & 0xff,
    value & 0xff,
  ]);
}

function concatBytes(parts) {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function pngChunk(type, data) {
  const typeBytes = new Uint8Array([...type].map(ch => ch.charCodeAt(0)));
  const crc = crc32(concatBytes([typeBytes, data]));
  return concatBytes([u32(data.length), typeBytes, data, u32(crc)]);
}

function storedZlib(raw) {
  const parts = [new Uint8Array([0x78, 0x01])];
  let offset = 0;
  while (offset < raw.length) {
    const length = Math.min(65535, raw.length - offset);
    const final = offset + length >= raw.length ? 1 : 0;
    const header = new Uint8Array([
      final,
      length & 0xff,
      (length >>> 8) & 0xff,
      (~length) & 0xff,
      ((~length) >>> 8) & 0xff,
    ]);
    parts.push(header, raw.subarray(offset, offset + length));
    offset += length;
  }
  parts.push(u32(adler32(raw)));
  return concatBytes(parts);
}

/**
 * Encode RGBA bytes as PNG.
 * @param {number} width
 * @param {number} height
 * @param {Uint8ClampedArray|Uint8Array} rgba
 * @returns {Uint8Array}
 */
export function encodePNG(width, height, rgba) {
  const signature = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = concatBytes([
    u32(width),
    u32(height),
    new Uint8Array([8, 6, 0, 0, 0]), // 8-bit RGBA, no interlace
  ]);
  const raw = new Uint8Array(height * (1 + width * 4));
  for (let y = 0; y < height; y++) {
    const rowStart = y * (1 + width * 4);
    raw[rowStart] = 0; // filter: none
    raw.set(rgba.subarray(y * width * 4, (y + 1) * width * 4), rowStart + 1);
  }
  return concatBytes([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', storedZlib(raw)),
    pngChunk('IEND', new Uint8Array(0)),
  ]);
}

export function bytesToBase64(bytes) {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export function pngToDataUrl(width, height, rgba) {
  return `data:image/png;base64,${bytesToBase64(encodePNG(width, height, rgba))}`;
}

function colorTuple(color) {
  if (Array.isArray(color)) {
    return [
      clampByte(color[0]),
      clampByte(color[1]),
      clampByte(color[2]),
      clampByte(color[3] ?? 255),
    ];
  }
  if (color && typeof color === 'object') {
    return [
      clampByte(color.r),
      clampByte(color.g),
      clampByte(color.b),
      clampByte(color.a ?? 255),
    ];
  }
  return [255, 255, 255, 255];
}

function clampByte(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(255, Math.round(n)));
}

export function hexToRgba(hex, alpha = 255) {
  const text = String(hex || '').replace('#', '');
  const expanded = text.length === 3
    ? text.split('').map(ch => ch + ch).join('')
    : text.padEnd(6, '0').slice(0, 6);
  return [
    parseInt(expanded.slice(0, 2), 16) || 0,
    parseInt(expanded.slice(2, 4), 16) || 0,
    parseInt(expanded.slice(4, 6), 16) || 0,
    clampByte(alpha),
  ];
}

export class PixelCanvas {
  /**
   * @param {number} [width=PAINTER_SIZE]
   * @param {number} [height=PAINTER_SIZE]
   */
  constructor(width = PAINTER_SIZE, height = PAINTER_SIZE) {
    this.width = width;
    this.height = height;
    this.data = new Uint8ClampedArray(width * height * 4);
  }

  clone() {
    const copy = new PixelCanvas(this.width, this.height);
    copy.data.set(this.data);
    return copy;
  }

  snapshot() {
    return new Uint8ClampedArray(this.data);
  }

  restore(snapshot) {
    if (snapshot && snapshot.length === this.data.length) {
      this.data.set(snapshot);
    }
  }

  clear() {
    this.data.fill(0);
  }

  inBounds(x, y) {
    return x >= 0 && y >= 0 && x < this.width && y < this.height;
  }

  setPixel(x, y, color) {
    if (!this.inBounds(x, y)) return;
    const [r, g, b, a] = colorTuple(color);
    const idx = (y * this.width + x) * 4;
    this.data[idx] = r;
    this.data[idx + 1] = g;
    this.data[idx + 2] = b;
    this.data[idx + 3] = a;
  }

  getPixel(x, y) {
    if (!this.inBounds(x, y)) return [0, 0, 0, 0];
    const idx = (y * this.width + x) * 4;
    return [
      this.data[idx],
      this.data[idx + 1],
      this.data[idx + 2],
      this.data[idx + 3],
    ];
  }

  /**
   * Paint a round brush stamp. `size` is the brush diameter in logical pixels.
   */
  paint(x, y, size = 1, color = [255, 255, 255, 255]) {
    const radius = Math.max(0, (Math.max(1, Math.round(size)) - 1) / 2);
    const minX = Math.floor(x - radius);
    const maxX = Math.ceil(x + radius);
    const minY = Math.floor(y - radius);
    const maxY = Math.ceil(y + radius);
    for (let py = minY; py <= maxY; py++) {
      for (let px = minX; px <= maxX; px++) {
        const dx = px - x;
        const dy = py - y;
        if ((dx * dx + dy * dy) <= (radius + 0.35) * (radius + 0.35)) {
          this.setPixel(px, py, color);
        }
      }
    }
  }

  line(x0, y0, x1, y1, size = 1, color = [255, 255, 255, 255]) {
    let x = Math.round(x0);
    let y = Math.round(y0);
    const endX = Math.round(x1);
    const endY = Math.round(y1);
    const dx = Math.abs(endX - x);
    const dy = Math.abs(endY - y);
    const sx = x < endX ? 1 : -1;
    const sy = y < endY ? 1 : -1;
    let err = dx - dy;

    while (true) {
      this.paint(x, y, size, color);
      if (x === endX && y === endY) break;
      const e2 = 2 * err;
      if (e2 > -dy) {
        err -= dy;
        x += sx;
      }
      if (e2 < dx) {
        err += dx;
        y += sy;
      }
    }
  }

  floodFill(x, y, color = [255, 255, 255, 255]) {
    const startX = Math.floor(x);
    const startY = Math.floor(y);
    if (!this.inBounds(startX, startY)) return 0;
    const target = this.getPixel(startX, startY);
    const replacement = colorTuple(color);
    if (target.every((value, i) => value === replacement[i])) return 0;

    let changed = 0;
    const stack = [[startX, startY]];
    const seen = new Set();
    while (stack.length > 0) {
      const [cx, cy] = stack.pop();
      if (!this.inBounds(cx, cy)) continue;
      const key = `${cx},${cy}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const pixel = this.getPixel(cx, cy);
      if (!pixel.every((value, i) => value === target[i])) continue;
      this.setPixel(cx, cy, replacement);
      changed++;
      stack.push([cx + 1, cy], [cx - 1, cy], [cx, cy + 1], [cx, cy - 1]);
    }
    return changed;
  }

  /**
   * Center/fit an RGBA source image into this canvas, preserving aspect ratio
   * and transparency. Nearest-neighbour sampling keeps uploaded pixel art crisp.
   */
  drawImageContain(source, sourceWidth, sourceHeight) {
    this.clear();
    if (!source || sourceWidth <= 0 || sourceHeight <= 0) return;
    const scale = Math.min(this.width / sourceWidth, this.height / sourceHeight);
    const drawWidth = Math.max(1, Math.round(sourceWidth * scale));
    const drawHeight = Math.max(1, Math.round(sourceHeight * scale));
    const offsetX = Math.floor((this.width - drawWidth) / 2);
    const offsetY = Math.floor((this.height - drawHeight) / 2);

    for (let y = 0; y < drawHeight; y++) {
      const srcY = Math.min(sourceHeight - 1, Math.floor(y / scale));
      for (let x = 0; x < drawWidth; x++) {
        const srcX = Math.min(sourceWidth - 1, Math.floor(x / scale));
        const srcIdx = (srcY * sourceWidth + srcX) * 4;
        this.setPixel(offsetX + x, offsetY + y, [
          source[srcIdx],
          source[srcIdx + 1],
          source[srcIdx + 2],
          source[srcIdx + 3],
        ]);
      }
    }
  }

  toRGBA() {
    return new Uint8ClampedArray(this.data);
  }

  toPNG() {
    return encodePNG(this.width, this.height, this.data);
  }

  toDataURL() {
    return pngToDataUrl(this.width, this.height, this.data);
  }

  static fromRGBA(width, height, rgba) {
    const canvas = new PixelCanvas(width, height);
    if (rgba && rgba.length >= width * height * 4) {
      canvas.data.set(rgba.subarray(0, width * height * 4));
    }
    return canvas;
  }
}

export default PixelCanvas;
