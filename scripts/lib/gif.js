'use strict';

const zlib = require('node:zlib');

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function decodePng(buffer) {
  if (!buffer.subarray(0, 8).equals(PNG_SIGNATURE)) {
    throw new Error('not a PNG file');
  }

  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 8;
  let colorType = 6;
  let interlace = 0;
  const idat = [];
  let palette = null;
  let transparency = null;

  while (offset < buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.toString('ascii', offset + 4, offset + 8);
    const data = buffer.subarray(offset + 8, offset + 8 + length);
    offset += 12 + length;

    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
      interlace = data[12];
    } else if (type === 'PLTE') {
      palette = data;
    } else if (type === 'tRNS') {
      transparency = data;
    } else if (type === 'IDAT') {
      idat.push(data);
    } else if (type === 'IEND') {
      break;
    }
  }

  if (bitDepth !== 8) throw new Error(`unsupported PNG bit depth: ${bitDepth}`);
  if (interlace !== 0) throw new Error('interlaced PNG is not supported');

  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[colorType];
  if (!channels) throw new Error(`unsupported PNG colour type: ${colorType}`);

  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const pixels = new Uint8Array(width * height * 4);

  let previousLine = new Uint8Array(stride);
  let position = 0;

  for (let y = 0; y < height; y += 1) {
    const filter = raw[position];
    position += 1;
    const line = raw.subarray(position, position + stride);
    position += stride;

    const current = unfilter(filter, line, previousLine, channels);

    for (let x = 0; x < width; x += 1) {
      const source = x * channels;
      const target = (y * width + x) * 4;

      if (colorType === 6) {
        pixels[target] = current[source];
        pixels[target + 1] = current[source + 1];
        pixels[target + 2] = current[source + 2];
        pixels[target + 3] = current[source + 3];
      } else if (colorType === 2) {
        pixels[target] = current[source];
        pixels[target + 1] = current[source + 1];
        pixels[target + 2] = current[source + 2];
        pixels[target + 3] = 255;
      } else if (colorType === 0) {
        pixels[target] = current[source];
        pixels[target + 1] = current[source];
        pixels[target + 2] = current[source];
        pixels[target + 3] = 255;
      } else if (colorType === 4) {
        pixels[target] = current[source];
        pixels[target + 1] = current[source];
        pixels[target + 2] = current[source];
        pixels[target + 3] = current[source + 1];
      } else {
        const index = current[source] * 3;
        pixels[target] = palette[index];
        pixels[target + 1] = palette[index + 1];
        pixels[target + 2] = palette[index + 2];
        pixels[target + 3] = transparency ? (transparency[current[source]] ?? 255) : 255;
      }
    }
    previousLine = current;
  }

  return { width, height, pixels };
}

function unfilter(type, line, previous, channels) {
  const out = new Uint8Array(line.length);
  const left = (i) => (i >= channels ? out[i - channels] : 0);
  const up = (i) => previous[i];
  const upLeft = (i) => (i >= channels ? previous[i - channels] : 0);

  for (let i = 0; i < line.length; i += 1) {
    const value = line[i];
    switch (type) {
      case 0: out[i] = value; break;
      case 1: out[i] = (value + left(i)) & 0xff; break;
      case 2: out[i] = (value + up(i)) & 0xff; break;
      case 3: out[i] = (value + ((left(i) + up(i)) >> 1)) & 0xff; break;
      case 4: out[i] = (value + paeth(left(i), up(i), upLeft(i))) & 0xff; break;
      default: throw new Error(`unknown PNG filter ${type}`);
    }
  }
  return out;
}

function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  return pb <= pc ? b : c;
}

function buildPalette(frames, maxColors = 255) {
  maxColors = Math.max(2, Math.min(255, Math.floor(maxColors)));

  const samples = [];
  for (const pixels of frames) {
    const step = Math.max(4, Math.floor(pixels.length / 4 / 20_000)) * 4;
    for (let i = 0; i < pixels.length; i += step) {
      samples.push([
        pixels[i] & 0xf8,
        pixels[i + 1] & 0xf8,
        pixels[i + 2] & 0xf8,
      ]);
    }
  }

  const buckets = [samples];
  while (buckets.length < maxColors) {
    let target = -1;
    let widest = -1;
    let axis = 0;

    for (const [index, bucket] of buckets.entries()) {
      if (bucket.length < 2) continue;
      for (let channel = 0; channel < 3; channel += 1) {
        let min = 255;
        let max = 0;
        for (const colour of bucket) {
          if (colour[channel] < min) min = colour[channel];
          if (colour[channel] > max) max = colour[channel];
        }
        const range = max - min;
        if (range > widest) {
          widest = range;
          target = index;
          axis = channel;
        }
      }
    }

    if (target === -1 || widest <= 0) break;

    const bucket = buckets[target];
    bucket.sort((a, b) => a[axis] - b[axis]);
    const middle = bucket.length >> 1;
    buckets.splice(target, 1, bucket.slice(0, middle), bucket.slice(middle));
  }

  return buckets
    .filter((bucket) => bucket.length > 0)
    .map((bucket) => {
      let r = 0;
      let g = 0;
      let b = 0;
      for (const colour of bucket) {
        r += colour[0];
        g += colour[1];
        b += colour[2];
      }
      return [
        Math.round(r / bucket.length),
        Math.round(g / bucket.length),
        Math.round(b / bucket.length),
      ];
    });
}

