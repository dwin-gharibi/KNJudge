'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');

const db = require('../helpers/db');
const createApp = require('../../src/app');
const { actor, makeUser } = require('../helpers/factory');
const Role = require('../../src/models/Role');
const User = require('../../src/models/User');
const Group = require('../../src/models/Group');
const Invitation = require('../../src/models/Invitation');
const rbac = require('../../src/services/rbac.service');
const { ROLES, USER_STATUS } = require('../../src/config/constants');

let app;

test.before(async () => {
  await db.start();
  app = createApp();
});
test.after(async () => db.stop());
test.beforeEach(async () => {
  await db.clear();
  await Role.ensureDefaults();
  rbac.invalidate();
});

test('the default roles resolve to the expected capabilities', async () => {
  assert.equal((await rbac.permissionsFor('student')).has('submission:create'), true);
  assert.equal((await rbac.permissionsFor('student')).has('exercise:create'), false);

  assert.equal((await rbac.permissionsFor('ta')).has('submission:review'), true);
  assert.equal((await rbac.permissionsFor('ta')).has('exercise:publish'), false);

  assert.equal((await rbac.permissionsFor('instructor')).has('exercise:publish'), true);
  assert.equal((await rbac.permissionsFor('instructor')).has('role:manage'), false);

  assert.equal((await rbac.permissionsFor('admin')).has('role:manage'), true);
});

test('a user whose role no longer exists keeps a usable baseline', async () => {
  const permissions = await rbac.permissionsFor('a-role-that-was-deleted');
  assert.equal(permissions.has('submission:read.own'), true);
  assert.equal(permissions.has('role:manage'), false);
});

test('the signed-in user is told what they may do', async () => {
  const student = await actor(app, ROLES.STUDENT);
  const response = await student.get('/api/auth/me');

  assert.equal(response.status, 200);
  const { permissions } = response.body.data.user;
  assert.ok(Array.isArray(permissions), 'no permission list was sent to the client');
  assert.ok(permissions.includes('submission:create'));
  assert.ok(!permissions.includes('user:delete'));
});

test('an admin can create a custom role and assign it', async () => {
  const admin = await actor(app, ROLES.ADMIN);

  const create = await admin.post('/api/roles').send({
    key: 'grader',
    name: { fa: 'مصحح', en: 'Grader' },
    description: { fa: 'فقط بررسی ارسال‌ها.', en: 'Reviews submissions only.' },
    rank: 1,
    permissions: ['exercise:read', 'submission:read.any', 'submission:review'],
  });

  assert.equal(create.status, 201);
  assert.deepEqual(create.body.data.permissions.sort(), [
    'exercise:read', 'submission:read.any', 'submission:review',
  ].sort());
  assert.equal(create.body.data.system, false);

  const user = await makeUser({ role: 'student' });
  const assign = await admin.patch(`/api/people/${user._id}/role`).send({ role: 'grader' });
  assert.equal(assign.status, 200);
  assert.equal(assign.body.data.role, 'grader');
});

test('a custom role actually gates the routes it does not grant', async () => {
  const admin = await actor(app, ROLES.ADMIN);
  await admin.post('/api/roles').send({
    key: 'reviewer',
    name: { fa: 'بازبین', en: 'Reviewer' },
    rank: 1,
    permissions: ['exercise:read', 'submission:read.any'],
  });

  const reviewer = await actor(app, 'reviewer');

  assert.equal((await reviewer.get('/api/exercises')).status, 200);
  const denied = await reviewer.get('/api/people');
  assert.equal(denied.status, 403);
  assert.equal(denied.body.error.code, 'PERMISSION_DENIED');
  assert.ok(denied.body.error.details.missing.includes('user:read'));
});

test('an unknown permission is refused rather than silently dropped', async () => {
  const admin = await actor(app, ROLES.ADMIN);
  const response = await admin.post('/api/roles').send({
    key: 'typo',
    name: { fa: 'خطا', en: 'Typo' },
    permissions: ['exercise:pubish'],
  });

  assert.equal(response.status, 422);
  assert.match(JSON.stringify(response.body.error), /exercise:pubish/);
});

