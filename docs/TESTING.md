<div align="center">
<img src="media/brand/logo.svg" alt="" width="56" height="56">
</div>

# Testing

**543 automated tests** across three layers, plus a structural pre-flight check.

| Layer | Count | Runner | What it proves |
| ----- | ----: | ------ | -------------- |
| Unit | 244 | `node:test` | The hand-written parsers, the selector engine and the grader are correct |
| Integration | 233 | `node:test` + supertest + in-memory MongoDB | The HTTP surface, authorisation and persistence behave |
| End-to-end | 66 | Playwright + Chromium | The real app, in a real browser, does what a user needs |
| Pre-flight | 16 checks | `scripts/verify.js` | The repository is structurally coherent |

```bash
npm test              # unit + integration          (~12 s)
npm run test:unit     # unit only                   (~1 s)
npm run test:integration
npm run test:e2e      # Playwright                  (~60 s)
npm run test:all      # everything
npm run verify        # structural pre-flight       (~4 s)
```

No test needs a running MongoDB: the integration and E2E suites boot an
ephemeral in-memory server (`mongodb-memory-server`) and tear it down afterwards.
A fresh clone can run the entire suite with `npm install && npm run test:all`.

---

## Unit — 244 tests

Everything here is pure: no database, no network, no browser.

| File | Tests | Covers |
| ---- | ----: | ------ |
| `html-parser.test.js` | 15 | Tokenizer, implicit tag closing, void and raw-text elements, entity decoding, malformed-input diagnostics, node ceilings |
| `selector.test.js` | 13 | Selector parsing and matching — combinators, attribute operators, `nth-child(An+B)`, `:not/:is/:where/:has` including relative selectors like `:has(> li)` |
| `css.test.js` | 13 | Stylesheet parsing, shorthand expansion, media queries, value normalisation (`#fff` ≡ `white` ≡ `rgb(255,255,255)`) |
| `js-analyzer.test.js` | 13 | Lexical analysis — separating code from strings, comments and regex literals; API and event detection; structural metrics |
| `grader.test.js` | 24 | All 128 assertion kinds, weighting, score policies, runtime merging, config validation |
| `middleware.test.js` | 20 | Validation, NoSQL-operator stripping, rate limiting, error translation |
| `i18n.test.js` | 6 | Key parity between `fa` and `en`, placeholder consistency, and that every `t()` key used in the client actually exists |
| `gif.test.js` | 9 | The PNG decoder and GIF encoder behind the demo capture |
| `assertions-extra.test.js` | 54 | The a11y, perf, security and project families, plus the larger html/css/js sets — each tested against a document that is deliberately mostly correct with named faults |
| `archive.test.js` | 30 | The ZIP reader/writer and multipart parser. Mostly adversarial: traversal, symlinks, bombs, entry floods, boundaries appearing inside file content |
| `reporters.test.js` | 17 | JUnit XML and TAP readers — every dialect quirk is one that appears in real runner output |
| `redis.test.js` | 11 | The RESP parser, several tests feeding it one byte at a time |
| `diff.test.js` | 19 | The line diff behind revision comparison: phantom trailing lines, line-number drift, hunk merging, and bailing out on a pathological pair rather than grinding |

The i18n test is worth calling out: it walks the client source for `t('…')` calls
and fails if any key is missing from either dictionary. A half-translated release
is not possible.

---

## Integration — 233 tests

Real Express app, real Mongoose models, real HTTP through supertest, against an
in-memory MongoDB. Each test starts from a clean database.

| File | Tests | Covers |
| ---- | ----: | ------ |
| `auth.test.js` | 21 | Registration, sign-in, token rotation, replay rejection, lockout, session invalidation on password and role change |
| `exercises.test.js` | 35 | CRUD, slug de-duplication, draft visibility, test authoring, config validation, reference-solution validation, bulk regrade, duplication |
| `submissions.test.js` | 40 | Grading, scoring policies, deadlines and caps, ownership, runtime merging, feedback and overrides, comparing two revisions |
| `serialisation.test.js` | 3 | What 27 read endpoints actually put on the wire: ids that are ids, no Mongoose internals, ISO timestamps, no cross-student leakage |
| `reports.test.js` | 10 | The aggregations, that the trust boundary does not distort them, and that the leaderboard ranks by score first and speed second |
| `rbac.test.js` | 34 | Permissions, custom roles, invitations, CSV import, cohorts — and every path that could lock an instance out |
| `assets.test.js` | 26 | Upload, download, per-purpose authorisation, hostile archives, orphan sweeping |
| `judge.test.js` | 21 | The queue and worker protocol: racing claims, fencing, foreign results, the reaper |
| `settings.test.js` | 24 | Instance settings, the public/private split, the gradebook table, late penalties, CSV export |
| `project-submission.test.js` | 12 | Uploading a whole project: the source projection, archive ownership, and that the submit path really queues a worker job |
| `compression.test.js` | 7 | Response compression: negotiation, `Vary`, the stale `Content-Length`, and that already-compressed assets are left alone |

