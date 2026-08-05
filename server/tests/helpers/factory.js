'use strict';

const request = require('supertest');
const User = require('../../src/models/User');
const Exercise = require('../../src/models/Exercise');
const Test = require('../../src/models/Test');
const { validateConfig } = require('../../src/services/grader/assertions');
const { ROLES } = require('../../src/config/constants');

let counter = 0;
const next = () => (counter += 1);

const DEFAULT_PASSWORD = 'Passw0rd123';

async function makeUser(overrides = {}) {
  const index = next();
  const user = new User({
    name: overrides.name || `Test User ${index}`,
    email: overrides.email || `user${index}@example.com`,
    role: overrides.role || ROLES.STUDENT,
    studentId: overrides.studentId ?? null,
    status: overrides.status,
    locale: overrides.locale,
  });
  await user.setPassword(overrides.password || DEFAULT_PASSWORD);
  await user.save();
  user.plainPassword = overrides.password || DEFAULT_PASSWORD;
  return user;
}

async function makeExercise(overrides = {}) {
  const index = next();
  const title = overrides.title || `Exercise ${index}`;
  const author = overrides.author || (await makeUser({ role: ROLES.INSTRUCTOR }));

  return Exercise.create({
    title,
    slug: overrides.slug || (await Exercise.buildSlug(title)),
    summary: overrides.summary || 'A test exercise.',
    description: overrides.description || 'Do the thing.',
    difficulty: overrides.difficulty || 'easy',
    tags: overrides.tags || ['test'],
    starter: overrides.starter || { html: '<div></div>', css: '', javascript: '' },
    solution: overrides.solution || {
      html: '<!DOCTYPE html><html lang="en"><head><title>t</title></head><body><div id="app" class="card"><button id="go">Go</button><p id="out"></p></div></body></html>',
      css: '.card { display: flex; gap: 8px; }',
      javascript: "document.querySelector('#go').addEventListener('click', () => { document.querySelector('#out').textContent = 'done'; });",
    },
    author: author._id,
    published: overrides.published ?? true,
    publishedAt: overrides.published === false ? null : new Date(),
    dueAt: overrides.dueAt ?? null,
    allowLateSubmissions: overrides.allowLateSubmissions ?? true,
    maxSubmissions: overrides.maxSubmissions ?? 0,
    scorePolicy: overrides.scorePolicy || 'verified-only',
    order: overrides.order ?? index,
  });
}

async function makeTest(exercise, overrides = {}) {
  const kind = overrides.kind || 'html.element-exists';
  const rawConfig = overrides.config || { selector: '#app', min: 1 };
  const { config } = validateConfig(kind, rawConfig);

  return Test.create({
    exercise: exercise._id,
    title: overrides.title || `Test ${next()}`,
    description: overrides.description || '',
    kind,
    config,
    weight: overrides.weight ?? 1,
    hidden: overrides.hidden ?? false,
    sample: overrides.sample ?? false,
    order: overrides.order ?? 0,
    active: overrides.active ?? true,
    createdBy: overrides.createdBy || exercise.author,
  });
}

async function authenticate(app, user) {
  const response = await request(app)
    .post('/api/auth/login')
    .send({ email: user.email, password: user.plainPassword || DEFAULT_PASSWORD });

  if (response.status !== 200) {
    throw new Error(`Login failed for ${user.email}: ${response.status} ${JSON.stringify(response.body)}`);
  }

  const token = response.body.data.accessToken;
  const cookies = response.headers['set-cookie'] || [];

  return {
    token,
    cookies,
    user: response.body.data.user,
    get: (url) => request(app).get(url).set('Authorization', `Bearer ${token}`),
    post: (url) => request(app).post(url).set('Authorization', `Bearer ${token}`),
    patch: (url) => request(app).patch(url).set('Authorization', `Bearer ${token}`),
    delete: (url) => request(app).delete(url).set('Authorization', `Bearer ${token}`),
  };
}

async function actor(app, role = ROLES.STUDENT, overrides = {}) {
  const user = await makeUser({ role, ...overrides });
  const agent = await authenticate(app, user);
  agent.model = user;
  return agent;
}

module.exports = {
  makeUser,
  makeExercise,
  makeTest,
  authenticate,
  actor,
  DEFAULT_PASSWORD,
};