test('a built-in role cannot be deleted, but its permissions can change', async () => {
  const admin = await actor(app, ROLES.ADMIN);

  const deleted = await admin.delete('/api/roles/ta');
  assert.equal(deleted.status, 400);
  assert.equal(deleted.body.error.code, 'ROLE_IS_SYSTEM');

  const updated = await admin.patch('/api/roles/ta').send({
    permissions: ['exercise:read', 'submission:read.any', 'submission:review', 'exercise:publish'],
  });
  assert.equal(updated.status, 200);
  assert.ok(updated.body.data.permissions.includes('exercise:publish'));
});

test('narrowing a role signs out everyone who holds it', async () => {
  const admin = await actor(app, ROLES.ADMIN);
  const ta = await actor(app, ROLES.TA);

  assert.equal((await ta.get('/api/auth/me')).status, 200);
  await admin.patch('/api/roles/ta').send({ permissions: ['exercise:read'] });

  const after = await ta.get('/api/auth/me');
  assert.equal(after.status, 401);
});

test('a role still held by users cannot be deleted', async () => {
  const admin = await actor(app, ROLES.ADMIN);
  await admin.post('/api/roles').send({
    key: 'temp', name: { fa: 'موقت', en: 'Temp' }, permissions: ['exercise:read'],
  });
  await makeUser({ role: 'temp' });

  const response = await admin.delete('/api/roles/temp');
  assert.equal(response.status, 409);
  assert.equal(response.body.error.code, 'ROLE_IN_USE');
});

test('a role change that would leave nobody able to administer is refused', async () => {
  const admin = await actor(app, ROLES.ADMIN);

  const response = await admin.patch('/api/roles/admin').send({
    permissions: ['exercise:read', 'submission:read.own'],
  });

  assert.equal(response.status, 400);
  assert.equal(response.body.error.code, 'WOULD_ORPHAN_ADMINISTRATION');

  assert.equal((await admin.get('/api/roles')).status, 200);
});

test('narrowing the admin role is allowed once another role can administer', async () => {
  const admin = await actor(app, ROLES.ADMIN);

  await admin.post('/api/roles').send({
    key: 'owner',
    name: { fa: 'مالک', en: 'Owner' },
    rank: 4,
    permissions: ['role:manage', 'user:role'],
  });

  const response = await admin.patch('/api/roles/admin').send({
    permissions: ['exercise:read', 'submission:read.own'],
  });
  assert.equal(response.status, 200);
});

test('a non-admin cannot read or write roles', async () => {
  const instructor = await actor(app, ROLES.INSTRUCTOR);
  assert.equal((await instructor.get('/api/roles')).status, 403);
  assert.equal((await instructor.post('/api/roles').send({ key: 'x' })).status, 403);
});

test('an admin creates a user, who can then sign in', async () => {
  const admin = await actor(app, ROLES.ADMIN);

  const response = await admin.post('/api/people').send({
    name: 'نگین شریفی',
    email: 'negin@example.com',
    password: 'Passw0rd123',
    role: 'student',
    studentId: '40012345',
  });
  assert.equal(response.status, 201);

  const login = await request(app).post('/api/auth/login')
    .send({ email: 'negin@example.com', password: 'Passw0rd123' });
  assert.equal(login.status, 200);
});

test('the people list can be searched and filtered by role', async () => {
  const admin = await actor(app, ROLES.ADMIN);
  await makeUser({ name: 'دوین غریبی', email: 'dwin@example.com', role: 'student' });
  await makeUser({ name: 'Ali Karimi', email: 'ali@example.com', role: 'ta' });

  const search = await admin.get('/api/people?search=dwin');
  assert.equal(search.status, 200);
  assert.equal(search.body.data.length, 1);
  assert.equal(search.body.data[0].email, 'dwin@example.com');

  const byRole = await admin.get('/api/people?role=ta');
  assert.ok(byRole.body.data.every((user) => user.role === 'ta'));
});