### What these tests are really for

Authorisation is checked from the outside, as a caller: a student requesting
another student's submission gets `404`, and the test asserts the status rather
than inspecting a permission function. That is the property that matters — a
refactor that moves the check but keeps the behaviour should not fail, and one
that keeps the check but breaks the behaviour must.

Two regressions have permanent tests because they were silent in production:

- **`sanitizeFilter` versus legitimate operators.** `mongoose.set('sanitizeFilter', true)`
  rewrites `{ _id: { $in: [...] } }` into `{ _id: { $eq: { $in: [...] } } }`,
  which matches nothing and throws nothing. A test pins the behaviour of every
  query that legitimately needs an operator.
- **Unverifiable assertions counted as failures.** A runtime assertion no browser
  reported is stored `skipped`; counting it as failed put "browser execution" at
  0% on every student's dashboard. `reports.test.js` asserts it is excluded from
  the weak-areas and hardest-assertion aggregations, and — separately — that a
  genuine failure still counts.

---

## End-to-end — 66 tests

Playwright drives a real Chromium against the real server with a seeded course.
Each spec file runs in its own worker with its own database, so no file can see
another's data — the worker count is derived from the number of spec files
rather than written down, because a hard-coded one silently broke the moment a
third file was added.

### `journeys.spec.js` — 34 tests

Sign-in and session persistence; role-appropriate navigation; browsing and
filtering; the file-based workspace with live preview and syntax highlighting;
a wrong answer scoring partially and explaining each failure; a correct answer
passing everything including the sandboxed assertion; submission history;
exercise authoring, test authoring and publishing; filtering the 128-check
catalogue; reference-solution validation; review and feedback; reports rendering
from real aggregations; role and status administration; the audit log; theme
switching; Persian/RTL switching; the mobile drawer; keyboard navigation and the
skip link; landmark and heading structure; the not-found page.

Two of them exist because a report can disagree with itself. The expected test
count is read from the fixtures rather than written down, so adding a fixture test
cannot quietly red an unrelated spec; and the graded summary is checked against
the rows beneath it, because the server grades a dry run with the behaviour
tests still pending and the browser has to restate the counters once it has run
them.

Every test is independent. The harness seeds a graded submission so that no test
depends on an earlier one having run — Playwright restarts a worker after a
failure, which re-runs `beforeAll` against a fresh database, and order-dependent
tests then fail for entirely the wrong reason.

### `workspace.spec.js` — 2 tests

The two workspace features that only exist inside the sandbox: the console
panel showing the student's own `console.log`, and the element picker reporting
a selector for whatever they clicked in the preview.

Both are here rather than in a unit test because the bug they pin is a timing
one. The harness used to run at the *end* of the student's document, so a
top-level `console.log` — the first thing anyone writes — had already executed
before anything was listening, and the panel stayed empty for exactly the code
it was built for. Nothing throws; the output simply is not there. Only a real
browser loading a real document in the real order can catch that.

### `platform.spec.js` — 14 tests

The pages whose correctness the API alone cannot prove: the public landing page,
instance settings, the gradebook and the judge fleet panel.

These assert on *rendered values*, not on the presence of elements, because the
failure mode they exist for is silent. A panel that reads a field the server
does not send renders a confident zero — nothing throws, nothing 500s, and the
number is simply wrong. That is exactly what the fleet panel was doing before
this file existed: `queueStats()` nests its counts under `byStatus`, the panel
read them flat, and every tile showed zero regardless of the queue. The harness
now seeds one queued job specifically so that test cannot pass vacuously.

### `scenario.spec.js` — 3 tests

The brief, executed. §6 lists the minimum set of screens; each is asserted to
render real content rather than merely to route without throwing, which a blank
page also does. §3 describes one continuous scenario — instructor authors an
exercise with a deadline and checks, publishes it; a student finds it, writes a
wrong answer, reads *why* it failed, fixes it, submits; the instructor reviews
the code and records feedback the student can then read. Every other spec covers
a slice of that; this runs the whole thing in order, in one browser, against one
database, which is the form the brief asks it to be demonstrable in.

