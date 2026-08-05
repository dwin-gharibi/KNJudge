'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('node:zlib');
const path = require('node:path');

const { decodePng, encodeGif, buildPalette } = require(
  path.join(__dirname, '..', '..', '..', 'scripts', 'lib', 'gif.js'),
);

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();

function crc32(buffer) {
  let c = 0xffffffff;
  for (const byte of buffer) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  return pb <= pc ? b : c;
}

function encodePng(pixels, width, height, filterType = 0) {
  const bpp = 4;
  const stride = width * bpp;
  const raw = Buffer.alloc((stride + 1) * height);

  for (let y = 0; y < height; y += 1) {
    const rowStart = y * (stride + 1);
    raw[rowStart] = filterType;
    for (let x = 0; x < stride; x += 1) {
      const value = pixels[y * stride + x];
      const a = x >= bpp ? pixels[y * stride + x - bpp] : 0;
      const b = y > 0 ? pixels[(y - 1) * stride + x] : 0;
      const c = x >= bpp && y > 0 ? pixels[(y - 1) * stride + x - bpp] : 0;

      let out;
      switch (filterType) {
        case 1: out = value - a; break;
        case 2: out = value - b; break;
        case 3: out = value - ((a + b) >> 1); break;
        case 4: out = value - paeth(a, b, c); break;
        default: out = value;
      }
      raw[rowStart + 1 + x] = out & 0xff;
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function sampleImage(width, height, seed = 0) {
  const pixels = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4;
      pixels[i] = (x * 3 + seed * 17) & 0xff;
      pixels[i + 1] = (y * 5 + seed * 31) & 0xff;
      pixels[i + 2] = x < width / 2 ? 20 : 200;
      pixels[i + 3] = 255;
    }
  }
  return pixels;
}

function parseGif(buffer) {
  assert.equal(buffer.toString('ascii', 0, 6), 'GIF89a', 'magic');

  const width = buffer.readUInt16LE(6);
  const height = buffer.readUInt16LE(8);
  const packed = buffer[10];
  const tableEntries = packed & 0x80 ? 1 << ((packed & 0x07) + 1) : 0;

  let offset = 13 + tableEntries * 3;
  const frames = [];
  let loop = null;
  let pendingDelay = null;
  let pendingTransparent = null;

  const skipSubBlocks = () => {
    let size;
    while ((size = buffer[offset]) !== 0) {
      if (size === undefined || offset + 1 + size > buffer.length) {
        throw new Error(`sub-block overruns the buffer at ${offset}`);
      }
      offset += 1 + size;
    }
    offset += 1;
  };

  for (;;) {
    if (offset >= buffer.length) throw new Error('ran off the end without a trailer');
    const marker = buffer[offset];

    if (marker === 0x3b) {
      assert.equal(offset, buffer.length - 1, 'trailer must be the final byte');
      break;
    }

    if (marker === 0x21) {
      const label = buffer[offset + 1];
      if (label === 0xf9) {
        assert.equal(buffer[offset + 2], 4, 'graphic control block size');
        pendingDelay = buffer.readUInt16LE(offset + 4);
        pendingTransparent = buffer[offset + 3] & 1 ? buffer[offset + 6] : null;
      } else if (label === 0xff) {
        assert.equal(buffer.toString('ascii', offset + 3, offset + 14), 'NETSCAPE2.0');
        loop = buffer.readUInt16LE(offset + 16);
      }
      offset += 2;
      skipSubBlocks();
      continue;
    }

    if (marker === 0x2c) {
      const frame = {
        left: buffer.readUInt16LE(offset + 1),
        top: buffer.readUInt16LE(offset + 3),
        width: buffer.readUInt16LE(offset + 5),
        height: buffer.readUInt16LE(offset + 7),
        delay: pendingDelay,
        transparent: pendingTransparent,
      };
      const localPacked = buffer[offset + 9];
      offset += 10;
      if (localPacked & 0x80) offset += 3 * (1 << ((localPacked & 0x07) + 1));

      frame.minimumCodeSize = buffer[offset];
      offset += 1;
      skipSubBlocks();

      frames.push(frame);
      pendingDelay = null;
      pendingTransparent = null;
      continue;
    }

    throw new Error(`unknown block 0x${marker.toString(16)} at ${offset}`);
  }

  return { width, height, tableEntries, frames, loop };
}

test('decodePng reads back what a PNG encoder wrote, for every filter type', () => {
  const width = 23;
  const height = 17;
  const expected = sampleImage(width, height);

  for (const filterType of [0, 1, 2, 3, 4]) {
    const png = encodePng(expected, width, height, filterType);
    const decoded = decodePng(png);

    assert.equal(decoded.width, width, `width, filter ${filterType}`);
    assert.equal(decoded.height, height, `height, filter ${filterType}`);
    assert.deepEqual(
      Buffer.from(decoded.pixels),
      Buffer.from(expected),
      `pixels differ for filter type ${filterType}`,
    );
  }
});

test('decodePng rejects data that is not a PNG', () => {
  assert.throws(() => decodePng(Buffer.from('GIF89a and then some')), /not a PNG/);
});

test('buildPalette never exceeds the GIF colour table limit', () => {
  const pixels = new Uint8Array(4096 * 4);
  for (let i = 0; i < 4096; i += 1) {
    pixels[i * 4] = (i * 7) & 0xff;
    pixels[i * 4 + 1] = (i * 13) & 0xff;
    pixels[i * 4 + 2] = (i * 29) & 0xff;
    pixels[i * 4 + 3] = 255;
  }

  assert.ok(buildPalette([pixels], 255).length <= 255);
  assert.ok(buildPalette([pixels], 4096).length <= 255, 'an over-large request is clamped');
  assert.ok(buildPalette([pixels], 16).length <= 16);
});

test('buildPalette stays inside the RGB range', () => {
  const palette = buildPalette([sampleImage(40, 40)], 32);
  assert.ok(palette.length > 1);
  for (const [r, g, b] of palette) {
    for (const channel of [r, g, b]) {
      assert.ok(Number.isInteger(channel) && channel >= 0 && channel <= 255);
    }
  }
});

test('encodeGif writes a structurally valid GIF89a', () => {
  const width = 32;
  const height = 24;
  const frames = [0, 1, 2].map((seed) => ({ pixels: sampleImage(width, height, seed) }));

  const gif = encodeGif(frames, { width, height, delayMs: 80, maxColors: 64 });
  const parsed = parseGif(gif);

  assert.equal(parsed.width, width);
  assert.equal(parsed.height, height);
  assert.equal(parsed.frames.length, 3);
  assert.equal(parsed.loop, 0, 'loops forever');

  for (const frame of parsed.frames) {
    assert.equal(frame.left, 0);
    assert.equal(frame.top, 0);
    assert.equal(frame.width, width);
    assert.equal(frame.height, height);
    assert.equal(frame.delay, 8, 'delay is expressed in hundredths');
    assert.ok((1 << frame.minimumCodeSize) <= parsed.tableEntries);
  }
});

test('only frames after the first declare a transparent index', () => {
  const frames = [0, 1].map((seed) => ({ pixels: sampleImage(16, 16, seed) }));
  const parsed = parseGif(encodeGif(frames, { width: 16, height: 16 }));

  assert.equal(parsed.frames[0].transparent, null, 'first frame is fully painted');
  assert.notEqual(parsed.frames[1].transparent, null, 'later frames reuse the previous one');
});

test('a static recording compresses to far less than a changing one', () => {
  const width = 160;
  const height = 120;
  const still = sampleImage(width, height);

  const repeated = encodeGif(
    Array.from({ length: 12 }, () => ({ pixels: still })),
    { width, height, maxColors: 64 },
  );
  const changing = encodeGif(
    Array.from({ length: 12 }, (unused, index) => ({ pixels: sampleImage(width, height, index) })),
    { width, height, maxColors: 64 },
  );

  assert.ok(
    repeated.length * 4 < changing.length,
    `expected the static clip to be at least 4x smaller: ${repeated.length} vs ${changing.length}`,
  );
});

test('encodeGif refuses an empty frame list', () => {
  assert.throws(() => encodeGif([], { width: 4, height: 4 }), /no frames/);
});

test('the LZW stream round-trips through an independent decoder', () => {
  const width = 90;
  const height = 70;
  const pixels = sampleImage(width, height);
  const gif = encodeGif([{ pixels }], { width, height, maxColors: 200 });

  const parsed = parseGif(gif);
  const tableStart = 13;
  const palette = [];
  for (let i = 0; i < parsed.tableEntries; i += 1) {
    palette.push([gif[tableStart + i * 3], gif[tableStart + i * 3 + 1], gif[tableStart + i * 3 + 2]]);
  }

  const separator = gif.indexOf(0x2c, tableStart + parsed.tableEntries * 3);
  let offset = separator + 10;
  const minimumCodeSize = gif[offset];
  offset += 1;

  const payload = [];
  let size;
  while ((size = gif[offset]) !== 0) {
    payload.push(gif.subarray(offset + 1, offset + 1 + size));
    offset += 1 + size;
  }

  const indices = lzwDecode(Buffer.concat(payload), minimumCodeSize, width * height);
  assert.equal(indices.length, width * height, 'decoded pixel count');

  let worst = 0;
  for (let p = 0; p < indices.length; p += 1) {
    const entry = palette[indices[p]];
    assert.ok(entry, `index ${indices[p]} is outside the colour table`);
    for (let channel = 0; channel < 3; channel += 1) {
      worst = Math.max(worst, Math.abs(entry[channel] - pixels[p * 4 + channel]));
    }
  }
  assert.ok(worst < 32, `quantisation error too large: ${worst}`);
});

function lzwDecode(bytes, minimumCodeSize, expected) {
  const clearCode = 1 << minimumCodeSize;
  const endCode = clearCode + 1;

  let codeSize;
  let table;
  let next;

  const reset = () => {
    table = [];
    for (let i = 0; i < clearCode; i += 1) table[i] = [i];
    table[clearCode] = [];
    table[endCode] = [];
    next = endCode + 1;
    codeSize = minimumCodeSize + 1;
  };
  reset();

  const output = [];
  let bit = 0;
  let previous = null;
  const totalBits = bytes.length * 8;

  const read = () => {
    let value = 0;
    for (let i = 0; i < codeSize; i += 1) {
      value |= ((bytes[bit >> 3] >> (bit & 7)) & 1) << i;
      bit += 1;
    }
    return value;
  };

  while (bit + codeSize <= totalBits) {
    const code = read();

    if (code === clearCode) {
      reset();
      previous = null;
      continue;
    }
    if (code === endCode) break;

    let entry;
    if (table[code] !== undefined && (code < clearCode || table[code].length > 0)) {
      entry = table[code];
    } else if (previous !== null) {
      entry = [...table[previous], table[previous][0]];
    } else {
      throw new Error(`first code ${code} is not a root`);
    }

    output.push(...entry);

    if (previous !== null && next < 4096) {
      table[next] = [...table[previous], entry[0]];
      next += 1;
      if (next === (1 << codeSize) && codeSize < 12) codeSize += 1;
    }
    previous = code;

    if (output.length >= expected) break;
  }

  return output;
}