test('an admin cannot suspend or delete their own account', async () => {
  const admin = await actor(app, ROLES.ADMIN);

  const suspend = await admin.patch(`/api/people/${admin.model._id}/status`)
    .send({ status: USER_STATUS.SUSPENDED });
  assert.equal(suspend.status, 400);
  assert.equal(suspend.body.error.code, 'CANNOT_SUSPEND_SELF');

  const remove = await admin.delete(`/api/people/${admin.model._id}`);
  assert.equal(remove.status, 400);
  assert.equal(remove.body.error.code, 'CANNOT_DELETE_SELF');
});

test('the last administrator cannot demote themselves', async () => {
  const admin = await actor(app, ROLES.ADMIN);

  const response = await admin.patch(`/api/people/${admin.model._id}/role`).send({ role: 'student' });
  assert.equal(response.status, 400);
  assert.equal(response.body.error.code, 'WOULD_ORPHAN_ADMINISTRATION');
});

test('an administrator may demote themselves once another one exists', async () => {
  const admin = await actor(app, ROLES.ADMIN);
  await makeUser({ role: 'admin', email: 'other-admin@example.com' });

  const response = await admin.patch(`/api/people/${admin.model._id}/role`).send({ role: 'student' });
  assert.equal(response.status, 200);
});

test('suspending an account ends its sessions immediately', async () => {
  const admin = await actor(app, ROLES.ADMIN);
  const student = await actor(app, ROLES.STUDENT);

  assert.equal((await student.get('/api/auth/me')).status, 200);
  await admin.patch(`/api/people/${student.model._id}/status`).send({ status: USER_STATUS.SUSPENDED });

  const after = await student.get('/api/auth/me');
  assert.equal(after.status, 403);
  assert.equal(after.body.error.code, 'ACCOUNT_SUSPENDED');
});

test('deleting a user with submissions requires an explicit force', async () => {
  const admin = await actor(app, ROLES.ADMIN);
  const student = await makeUser({ role: 'student' });
  const Submission = require('../../src/models/Submission');
  const Exercise = require('../../src/models/Exercise');
  const exercise = await Exercise.create({
    title: 'Deletion fixture', slug: 'deletion-fixture', summary: 'Fixture.', description: 'Fixture.', difficulty: 'easy',
    starter: { html: '', css: '', javascript: '' }, author: admin.model._id, published: true,
  });
  await Submission.create({
    exercise: exercise._id, student: student._id, revision: 1,
    sources: { html: '', css: '', javascript: '' }, score: 50,
  });

  const blocked = await admin.delete(`/api/people/${student._id}`);
  assert.equal(blocked.status, 409);
  assert.equal(blocked.body.error.code, 'USER_HAS_SUBMISSIONS');

  const forced = await admin.delete(`/api/people/${student._id}?force=true`);
  assert.equal(forced.status, 204);
});

test('an invited user registers into the role they were invited to', async () => {
  const admin = await actor(app, ROLES.ADMIN);

  const invite = await admin.post('/api/people/invitations').send({
    email: 'newta@example.com', name: 'سینا کاظمی', role: 'ta',
  });
  assert.equal(invite.status, 201);
  const { token } = invite.body.data;
  assert.ok(token, 'no token was returned');

  const preview = await request(app).get(`/api/people/invitations/${token}/preview`);
  assert.equal(preview.status, 200);
  assert.equal(preview.body.data.role, 'ta');

  const register = await request(app).post('/api/auth/register').send({
    name: 'سینا کاظمی', email: 'newta@example.com', password: 'Passw0rd123', inviteToken: token,
  });
  assert.equal(register.status, 201);
  assert.equal(register.body.data.user.role, 'ta', 'the invitation did not set the role');
});

test('an invitation token is bound to its address', async () => {
  const admin = await actor(app, ROLES.ADMIN);
  const invite = await admin.post('/api/people/invitations').send({
    email: 'intended@example.com', role: 'instructor',
  });

  const response = await request(app).post('/api/auth/register').send({
    name: 'Someone Else',
    email: 'attacker@example.com',
    password: 'Passw0rd123',
    inviteToken: invite.body.data.token,
  });

  assert.equal(response.status, 400);
  assert.equal(response.body.error.code, 'INVITATION_EMAIL_MISMATCH');
});