function makeMapper(palette) {
  const cache = new Map();
  return (r, g, b) => {
    const key = (r << 16) | (g << 8) | b;
    const hit = cache.get(key);
    if (hit !== undefined) return hit;

    let best = 0;
    let bestDistance = Infinity;
    for (let i = 0; i < palette.length; i += 1) {
      const dr = r - palette[i][0];
      const dg = g - palette[i][1];
      const db = b - palette[i][2];
      const distance = dr * dr * 0.299 + dg * dg * 0.587 + db * db * 0.114;
      if (distance < bestDistance) {
        bestDistance = distance;
        best = i;
      }
    }
    cache.set(key, best);
    return best;
  };
}

function lzwEncode(indices, minimumCodeSize) {
  const clearCode = 1 << minimumCodeSize;
  const endCode = clearCode + 1;

  let codeSize = minimumCodeSize + 1;
  let nextCode = endCode + 1;
  let dictionary = new Map();

  const output = [];
  let bitBuffer = 0;
  let bitCount = 0;

  const emit = (code) => {
    bitBuffer |= code << bitCount;
    bitCount += codeSize;
    while (bitCount >= 8) {
      output.push(bitBuffer & 0xff);
      bitBuffer >>= 8;
      bitCount -= 8;
    }
  };

  const reset = () => {
    dictionary = new Map();
    codeSize = minimumCodeSize + 1;
    nextCode = endCode + 1;
  };

  emit(clearCode);
  reset();

  let previous = indices[0];
  for (let i = 1; i < indices.length; i += 1) {
    const current = indices[i];
    const key = previous * 4096 + current;
    const existing = dictionary.get(key);

    if (existing !== undefined) {
      previous = existing;
      continue;
    }

    emit(previous);
    dictionary.set(key, nextCode);
    nextCode += 1;

    if (nextCode > (1 << codeSize)) {
      if (codeSize < 12) {
        codeSize += 1;
      } else {
        emit(clearCode);
        reset();
      }
    }
    previous = current;
  }

  emit(previous);
  emit(endCode);
  if (bitCount > 0) output.push(bitBuffer & 0xff);

  return Buffer.from(output);
}

function toSubBlocks(data) {
  const chunks = [];
  for (let offset = 0; offset < data.length; offset += 255) {
    const slice = data.subarray(offset, offset + 255);
    chunks.push(Buffer.from([slice.length]), slice);
  }
  chunks.push(Buffer.from([0]));
  return Buffer.concat(chunks);
}

function encodeGif(frames, { width, height, delayMs = 100, loop = 0, maxColors = 255 } = {}) {
  if (frames.length === 0) throw new Error('no frames to encode');

  const palette = buildPalette(frames.map((frame) => frame.pixels), maxColors);
  const map = makeMapper(palette);

  const transparentIndex = palette.length;
  const tableSize = Math.max(2, Math.ceil(Math.log2(palette.length + 1)));
  const tableEntries = 1 << tableSize;

  const parts = [];

  parts.push(Buffer.from('GIF89a', 'ascii'));
  const screen = Buffer.alloc(7);
  screen.writeUInt16LE(width, 0);
  screen.writeUInt16LE(height, 2);
  screen[4] = 0x80 | ((tableSize - 1) & 0x07);
  screen[5] = 0;
  screen[6] = 0;
  parts.push(screen);

  const table = Buffer.alloc(tableEntries * 3);
  for (let i = 0; i < palette.length; i += 1) {
    table[i * 3] = palette[i][0];
    table[i * 3 + 1] = palette[i][1];
    table[i * 3 + 2] = palette[i][2];
  }
  parts.push(table);

  const netscape = Buffer.alloc(19);
  netscape[0] = 0x21;
  netscape[1] = 0xff;
  netscape[2] = 11;
  netscape.write('NETSCAPE2.0', 3, 'ascii');
  netscape[14] = 3;
  netscape[15] = 1;
  netscape.writeUInt16LE(loop, 16);
  netscape[18] = 0;
  parts.push(netscape);

  const delayHundredths = Math.max(2, Math.round(delayMs / 10));
  let previousPixels = null;

  for (const frame of frames) {
    const indices = new Uint8Array(width * height);

    for (let p = 0, i = 0; p < indices.length; p += 1, i += 4) {
      const r = frame.pixels[i];
      const g = frame.pixels[i + 1];
      const b = frame.pixels[i + 2];

      if (previousPixels
        && previousPixels[i] === r
        && previousPixels[i + 1] === g
        && previousPixels[i + 2] === b) {
        indices[p] = transparentIndex;
      } else {
        indices[p] = map(r, g, b);
      }
    }

    const gce = Buffer.alloc(8);
    gce[0] = 0x21;
    gce[1] = 0xf9;
    gce[2] = 4;
    gce[3] = (1 << 2) | (previousPixels ? 1 : 0);
    gce.writeUInt16LE(delayHundredths, 4);
    gce[6] = previousPixels ? transparentIndex : 0;
    gce[7] = 0;
    parts.push(gce);

    const descriptor = Buffer.alloc(10);
    descriptor[0] = 0x2c;
    descriptor.writeUInt16LE(0, 1);
    descriptor.writeUInt16LE(0, 3);
    descriptor.writeUInt16LE(width, 5);
    descriptor.writeUInt16LE(height, 7);
    descriptor[9] = 0;
    parts.push(descriptor);

    const minimumCodeSize = Math.max(2, tableSize);
    parts.push(Buffer.from([minimumCodeSize]));
    parts.push(toSubBlocks(lzwEncode(indices, minimumCodeSize)));

    previousPixels = frame.pixels;
  }

  parts.push(Buffer.from([0x3b]));
  return Buffer.concat(parts);
}

module.exports = { decodePng, encodeGif, buildPalette };