It also pins the requirement §6 closes with: the workspace must show the code
and its live output *at the same time*, which is asserted by measuring both
bounding boxes and reading the rendered text back out of the sandbox.

### `security.spec.js` — 13 tests

These do not check that a control is *configured*; they attack the sandbox from
inside a real browser and assert the attack fails.

| Test | The attack |
| ---- | ---------- |
| Refresh cookie is HttpOnly | Read `document.cookie` from page script |
| Access token never in storage | Enumerate `localStorage` and `sessionStorage` |
| Sandbox cannot call the API | `fetch()` the API from inside the iframe |
| Sandbox cannot reach the app | Walk `parent.document` across the boundary |
| A throwing script is contained | Break the host app from student code |
| An infinite loop cannot hang the app | `while (true) {}` in student code |
| Client-supplied score is ignored | POST a submission claiming 100% |
| Cross-student read is refused | Request another student's submission |
| Staff endpoints refuse students | Call staff routes as a student |
| Security headers are real | Assert the actual response headers |
| The runner has its own policy | Assert the sandbox's distinct CSP |
| Markup is rendered, never executed | Inject `<img onerror>` through the app's own rendering path |
| Each behaviour test starts clean | Let one test's clicks leak into the next one's page |

The infinite-loop test is the clearest demonstration of the architecture: the
student's loop hangs *its own* iframe, the host page stays responsive, and the
server never sees the code at all.

---

## The judge fleet — `npm run verify:fleet`

The suites above run the API in-process and the worker's judges as functions.
That covers everything except the thing that actually broke: **process
lifecycle**. So this one starts two real `server/worker/index.js` processes
against a real API over real HTTP, and asserts, in order:

| | What it proves |
| --- | --- |
| A job is queued | Provisioning leaves real work for the fleet to find |
| A worker started **before** the API keeps running | Registration retries instead of exiting |
| Both workers register | And declare every judge they can run, including `react` and `express` |
| The job is claimed and reported | A worker took it, ran it in a sandbox, and answered |
| The API recomputes the score | Nothing a worker says is trusted as a grade |
| A forgotten worker re-registers | TTL expiry or a restore does not strand it |
| A stopped worker deregisters | The fleet panel is not left showing a ghost |
| No counter is negative | A duplicated result cannot corrupt the load figure |

The second and sixth are regression tests for the crash loop. What caused it
could not have been caught by a unit test: the poll backoff timer was `unref`'d,
so an idle worker's only pending handle did not hold the event loop open and the
process exited **cleanly, with status 0**. To an orchestrator that is
indistinguishable from a job that finished, so it restarted the worker, which
idled and exited again.

## Responsive layout — `npm run verify:responsive`

Sixteen pages at seven viewport widths, measured in the browser rather than
eyeballed in a screenshot. It fails if a page's content is wider than its
viewport, and names the widest element responsible — "the gradebook table is
640px in a 390px viewport" is a fix; "it looks broken on my phone" is not.

Content inside something that scrolls is not overflow: a 824px table inside a
wrapper with `overflow-x: auto` is exactly what the wrapper is for. The probe
skips anything with a scrolling or clipping ancestor, which is the difference
between a check that finds problems and one that buries them in false positives.

## Production smoke — `npm run smoke`

The suites all run under `NODE_ENV=test`, where several behaviours are
deliberately different: HSTS off, static assets uncached, stack traces
visible. Nothing in the suites would notice if production mode itself broke.

`npm run smoke` boots `server.js` as a child process with a production
environment and probes exactly those behaviours from outside: HSTS, CSP and
`nosniff` on the shell; `no-cache` on the shell but a seven-day cache on
static assets; compression active; a JSON 404 with no stack trace; CORS
refusing to echo a stranger's origin; and a SIGTERM that exits 0 through the
graceful-shutdown path.

## Pre-flight — `npm run verify`

Sixteen structural checks the test suites cannot cheaply cover:

1. Every client module parses as an ES module.
2. Every asset `index.html` references exists.
3. Every file a stylesheet references exists.
4. Every relative import resolves.
5. The server configuration loads and is internally consistent.
6. Every assertion kind is self-describing and bilingual.
7. Documented assertion counts match the catalogue.
8. Documented test counts match the suites.
9. Every in-page documentation link points at an anchor that exists.
10. Every image the documentation references exists.
11. Every route family is documented.
12. Every `package.json` script points at a file that exists.
13. **Every endpoint the brief mandates is actually mounted.**
14. **The client talks to the server only through `fetch`.**
15. **No API file contains `eval`, `new Function`, `vm` or `child_process`.**
16. **The API's require graph cannot reach `server/worker/`.**