test('an invitation cannot be used twice', async () => {
  const admin = await actor(app, ROLES.ADMIN);
  const invite = await admin.post('/api/people/invitations').send({ email: 'once@example.com', role: 'ta' });
  const { token } = invite.body.data;

  await request(app).post('/api/auth/register')
    .send({ name: 'First', email: 'once@example.com', password: 'Passw0rd123', inviteToken: token });

  const second = await request(app).post('/api/auth/register')
    .send({ name: 'Second', email: 'once@example.com', password: 'Passw0rd123', inviteToken: token });
  assert.notEqual(second.status, 201);
});

test('only a hash of the invitation token is stored', async () => {
  const admin = await actor(app, ROLES.ADMIN);
  const invite = await admin.post('/api/people/invitations').send({ email: 'h@example.com', role: 'ta' });

  const stored = await Invitation.findOne({ email: 'h@example.com' }).lean();
  assert.ok(stored.tokenHash);
  assert.notEqual(stored.tokenHash, invite.body.data.token);
  assert.equal(stored.tokenHash.length, 64);
  assert.ok(!JSON.stringify(stored).includes(invite.body.data.token));
});

test('a revoked invitation stops working', async () => {
  const admin = await actor(app, ROLES.ADMIN);
  const invite = await admin.post('/api/people/invitations').send({ email: 'rev@example.com', role: 'ta' });

  await admin.delete(`/api/people/invitations/${invite.body.data.id}`);

  const preview = await request(app).get(`/api/people/invitations/${invite.body.data.token}/preview`);
  assert.equal(preview.status, 404);
});

test('re-inviting an address replaces the outstanding invitation', async () => {
  const admin = await actor(app, ROLES.ADMIN);
  const first = await admin.post('/api/people/invitations').send({ email: 'dup@example.com', role: 'student' });
  await admin.post('/api/people/invitations').send({ email: 'dup@example.com', role: 'ta' });

  const stale = await request(app).get(`/api/people/invitations/${first.body.data.token}/preview`);
  assert.equal(stale.status, 404);
});

test('invite-only mode blocks open registration but honours invitations', async () => {
  const admin = await actor(app, ROLES.ADMIN);
  const { updateSettings } = require('../../src/services/settings.service');
  await updateSettings({ auth: { registrationMode: 'invite-only' } });

  const walkUp = await request(app).post('/api/auth/register')
    .send({ name: 'Walk Up', email: 'walkup@example.com', password: 'Passw0rd123' });
  assert.equal(walkUp.status, 403);
  assert.equal(walkUp.body.error.code, 'REGISTRATION_CLOSED');

  const invite = await admin.post('/api/people/invitations').send({ email: 'invited@example.com', role: 'student' });
  const invited = await request(app).post('/api/auth/register').send({
    name: 'Invited', email: 'invited@example.com', password: 'Passw0rd123',
    inviteToken: invite.body.data.token,
  });
  assert.equal(invited.status, 201);

  await updateSettings({ auth: { registrationMode: 'open' } });
});

test('a CSV roster is imported, and a dry run changes nothing', async () => {
  const admin = await actor(app, ROLES.ADMIN);
  const csv = [
    'email,name,studentid,role',
    'a@example.com,دوین غریبی,40011,student',
    'b@example.com,Ali Karimi,40012,student',
    'c@example.com,Sina Kazemi,40013,ta',
  ].join('\n');

  const dry = await admin.post('/api/people/import?dryRun=true').send({ csv });
  assert.equal(dry.status, 200);
  assert.equal(dry.body.data.wouldCreate, 3);
  assert.equal(await User.countDocuments({ email: 'a@example.com' }), 0, 'a dry run created accounts');

  const real = await admin.post('/api/people/import').send({ csv });
  assert.equal(real.status, 201);
  assert.equal(real.body.data.created.length, 3);
  assert.equal(await User.countDocuments({ email: 'a@example.com' }), 1);

  assert.ok(real.body.data.created[0].generatedPassword, 'no password was reported for distribution');
});

