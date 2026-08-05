'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('node:zlib');

const {
  readZip, readZipAsFiles, createZip, looksLikeZip, safeEntryName, crc32, ZipError,
} = require('../../src/lib/archive/zip');
const {
  parseMultipartBody, parseBoundary, sanitiseFilename, MultipartError,
} = require('../../src/lib/http/multipart');

test('a written archive reads back byte-identical', () => {
  const files = {
    'index.html': '<!DOCTYPE html><html lang="fa"><body><h1>سلام</h1></body></html>',
    'src/app.js': 'export const answer = 42;\n'.repeat(40),
    'assets/styles.css': 'body { margin: 0 }',
    'README.md': '# پروژه\n\nتوضیحات.',
  };

  const archive = createZip(files);
  assert.ok(looksLikeZip(archive), 'output is recognisably a ZIP');

  const back = readZipAsFiles(archive);
  assert.deepEqual(Object.keys(back).sort(), Object.keys(files).sort());
  for (const [name, content] of Object.entries(files)) {
    assert.equal(back[name].toString('utf8'), content, name);
  }
});

test('archives are reproducible — same input, same bytes', () => {
  const files = { 'a.txt': 'hello', 'b/c.txt': 'world' };
  assert.deepEqual(createZip(files), createZip(files));
});

test('empty files and empty archives round-trip', () => {
  const archive = createZip({ 'empty.txt': '', '.gitkeep': 'x' });
  const back = readZipAsFiles(archive);
  assert.equal(back['empty.txt'].length, 0);

  const nothing = createZip({});
  assert.equal(readZip(nothing).entries.length, 0);
});

test('binary content survives unchanged', () => {
  const binary = Buffer.alloc(5000);
  for (let i = 0; i < binary.length; i += 1) binary[i] = (i * 37) & 0xff;

  const back = readZipAsFiles(createZip({ 'blob.bin': binary }));
  assert.deepEqual(back['blob.bin'], binary);
});

test('incompressible data is stored rather than inflated', () => {
  const random = Buffer.alloc(2048);
  for (let i = 0; i < random.length; i += 1) random[i] = (i * 91 + (i % 7) * 53) & 0xff;

  const archive = createZip({ 'noise.bin': random });
  assert.deepEqual(readZipAsFiles(archive)['noise.bin'], random);
  assert.ok(archive.length < random.length * 1.5, `archive ballooned to ${archive.length}`);
});

test('entry names that escape the archive root are refused', () => {
  for (const name of [
    '../etc/passwd',
    '../../secret',
    'a/../../b',
    '/etc/passwd',
    'C:\\Windows\\system32',
    '..\\..\\windows',
  ]) {
    assert.throws(() => safeEntryName(name), ZipError, `${name} should be refused`);
  }
});

test('harmless names are normalised rather than refused', () => {
  assert.equal(safeEntryName('./src/app.js'), 'src/app.js');
  assert.equal(safeEntryName('src//app.js'), 'src/app.js');
  assert.equal(safeEntryName('src\\app.js'), 'src/app.js');
  assert.equal(safeEntryName('a/./b/c.txt'), 'a/b/c.txt');
});

test('a traversing entry name is caught when reading a real archive', () => {
  const evil = handBuiltArchive([{ name: '../../etc/passwd', content: Buffer.from('root:x:0:0') }]);
  assert.throws(() => readZip(evil), (error) => (
    error instanceof ZipError && error.code === 'ZIP_TRAVERSAL'
  ));
});

test('a zip bomb is refused before it is inflated', () => {
  const payload = Buffer.alloc(8 * 1024 * 1024, 0);
  const bomb = handBuiltArchive([{ name: 'bomb.bin', content: payload }]);

  assert.throws(
    () => readZip(bomb, { maxEntrySize: 64 * 1024 }),
    (error) => error instanceof ZipError && error.code === 'ZIP_TOO_LARGE',
  );
});

test('the total expanded size is capped across entries', () => {
  const entries = Array.from({ length: 12 }, (unused, index) => ({
    name: `file${index}.bin`,
    content: Buffer.alloc(100 * 1024, index),
  }));

  assert.throws(
    () => readZip(handBuiltArchive(entries), { maxEntrySize: 512 * 1024, maxTotalSize: 400 * 1024 }),
    (error) => error instanceof ZipError && error.code === 'ZIP_TOO_LARGE',
  );
});

test('an entry flood is refused', () => {
  const entries = Array.from({ length: 60 }, (unused, index) => ({
    name: `f${index}.txt`, content: Buffer.from('x'),
  }));
  assert.throws(
    () => readZip(handBuiltArchive(entries), { maxEntries: 20 }),
    (error) => error instanceof ZipError && error.code === 'ZIP_TOO_MANY_ENTRIES',
  );
});