Checks 7 and 8 exist because prose does not follow code on its own. Both were
added after the docs had already drifted — the catalogue check after the README
overstated the number of kinds, and it was then *widened* after a section
heading carrying the old count sat wrong for a whole release beside a passing
check, because the check only knew one phrasing. A check that catches the
phrasing you happened to think of and no other is worse than none: it certifies
the document as correct.

(The widened check caught that sentence too, when it was first written with the
stale number quoted verbatim. That is the check working.)

Checks 13 and 14 come straight from the brief — the mandated endpoint list, and
"the frontend talks to the server only through the Fetch API" — turned from
something a reader has to take on trust into something that fails a build.

Check 9 was added the day decorating this project's headings with icons broke
every link in the README's table of contents. GitHub strips the emoji from a
heading but keeps the space after it, so `## Quick start` with an icon becomes
`#-quick-start`; the contents went on looking exactly right while none of it
resolved. Nothing throws, and nobody notices until a reader clicks.

The last two are the project's central invariant expressed as code. Either alone
is weak; together they say something structural — the API cannot run student
code, because the code that runs student code is not reachable from it. The
second check walks the *real* require graph from `server/src/app.js`, and was
validated by temporarily adding the require and watching it fire.

The suite can prove the current call paths never execute student input; these
prove nobody has *added* an execution primitive anywhere in the API, including on a
path no test happens to reach.

> **A trap worth knowing about.** `node --check` and `vm.Script` both resolve the
> nearest `package.json` to pick a module system, and this project's says
> `"type": "commonjs"`. Point either at a client file and you get
> `SyntaxError: Unexpected token 'export'` for perfectly valid code — an alarming
> and entirely fictitious result. `verify.js` copies each file to a `.mjs`
> extension first, which forces the module goal.

---

## Fixtures and helpers

| File | Purpose |
| ---- | ------- |
| `tests/helpers/db.js` | Starts, clears and stops the database — an in-memory mongod, or the one `MONGODB_URI_TEST` points at |
| `tests/helpers/factory.js` | Builders for users, exercises and tests. `actor(app, role)` returns a signed-in supertest agent |
| `tests/e2e/harness.js` | Boots the real server with a seeded course and returns account credentials. Gives each Playwright worker its own database, so specs cannot drop data under each other |

`factory.js` exists so a test states only the part that matters to it. Everything
else gets a valid default, which keeps assertions readable and stops a schema
change from touching fifty tests.

---

## Writing a new test

**A new assertion kind** — add cases to `grader.test.js` covering a pass, a
failure, and an invalid configuration. The invalid-config case matters most: an
assertion that cannot be misconfigured at authoring time cannot silently fail for
every student later.

**A new endpoint** — add to the matching integration file. Cover the happy path,
the unauthenticated case, the wrong-role case and one validation failure.

**A new page or flow** — add to `journeys.spec.js`. Prefer stable hooks
(`[data-page="…"]`, `.result--pass`) over translated copy, so the test does not
break when a string is reworded. Use the `expectToast(page, pattern, variant)`
helper rather than a bare locator: several toasts can be on screen at once and a
bare match trips Playwright's strict mode.

---

## Verifying the demo media

`scripts/capture-demo.js` boots the real app — a real database, the real
provisioner, a real judge worker and a real Chromium — captures 27 screenshots,
records seven separate journeys, and encodes each one with `scripts/lib/gif.js`.

Seven clips rather than one long recording: Playwright writes a video per
context, so separate contexts give separate files, and a README reads far better
with a clip beside the paragraph it belongs to than with one four-minute GIF at
the top.

    node scripts/capture-demo.js              everything
    node scripts/capture-demo.js --no-gif     stills only, much faster
    node scripts/capture-demo.js --gif-only   recordings only

Accounts get a password generated per run and injected after provisioning: the
provisioner deliberately writes a different random one per account to a 0600
file, and there is no shared password left to hard-code.

Verifying that GIF has a pitfall. Playwright's bundled ffmpeg is built for WebM
capture and supports exactly three formats — `image2`, `image2pipe` and
`matroska/webm`. It has **no GIF demuxer**, so `ffmpeg -i demo-solve.gif` reports
`Invalid data found when processing input` for a completely valid file. Do not
conclude from that the encoder is broken.

The honest checks are:

- `npm run test:unit` — `gif.test.js` parses the container back with an
  independent decoder and round-trips the LZW stream.
- A browser — `ImageDecoder` in Chromium decodes each frame; comparing a decoded
  frame against its source PNG gives a mean error of ~1.9/255 per channel, which
  is the expected 128-colour quantisation error and nothing more.
