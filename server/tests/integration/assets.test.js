'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');

const db = require('../helpers/db');
const createApp = require('../../src/app');
const { actor, makeExercise } = require('../helpers/factory');
const Asset = require('../../src/models/Asset');
const storage = require('../../src/services/storage.service');
const { createZip, readZipAsFiles } = require('../../src/lib/archive/zip');
const { ROLES } = require('../../src/config/constants');

let app;

test.before(async () => {
  await db.start();
  app = createApp();
});
test.after(async () => db.stop());
test.beforeEach(async () => db.clear());

const STARTER = () => createZip({
  'index.html': '<!DOCTYPE html><html lang="fa"><body><div id="app"></div></body></html>',
  'styles.css': 'body { margin: 0 }',
  'app.js': "console.log('start');",
  'README.md': '# پروژهٔ شروع',
});

function postFile(agent, { purpose, filename = 'init.zip', content, contentType = 'application/zip' }) {
  return agent
    .post('/api/assets')
    .field('purpose', purpose)
    .attach('file', content, { filename, contentType });
}

test('an instructor uploads a starter archive and gets its listing back', async () => {
  const instructor = await actor(app, ROLES.INSTRUCTOR);

  const response = await postFile(instructor, { purpose: 'exercise-starter', content: STARTER() });

  assert.equal(response.status, 201);
  const asset = response.body.data;
  assert.equal(asset.filename, 'init.zip');
  assert.equal(asset.contentType, 'application/zip');
  assert.ok(asset.size > 0);
  assert.equal(asset.checksum.length, 64);

  assert.equal(asset.archive.entryCount, 4);
  const names = asset.archive.entries.map((entry) => entry.name).sort();
  assert.deepEqual(names, ['README.md', 'app.js', 'index.html', 'styles.css']);
});

test('the uploaded bytes come back byte-identical', async () => {
  const instructor = await actor(app, ROLES.INSTRUCTOR);
  const original = STARTER();

  const upload = await postFile(instructor, { purpose: 'exercise-starter', content: original });
  const download = await instructor
    .get(`/api/assets/${upload.body.data.id}/download`)
    .responseType('blob');

  assert.equal(download.status, 200);
  assert.deepEqual(download.body, original, 'a round trip through GridFS changed the bytes');

  const files = readZipAsFiles(download.body);
  assert.match(files['index.html'].toString('utf8'), /<div id="app">/);
});

test('identical uploads are stored once', async () => {
  const instructor = await actor(app, ROLES.INSTRUCTOR);
  const content = STARTER();

  const first = await postFile(instructor, { purpose: 'exercise-starter', content });
  const second = await postFile(instructor, { purpose: 'exercise-starter', content });

  assert.equal(first.body.data.id, second.body.data.id, 'the same bytes produced a second asset');
  assert.equal(await Asset.countDocuments(), 1);
});

test('a file whose real type contradicts its claim is refused', async () => {
  const instructor = await actor(app, ROLES.INSTRUCTOR);

  const response = await postFile(instructor, {
    purpose: 'exercise-starter',
    filename: 'starter.zip',
    contentType: 'application/zip',
    content: Buffer.from('#!/bin/sh\nrm -rf /\n'),
  });

  assert.equal(response.status, 422);
  assert.match(JSON.stringify(response.body.error), /actually/i);
});

test('a hostile archive is refused at upload, not at judging time', async () => {
  const instructor = await actor(app, ROLES.INSTRUCTOR);

  const evil = Buffer.from(createZip({ 'safe.txt': 'x' }));
  const patched = Buffer.from(
    evil.toString('binary').split('safe.txt').join('../evil'),
    'binary',
  );

  const response = await postFile(instructor, { purpose: 'exercise-starter', content: patched });
  assert.equal(response.status, 422);
  assert.match(JSON.stringify(response.body.error), /rejected|escape|root/i);
});

test('an empty upload is refused', async () => {
  const instructor = await actor(app, ROLES.INSTRUCTOR);
  const response = await instructor.post('/api/assets').field('purpose', 'exercise-starter');
  assert.equal(response.status, 422);
});

test('an unknown purpose is refused with the list of valid ones', async () => {
  const instructor = await actor(app, ROLES.INSTRUCTOR);
  const response = await postFile(instructor, { purpose: 'take-over-the-server', content: STARTER() });
  assert.equal(response.status, 422);
  assert.match(JSON.stringify(response.body.error), /exercise-starter/);
});