test('a symlink entry is refused', () => {
  const archive = handBuiltArchive(
    [{ name: 'link', content: Buffer.from('/etc/shadow') }],
    { versionMadeBy: 0x031e, externalAttributes: (0xa1ff << 16) >>> 0 },
  );
  assert.throws(() => readZip(archive), (error) => (
    error instanceof ZipError && error.code === 'ZIP_SYMLINK'
  ));
});

test('a corrupt entry fails its CRC check rather than being served', () => {
  const archive = createZip({ 'a.txt': 'the original content, long enough to compress' });
  const copy = Buffer.from(archive);
  copy[40] ^= 0xff;

  assert.throws(() => readZip(copy), ZipError);
});

test('a file that is not an archive is reported as such', () => {
  assert.throws(
    () => readZip(Buffer.from('this is a plain text file, not a zip')),
    (error) => error instanceof ZipError && error.code === 'ZIP_NOT_ARCHIVE',
  );
  assert.equal(looksLikeZip(Buffer.from('nope')), false);
});

test('an encrypted archive is refused with a clear reason', () => {
  const archive = handBuiltArchive([{ name: 'a.txt', content: Buffer.from('x') }], { flags: 0x0001 });
  assert.throws(() => readZip(archive), (error) => (
    error instanceof ZipError && error.code === 'ZIP_ENCRYPTED'
  ));
});

test('duplicate entry names are refused', () => {
  const archive = handBuiltArchive([
    { name: 'a.txt', content: Buffer.from('first') },
    { name: 'a.txt', content: Buffer.from('second') },
  ]);
  assert.throws(() => readZip(archive), (error) => (
    error instanceof ZipError && error.code === 'ZIP_DUPLICATE'
  ));
});

test('directory entries are dropped, their files kept', () => {
  const archive = handBuiltArchive([
    { name: 'src/', content: Buffer.alloc(0) },
    { name: 'src/app.js', content: Buffer.from('x') },
  ]);
  const { entries } = readZip(archive);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].name, 'src/app.js');
});

test('crc32 matches the known value for a standard vector', () => {
  assert.equal(crc32(Buffer.from('123456789')), 0xcbf43926);
});

test('a boundary is read from well-formed content types', () => {
  assert.equal(parseBoundary('multipart/form-data; boundary=abc123'), 'abc123');
  assert.equal(parseBoundary('multipart/form-data; boundary="with spaces ok"'), null);
  assert.equal(parseBoundary('multipart/form-data;boundary=xyz'), 'xyz');
  assert.equal(parseBoundary('MULTIPART/FORM-DATA; BOUNDARY=Xyz'), 'Xyz');
});

test('a non-multipart or malformed content type yields no boundary', () => {
  assert.equal(parseBoundary('application/json'), null);
  assert.equal(parseBoundary('multipart/form-data'), null);
  assert.equal(parseBoundary(undefined), null);
  assert.equal(parseBoundary(`multipart/form-data; boundary=${'a'.repeat(71)}`), null);
});

const BOUNDARY = '----KNJudgeTestBoundary';

function buildBody(parts) {
  const chunks = [];
  for (const part of parts) {
    chunks.push(Buffer.from(`--${BOUNDARY}\r\n`, 'utf8'));
    let disposition = `content-disposition: form-data; name="${part.name}"`;
    if (part.filename !== undefined) disposition += `; filename="${part.filename}"`;
    if (part.filenameStar) disposition = `content-disposition: form-data; name="${part.name}"; filename*=${part.filenameStar}`;
    chunks.push(Buffer.from(`${disposition}\r\n`, 'utf8'));
    if (part.contentType) chunks.push(Buffer.from(`content-type: ${part.contentType}\r\n`, 'utf8'));
    chunks.push(Buffer.from('\r\n', 'utf8'));
    chunks.push(Buffer.isBuffer(part.content) ? part.content : Buffer.from(String(part.content), 'utf8'));
    chunks.push(Buffer.from('\r\n', 'utf8'));
  }
  chunks.push(Buffer.from(`--${BOUNDARY}--\r\n`, 'utf8'));
  return Buffer.concat(chunks);
}

test('fields and files are separated correctly', () => {
  const body = buildBody([
    { name: 'title', content: 'شمارندهٔ کلیک' },
    { name: 'difficulty', content: 'easy' },
    { name: 'starter', filename: 'init.zip', contentType: 'application/zip', content: createZip({ 'a.txt': 'x' }) },
  ]);

  const { fields, files } = parseMultipartBody(body, BOUNDARY);

  assert.equal(fields.title, 'شمارندهٔ کلیک');
  assert.equal(fields.difficulty, 'easy');
  assert.equal(files.length, 1);
  assert.equal(files[0].field, 'starter');
  assert.equal(files[0].filename, 'init.zip');
  assert.equal(files[0].contentType, 'application/zip');
  assert.ok(looksLikeZip(files[0].content), 'the uploaded bytes survived intact');
});