test('a bad row is reported without stopping the import', async () => {
  const admin = await actor(app, ROLES.ADMIN);
  const csv = [
    'email,name,role',
    'good@example.com,Good,student',
    'not-an-email,Bad,student',
    'dup@example.com,First,student',
    'dup@example.com,Second,student',
    'ghost@example.com,Ghost,wizard',
  ].join('\n');

  const response = await admin.post('/api/people/import').send({ csv });
  assert.equal(response.status, 201);
  assert.equal(response.body.data.created.length, 2, 'the valid rows should still be created');
  assert.equal(response.body.data.rejected.length, 3);

  const reasons = response.body.data.rejected.map((row) => row.reason).join(' | ');
  assert.match(reasons, /valid email/);
  assert.match(reasons, /duplicated/);
  assert.match(reasons, /not an assignable role/);
});

test('an import with an unknown column is refused before anything is created', async () => {
  const admin = await actor(app, ROLES.ADMIN);
  const response = await admin.post('/api/people/import')
    .send({ csv: 'email,favourite_colour\na@example.com,blue' });

  assert.equal(response.status, 422);
  assert.match(JSON.stringify(response.body.error), /favourite_colour/);
});

test('an instructor creates a cohort and enrols students by email', async () => {
  const instructor = await actor(app, ROLES.INSTRUCTOR);
  const alice = await makeUser({ email: 'alice@example.com', role: 'student' });
  const bob = await makeUser({ email: 'bob@example.com', studentId: '40099', role: 'student' });

  const group = await instructor.post('/api/groups').send({
    name: 'مهندسی اینترنت — ۱۴۰۳', term: '1403-2',
  });
  assert.equal(group.status, 201);

  const add = await instructor.post(`/api/groups/${group.body.data.id}/members`)
    .send({ members: ['alice@example.com', '40099', 'nobody@example.com'] });

  assert.equal(add.status, 200);
  assert.equal(add.body.data.added, 2);
  assert.deepEqual(add.body.data.notFound, ['nobody@example.com']);

  const detail = await instructor.get(`/api/groups/${group.body.data.id}`);
  const emails = detail.body.data.members.map((member) => member.email).sort();
  assert.deepEqual(emails, [alice.email, bob.email].sort());
});

test('a student can self-enrol with a join code, and cannot without one', async () => {
  const instructor = await actor(app, ROLES.INSTRUCTOR);
  const student = await actor(app, ROLES.STUDENT);

  const group = await instructor.post('/api/groups').send({ name: 'Open cohort', joinOpen: true });
  const code = group.body.data.joinCode;
  assert.ok(code, 'an open group has no join code');

  assert.equal((await student.post('/api/groups/join').send({ code: 'WRONGCODE' })).status, 404);
  assert.equal((await student.post('/api/groups/join').send({ code })).status, 200);

  const mine = await student.get('/api/groups/mine');
  assert.equal(mine.body.data.length, 1);
});

test('closing enrolment burns the join code', async () => {
  const instructor = await actor(app, ROLES.INSTRUCTOR);
  const group = await instructor.post('/api/groups').send({ name: 'Temp', joinOpen: true });
  const original = group.body.data.joinCode;

  await instructor.patch(`/api/groups/${group.body.data.id}`).send({ joinOpen: false });
  const reopened = await instructor.patch(`/api/groups/${group.body.data.id}`).send({ joinOpen: true });

  assert.notEqual(reopened.body.data.joinCode, original);
});

test('a student cannot manage groups', async () => {
  const student = await actor(app, ROLES.STUDENT);
  assert.equal((await student.post('/api/groups').send({ name: 'Mine' })).status, 403);
});

test('deleting a user removes them from their cohorts', async () => {
  const admin = await actor(app, ROLES.ADMIN);
  const student = await makeUser({ role: 'student' });
  const group = await Group.create({
    name: 'Cohort', slug: 'cohort', owner: admin.model._id, members: [student._id],
  });

  await admin.delete(`/api/people/${student._id}`);

  const after = await Group.findById(group._id).lean();
  assert.equal(after.members.length, 0, 'a deleted user was left in the cohort');
});