test('a student cannot upload a starter archive', async () => {
  const student = await actor(app, ROLES.STUDENT);
  const response = await postFile(student, { purpose: 'exercise-starter', content: STARTER() });
  assert.equal(response.status, 403);
});

test('a student may upload their own submission archive', async () => {
  const student = await actor(app, ROLES.STUDENT);
  const response = await postFile(student, {
    purpose: 'submission-archive', filename: 'my-project.zip', content: STARTER(),
  });
  assert.equal(response.status, 201);
});

test("a student cannot read another student's submission archive", async () => {
  const alice = await actor(app, ROLES.STUDENT);
  const bob = await actor(app, ROLES.STUDENT);

  const upload = await postFile(alice, { purpose: 'submission-archive', content: STARTER() });
  const id = upload.body.data.id;

  assert.equal((await bob.get(`/api/assets/${id}`)).status, 404);
  assert.equal((await bob.get(`/api/assets/${id}/download`)).status, 404);
});

test('staff may read a submission archive, because they review it', async () => {
  const student = await actor(app, ROLES.STUDENT);
  const ta = await actor(app, ROLES.TA);

  const upload = await postFile(student, { purpose: 'submission-archive', content: STARTER() });
  assert.equal((await ta.get(`/api/assets/${upload.body.data.id}`)).status, 200);
});

test('a student cannot read a reference solution archive', async () => {
  const instructor = await actor(app, ROLES.INSTRUCTOR);
  const student = await actor(app, ROLES.STUDENT);

  const upload = await postFile(instructor, {
    purpose: 'exercise-solution', filename: 'solution.zip', content: STARTER(),
  });

  assert.equal((await student.get(`/api/assets/${upload.body.data.id}`)).status, 404);
  assert.equal((await student.get(`/api/assets/${upload.body.data.id}/download`)).status, 404);
});

test("a published exercise's starter is readable by students", async () => {
  const instructor = await actor(app, ROLES.INSTRUCTOR);
  const student = await actor(app, ROLES.STUDENT);

  const exercise = await makeExercise({ author: instructor.model, published: true });
  const upload = await postFile(instructor, { purpose: 'exercise-starter', content: STARTER() });
  await storage.attach(upload.body.data.id, { exercise: exercise._id });

  assert.equal((await student.get(`/api/assets/${upload.body.data.id}/download`)).status, 200);
});

test("an unpublished exercise's starter is not readable by students", async () => {
  const instructor = await actor(app, ROLES.INSTRUCTOR);
  const student = await actor(app, ROLES.STUDENT);

  const exercise = await makeExercise({ author: instructor.model, published: false });
  const upload = await postFile(instructor, { purpose: 'exercise-starter', content: STARTER() });
  await storage.attach(upload.body.data.id, { exercise: exercise._id });

  assert.equal((await student.get(`/api/assets/${upload.body.data.id}/download`)).status, 404);
});

test('an anonymous caller gets nothing', async () => {
  const instructor = await actor(app, ROLES.INSTRUCTOR);
  const upload = await postFile(instructor, { purpose: 'exercise-starter', content: STARTER() });

  const response = await request(app).get(`/api/assets/${upload.body.data.id}`);
  assert.equal(response.status, 401);
});

test('a single file can be read out of an archive as text', async () => {
  const instructor = await actor(app, ROLES.INSTRUCTOR);
  const upload = await postFile(instructor, { purpose: 'exercise-starter', content: STARTER() });

  const response = await instructor.get(`/api/assets/${upload.body.data.id}/file/index.html`);
  assert.equal(response.status, 200);
  assert.equal(response.body.data.binary, false);
  assert.match(response.body.data.content, /<div id="app">/);
});

test('a nested path inside an archive is readable', async () => {
  const instructor = await actor(app, ROLES.INSTRUCTOR);
  const archive = createZip({ 'src/components/card.js': 'export const Card = () => null;' });
  const upload = await postFile(instructor, { purpose: 'exercise-starter', content: archive });

  const response = await instructor.get(`/api/assets/${upload.body.data.id}/file/src/components/card.js`);
  assert.equal(response.status, 200);
  assert.match(response.body.data.content, /export const Card/);
});

test('a binary entry is flagged rather than returned as mangled text', async () => {
  const instructor = await actor(app, ROLES.INSTRUCTOR);
  const binary = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01, 0x02, 0x00, 0xff]);
  const upload = await postFile(instructor, {
    purpose: 'exercise-starter', content: createZip({ 'logo.png': binary }),
  });

  const response = await instructor.get(`/api/assets/${upload.body.data.id}/file/logo.png`);
  assert.equal(response.status, 200);
  assert.equal(response.body.data.binary, true);
  assert.equal(response.body.data.content, null);
});