test('binary payloads are not corrupted by the split', () => {
  const tricky = Buffer.concat([
    Buffer.from('\r\n--not-the-boundary\r\n', 'utf8'),
    Buffer.from([0x00, 0xff, 0x0d, 0x0a, 0x1a, 0x89, 0x50]),
    Buffer.from(`--${BOUNDARY}x\r\n`, 'utf8'),
  ]);

  const { files } = parseMultipartBody(buildBody([
    { name: 'f', filename: 'tricky.bin', content: tricky },
  ]), BOUNDARY);

  assert.deepEqual(files[0].content, tricky);
});

test('a UTF-8 filename sent as filename* is decoded', () => {
  const body = buildBody([{
    name: 'f',
    filenameStar: "UTF-8''%D9%BE%D8%B1%D9%88%DA%98%D9%87.zip",
    content: 'x',
  }]);
  const { files } = parseMultipartBody(body, BOUNDARY);
  assert.equal(files[0].filename, 'پروژه.zip');
});

test('an oversized file is refused', () => {
  const body = buildBody([
    { name: 'f', filename: 'big.bin', content: Buffer.alloc(200 * 1024, 7) },
  ]);
  assert.throws(
    () => parseMultipartBody(body, BOUNDARY, { maxFileSize: 64 * 1024 }),
    (error) => error instanceof MultipartError && error.status === 413,
  );
});

test('too many files or fields are refused', () => {
  const many = Array.from({ length: 10 }, (unused, index) => ({
    name: `f${index}`, filename: `f${index}.txt`, content: 'x',
  }));
  assert.throws(
    () => parseMultipartBody(buildBody(many), BOUNDARY, { maxFiles: 3 }),
    (error) => error instanceof MultipartError && error.status === 413,
  );
});

test('a truncated body is refused rather than half-parsed', () => {
  const complete = buildBody([{ name: 'f', filename: 'a.txt', content: 'hello' }]);
  const truncated = complete.subarray(0, complete.length - 30);
  assert.throws(() => parseMultipartBody(truncated, BOUNDARY), MultipartError);
});

test('a part with no name is refused', () => {
  const body = Buffer.from(
    `--${BOUNDARY}\r\ncontent-disposition: form-data\r\n\r\nvalue\r\n--${BOUNDARY}--\r\n`,
    'utf8',
  );
  assert.throws(() => parseMultipartBody(body, BOUNDARY), MultipartError);
});

test('client-supplied filenames are reduced to a safe basename', () => {
  assert.equal(sanitiseFilename('../../etc/passwd'), 'passwd');
  assert.equal(sanitiseFilename('/absolute/path/file.zip'), 'file.zip');
  assert.equal(sanitiseFilename('C:\\Users\\me\\project.zip'), 'project.zip');
  assert.equal(sanitiseFilename('..'), 'upload');
  assert.equal(sanitiseFilename('.hidden'), 'hidden');
  assert.equal(sanitiseFilename(''), 'upload');
  assert.equal(sanitiseFilename('my project-v2.zip'), 'my project-v2.zip');
  assert.equal(sanitiseFilename('پروژهٔ من.zip'), 'پروژهٔ من.zip');
});

test('control characters are stripped from filenames', () => {
  const nasty = `evil${String.fromCharCode(0)}name${String.fromCharCode(10)}.zip`;
  assert.equal(sanitiseFilename(nasty), 'evilname.zip');
});

test('an absurdly long filename is truncated but keeps its extension', () => {
  const name = sanitiseFilename(`${'a'.repeat(400)}.zip`);
  assert.ok(name.length <= 180, `still ${name.length} characters`);
  assert.ok(name.endsWith('.zip'), 'the extension survived');
});

function handBuiltArchive(entries, overrides = {}) {
  const locals = [];
  const centrals = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuffer = Buffer.from(entry.name, 'utf8');
    const deflated = zlib.deflateRawSync(entry.content);
    const crc = crc32(entry.content);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(overrides.flags || 0, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(deflated.length, 18);
    local.writeUInt32LE(entry.content.length, 22);
    local.writeUInt16LE(nameBuffer.length, 26);
    locals.push(local, nameBuffer, deflated);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(overrides.versionMadeBy || 0x031e, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(overrides.flags || 0, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(deflated.length, 20);
    central.writeUInt32LE(entry.content.length, 24);
    central.writeUInt16LE(nameBuffer.length, 28);
    central.writeUInt32LE(overrides.externalAttributes || 0, 38);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, nameBuffer);

    offset += local.length + nameBuffer.length + deflated.length;
  }

  const centralBuffer = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuffer.length, 12);
  eocd.writeUInt32LE(offset, 16);

  return Buffer.concat([...locals, centralBuffer, eocd]);
}