test('asking for a file that is not in the archive is a 404', async () => {
  const instructor = await actor(app, ROLES.INSTRUCTOR);
  const upload = await postFile(instructor, { purpose: 'exercise-starter', content: STARTER() });

  const response = await instructor.get(`/api/assets/${upload.body.data.id}/file/nope.txt`);
  assert.equal(response.status, 404);
});

test('a download is served as an inert attachment', async () => {
  const instructor = await actor(app, ROLES.INSTRUCTOR);
  const upload = await postFile(instructor, { purpose: 'exercise-starter', content: STARTER() });

  const response = await instructor.get(`/api/assets/${upload.body.data.id}/download`);

  assert.equal(response.headers['x-content-type-options'], 'nosniff');
  assert.match(response.headers['content-disposition'], /^attachment;/);
  assert.match(response.headers['content-security-policy'], /sandbox/);
});

test('a non-ASCII filename survives the download header', async () => {
  const instructor = await actor(app, ROLES.INSTRUCTOR);
  const upload = await postFile(instructor, {
    purpose: 'exercise-starter', filename: 'پروژه.zip', content: STARTER(),
  });

  const response = await instructor.get(`/api/assets/${upload.body.data.id}/download`);
  assert.match(response.headers['content-disposition'], /filename="[^"]*\.zip"/);
  assert.match(response.headers['content-disposition'], /filename\*=UTF-8''/);
});

test('a repeat download with a matching ETag is a 304', async () => {
  const instructor = await actor(app, ROLES.INSTRUCTOR);
  const upload = await postFile(instructor, { purpose: 'exercise-starter', content: STARTER() });

  const first = await instructor.get(`/api/assets/${upload.body.data.id}/download`);
  const etag = first.headers.etag;
  assert.ok(etag, 'no ETag was sent');

  const second = await instructor
    .get(`/api/assets/${upload.body.data.id}/download`)
    .set('If-None-Match', etag);
  assert.equal(second.status, 304);
});

test('an uploader may delete their own unattached file', async () => {
  const instructor = await actor(app, ROLES.INSTRUCTOR);
  const upload = await postFile(instructor, { purpose: 'exercise-starter', content: STARTER() });

  assert.equal((await instructor.delete(`/api/assets/${upload.body.data.id}`)).status, 204);
  assert.equal(await Asset.countDocuments(), 0);
});

test('a file in use cannot be deleted out from under its exercise', async () => {
  const instructor = await actor(app, ROLES.INSTRUCTOR);
  const exercise = await makeExercise({ author: instructor.model });
  const upload = await postFile(instructor, { purpose: 'exercise-starter', content: STARTER() });
  await storage.attach(upload.body.data.id, { exercise: exercise._id });

  const response = await instructor.delete(`/api/assets/${upload.body.data.id}`);
  assert.equal(response.status, 400);
  assert.equal(response.body.error.code, 'ASSET_IN_USE');
});

test('orphaned uploads are swept, attached ones are not', async () => {
  const instructor = await actor(app, ROLES.INSTRUCTOR);
  const exercise = await makeExercise({ author: instructor.model });

  const orphan = await postFile(instructor, { purpose: 'exercise-starter', content: STARTER() });
  const kept = await postFile(instructor, {
    purpose: 'exercise-starter', content: createZip({ 'other.txt': 'different bytes' }),
  });
  await storage.attach(kept.body.data.id, { exercise: exercise._id });

  await Asset.collection.updateOne(
    { _id: new (require('mongoose').Types.ObjectId)(String(orphan.body.data.id)) },
    { $set: { createdAt: new Date(Date.now() - 48 * 60 * 60 * 1000) } },
  );

  const swept = await storage.sweepOrphans({ olderThanMs: 24 * 60 * 60 * 1000 });
  assert.equal(swept, 1);
  assert.equal(await Asset.countDocuments(), 1);
  assert.ok(await Asset.findById(kept.body.data.id), 'the attached asset was swept');
});

test('a recent orphan is left alone', async () => {
  const instructor = await actor(app, ROLES.INSTRUCTOR);
  await postFile(instructor, { purpose: 'exercise-starter', content: STARTER() });

  assert.equal(await storage.sweepOrphans({ olderThanMs: 24 * 60 * 60 * 1000 }), 0);
  assert.equal(await Asset.countDocuments(), 1);
});
