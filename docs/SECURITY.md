<div align="center">
<img src="media/brand/logo.svg" alt="" width="56" height="56">
</div>

# Security

KNJudge exists to take arbitrary HTML, CSS and JavaScript from students, run it
in a browser, and grade it. That is an unusually hostile brief, so this document
states the threat model, the controls, and — importantly — the limits.

Every claim below is backed by a test. The file and test name are given so you
can check rather than trust.

---

## 1. Threat model

| # | Adversary | Goal | Primary control |
|---|---|---|---|
| T1 | A student | Make submitted code run in the API process | The API cannot reach any execution primitive — §2 |
| T2 | A student | Escape the preview and reach the app or another user's session | Double iframe isolation in an opaque origin — §3 |
| T2b | A student | Compromise a judge worker and forge a grade | The worker is told no weights; the API recomputes — §3b |
| T2c | A student | Attack the platform with a crafted archive | Traversal, symlinks and bombs refused at upload — §3c |
| T3 | A student | Award themselves a score | The server computes every score from source — §4 |
| T4 | A student | Read another student's work | Ownership checks that answer 404, not 403 — §5 |
| T5 | A student | Reach staff or admin endpoints | Permission checks on the server, not just a hidden menu — §5 |
| T5b | An administrator (mistake) | Lock every human out of a running instance | Orphaned-administration guards on every path — §5 |
| T6 | Anyone | Bypass login with a crafted payload | Operator-key stripping + `mongoose.trusted` — §6 |
| T7 | Anyone | Brute-force a password | Rate limiting + account lockout + uniform errors — §7 |
| T8 | Anyone | Steal a session via XSS | No `innerHTML` anywhere; HttpOnly refresh; token in memory — §8 |
| T9 | An instructor (mistake) | Author a test that hangs the grader | Pattern screening + time budgets — §9 |
| T10 | Anyone | Exhaust server resources | Size caps, node caps, result caps, pagination caps — §9 |

---

## 2. T1 — Student code never executes **in the API process**

This claim changed when the platform gained Jest and Cypress judges, and the
change is worth stating precisely rather than glossing.

**Before:** student code was never executed anywhere on the server. Grading was
parsing and pattern matching over inert data structures, and anything needing a
live DOM was pushed to the student's own browser.

**Now:** answering *"do the student's tests pass"* means running them. So the
platform gained a second process type — the judge worker — whose entire job is
to execute untrusted code. The property that survives is narrower and still the
one that matters:

> **The API process cannot execute student code. Not "does not" — cannot.**

### Why that is checkable rather than asserted

`npm run verify` performs two checks, and the second is what makes the first
mean anything.

1. **No execution primitive in the API.** Every file under `server/src` is
   grepped for `eval`, `new Function`, `require('vm')` and `child_process`.

   ```bash
   grep -rnE "\beval\s*\(|new Function|require\('node:vm'\)|child_process" server/src
   # → no matches
   ```

2. **The API cannot reach the worker.** The check walks the API's *real* require
   graph from `server/src/app.js` and fails if it reaches `server/worker/` by
   any path, however transitive.

Either check alone is weak. Together they say something structural: the API
cannot run student code, because the code that runs student code is not
reachable from it. The check was validated by temporarily adding the require and
watching it fire.

The API image reinforces this — it carries no test runners, no compilers and no
browser. There is nothing there to execute *with*.

### The worker's containment

A worker is designed on the assumption that the process inside it is already
compromised. Layered outward:

| Layer | Control |
| ----- | ------- |
| Credentials | Holds **no database credentials**. Its only reachable service is the API, and its only capabilities there are claiming a job and returning a result |
| Network | NetworkPolicy permits egress to **DNS and the API only**. A submission that opens a socket reaches nothing. In Compose, the judge network is `internal` |
| Filesystem | Read-only root. One tmpfs workspace, destroyed after every job — a judge that leaked files would leak one student's code into the next student's run |
| Process | Runs as an unprivileged user, `no-new-privileges`, all capabilities dropped, `automountServiceAccountToken: false` |
| Resources | Memory, CPU and PID limits; a hard wall-clock timeout that kills the **whole process group**, so a runner that forked a dev server cannot outlive it |
| Environment | The child gets an **allow-listed** environment. `JUDGE_WORKER_TOKEN` and `MONGODB_URI` are not in it — a judge that inherited them would hand every submission the keys to the platform |

`server/worker/sandbox.js` states plainly what it can and cannot do: it makes a
*badly behaved* submission survivable; the container makes a *hostile* one
survivable. Both are required, and claiming otherwise would be worse than
useless.

> `server/tests/integration/submissions.test.js` →
> *"submitted code is stored verbatim and never executed"* posts a payload that
> would write a file and exit the process if the API ever ran it, then asserts
> the file does not exist.
>
> `scripts/verify.js` → the two checks above, run in CI.

---

## 3. T2 — Sandbox isolation

Student code runs **two frames deep**, in an origin with nothing to be same-as.

```mermaid
flowchart TB
    subgraph app["Application origin — https://knjudge.example"]
        direction TB
        A["KNJudge SPA<br/>CSP: script-src 'self'<br/>frame-ancestors 'none'"]
    end

    subgraph runner["/sandbox/runner.html — opaque origin"]
        direction TB
        B["Runner<br/>CSP: sandbox allow-scripts<br/><b>no allow-same-origin</b><br/>connect-src 'none'"]

        subgraph stage["nested iframe — opaque origin"]
            C["<b>Student code</b><br/>sandbox='allow-scripts'"]
        end
    end

    A -- "postMessage: sources + tests" --> B
    B -- "srcdoc" --> C
    C -- "postMessage: observations" --> B
    B -- "postMessage: observations" --> A

    C -.->|"❌ document.cookie"| X1[" "]
    C -.->|"❌ localStorage"| X2[" "]
    C -.->|"❌ parent.document"| X3[" "]
    C -.->|"❌ fetch()"| X4[" "]

    style A fill:#27ae60,color:#fff
    style B fill:#e67e22,color:#fff
    style C fill:#c0392b,color:#fff
    style X1 fill:#333,color:#fff
    style X2 fill:#333,color:#fff
    style X3 fill:#333,color:#fff
    style X4 fill:#333,color:#fff
```

### The layers

**Layer 1 — the runner's own CSP.** `/sandbox/runner.html` is served with a
deliberately different policy from the rest of the app
(`server/src/middleware/security.js`):

```http
Content-Security-Policy: sandbox allow-scripts allow-forms allow-modals …;
                         default-src 'none';
                         script-src 'unsafe-inline' 'unsafe-eval' blob:;
                         style-src 'unsafe-inline';
                         img-src data: blob:;
                         connect-src 'none';
                         form-action 'none';
                         frame-ancestors 'self';
                         base-uri 'none'
```

The `sandbox` directive **without `allow-same-origin`** forces the document into
an opaque origin. It cannot read the app's cookies or `localStorage`, because
there is no origin those belong to from its point of view. `connect-src 'none'`
removes every egress path: `fetch`, XHR, WebSocket, `sendBeacon`, EventSource.

**Layer 2 — the nested frame.** The runner writes the student's document into
`<iframe sandbox="allow-scripts">`, repeating the isolation. Code that somehow
escaped the inner frame lands in the runner — which is itself already powerless.

**Layer 3 — the app's own CSP.** `script-src 'self'` with **no** `unsafe-inline`
and no nonce: every script the app runs is a file we shipped. (This is why the
theme bootstrap is `client/assets/js/boot-theme.js` rather than an inline
`<script>` — an inline-script exception is exactly what an injection wants.)

**Layer 4 — bounded messaging.** Both frames are opaque origins, so
`event.origin` is the string `"null"` and cannot be used for identity. Instead
the app verifies `event.source === frame.contentWindow` and matches a per-run
nonce, and every wait is time-bounded so an infinite loop in student code cannot
hang the page.

> `server/tests/e2e/security.spec.js` proves each of these in a real browser:
> *"student code runs in an opaque origin with no access to the app"*,
> *"student code cannot call the API from inside the sandbox"*,
> *"an infinite loop in student code cannot hang the application"*,
> *"the sandbox runner is served with its own, deliberately different policy"*.

---

### Isolation between tests, not only from the app

Every behaviour test is given its **own document**. The runner reloads the inner
frame between them rather than replaying a batch into one page.

This is a correctness property as much as a security one, and it was got wrong
first. Sharing a document means the second test inherits whatever the first did:
"one click makes the counter 1" leaves it at 1, so "three clicks make it 3" then
measures 4 and fails a solution that is correct. Nothing errors, nothing is
logged — the student simply loses marks for a test that had already been partly
run for them.

It is a security property too. A student's script can install timers, register
globals and monkey-patch built-ins; if the next test runs in that document, its
result is whatever the previous test's code decided it should be. A fresh
document per test means an observation reflects the submission, not the residue
of the last one.

`security.spec.js` pins it with an exercise whose second behaviour test only
passes from a clean page.

## 3b. T2b — A compromised judge worker

A worker is untrusted infrastructure. It may report outcomes for tests it was
given, and nothing else.

| Attack | Control |
| ------ | ------- |
| Report a perfect score | It is **never told the weights**. A claimed job carries test ids, titles and configs only; the score is recomputed on the API from what is stored |
| Decide a test it was not given | Results are matched against the job's own test list. Anything else is discarded and logged |
| Silently skip work | A test the worker never mentions is recorded **unresolved**, not passed. A runner that crashes half way awards no marks |
| Overwrite a newer run | Every claim increments a **fence**. A worker that hung, was reaped and came back gets `409 JOB_FENCED` |
| Steal another worker's job | Reporting on a job it does not hold is `403 JOB_NOT_YOURS` |
| Read the job queue directly | Workers reach the API over HTTP and never touch the broker. The Redis NetworkPolicy admits the API alone |
| Impersonate a worker | A shared secret compared in constant time. Unset means the entire fleet API refuses — an instance that has not deliberately enabled distributed judging accepts nothing claiming to be a worker |

> `server/tests/integration/judge.test.js` — 19 tests, most of them this table.

---

## 3c. T2c — Hostile uploads

Every uploaded byte passes through one `store()`, so the checks cannot be
bypassed by a new caller that forgets them.

| Attack | Control |
| ------ | ------- |
| Path traversal (`../../etc/passwd`) | Entry names validated as relative POSIX paths and **refused**, not sanitised — silently rewriting hides that something tried to escape |
| Zip bomb | Refused on the *declared* size before anything is inflated, and again via zlib's `maxOutputLength` so a lying header cannot win either |
| Symlink to `/etc/shadow` | Unix mode bits inspected; link entries refused |
| Entry flood | Capped entry count |
| Type confusion (a shell script named `.zip`) | The real type comes from the magic bytes; the client's Content-Type is a hint |
| Stored XSS via an uploaded file | Served `attachment` + `nosniff` + `default-src 'none'; sandbox`, so it can never be interpreted as a document in the app's origin |
| Reading another student's project | Read access is per-purpose; refusals are `404`, so a solution archive's existence is not disclosed |

> `server/tests/unit/archive.test.js` (30 tests, most adversarial) and
> `server/tests/integration/assets.test.js` (26).

---

## 4. T3 — The score is computed, never accepted

The browser sends **source code** and, for runtime assertions, **raw
observations**. It never sends a verdict.

```
Browser says:  { observed: { exists: true, value: "done" } }
Server does:   evaluateRuntimeObservation(storedConfig, observation)
Server stores: { passed: <computed>, verified: false, source: 'sandbox' }
```

`POST /api/submissions/:id/run-tests` has **no `passed` field in its schema**.
The validator (`server/src/routes/submission.routes.js`) reads only `observed`,
`errors`, `log`, `error` and `durationMs`.

Four properties hold:

1. The static half is **recomputed from the source stored in the database**, so
   a re-run can never be steered by the request body.
2. The merge only touches results the server itself marked `pending`. A client
   claiming a *static* test passed is ignored.
3. Sandbox-derived results are permanently flagged `verified: false`.
4. Under the default `scorePolicy: 'verified-only'`, unverified results
   **contribute nothing to the score**.

So the worst a fully compromised client achieves is influencing its own runtime
assertions, which by default are worth zero.

> `server/tests/unit/grader.test.js` → *"a client cannot fabricate a result for
> a static assertion"*, *"merged runtime results stay flagged unverified"*.
> `server/tests/e2e/security.spec.js` → *"the server ignores a client-supplied
> score"* posts `score: 100` with an empty submission and asserts the stored
> score is `0`.

---

## 5. T4/T5 — Authentication and authorisation


### Authorisation is by permission, not by role

Roles are data: a named set of 42 permissions, stored in the database and
editable. Routes check the *capability*, so an instance that re-bundles its
roles gets correct authorisation with no code change.

Three properties matter:

- **Ownership is a separate permission.** `submission:read.own` and
  `submission:read.any` are distinct. Collapsing them into one check plus an
  `if` is how cross-tenant reads get shipped.
- **Losing a permission takes effect at once.** Narrowing a role bumps
  `tokenVersion` on every holder, so the change does not wait for a token to
  expire.
- **The client is told its permissions**, and gates its UI on them — but the
  server never trusts that. Every route re-checks.

### T5b — Locking everyone out

The failure mode with no recovery path through the product is an administrator
who removes their own ability to administer. Every route that could cause it
refuses:

| Action | Guard |
| ------ | ----- |
| Narrow the last role holding `role:manage` + `user:role` | `WOULD_ORPHAN_ADMINISTRATION` |
| Demote yourself when nobody else can administer | `WOULD_ORPHAN_ADMINISTRATION` |
| Suspend or delete your own account | `CANNOT_SUSPEND_SELF` / `CANNOT_DELETE_SELF` |
| Delete a system role | `ROLE_IS_SYSTEM` |
| Delete a role still held by users | `ROLE_IN_USE`, with the count |
| Make the admin role unassignable | `ROLE_MUST_STAY_ASSIGNABLE` |

Each has a test that asserts administration still works afterwards — a guard
that refuses the action but leaves the instance broken would pass a naive one.

### Invitations

Only a SHA-256 hash of an invitation token is stored, for the same reason
passwords are hashed. A token is **bound to the address it was issued to**:
otherwise a leaked staff invitation promotes whoever finds it.

### Sessions

| | Access token | Refresh token |
|---|---|---|
| Lifetime | 30 min | 14 days |
| Transport | `Authorization: Bearer` | `HttpOnly` cookie, `SameSite=Lax`, `Secure` in production, `Path=/api/auth` |
| Storage (client) | **memory only** | not readable by JavaScript |
| Storage (server) | stateless | SHA-256 hash + `jti` in `refreshtokens` |
| Revocable | via `tokenVersion` | yes, individually and in bulk |

**Rotation.** Every refresh mints a new token and revokes the presented one.
Presenting an already-rotated token is treated as theft and **revokes the entire
family**, so a stolen token is usable at most once and the theft is detectable.

**`tokenVersion`, not a timestamp.** Password and role changes bump a counter
carried in the access token. A "valid from" timestamp cannot work: JWT `iat` has
one-second resolution, so it cannot distinguish the token issued just *before* a
password change from the one issued just *after*. A counter has no such
ambiguity. (This was found by a test, not by inspection.)

### Roles

```
student  <  ta  <  instructor  <  admin
```

Enforced by `requireRank()` / `authorize()` on the server. The sidebar hides
what you cannot use, but **the menu is a convenience, not the control** — the
E2E suite types staff URLs directly as a student and asserts the redirect, and
calls staff endpoints from the browser console and asserts `403`.

A TA may edit only exercises they authored; instructors and admins may edit any.
An admin cannot demote or suspend themselves, and the last admin cannot be
removed — both checked server-side.

### 404, not 403

Reading a submission you do not own answers **404**. A 403 would confirm the id
exists, turning the endpoint into an enumeration oracle.

> `server/tests/integration/submissions.test.js` → *"a student sees only their
> own submissions"*. `server/tests/e2e/security.spec.js` → *"a student cannot
> read another student's submission"*, *"a student cannot reach staff
> endpoints"*.

---

## 6. T6 — NoSQL injection

MongoDB's query language *is* JSON, so a JSON body can become query syntax:

```json
{ "email": { "$ne": null }, "password": { "$ne": null } }
```

posted to a naive login endpoint matches the first user in the collection.

**Two layers, both tested.**

**At the edge** (`server/src/middleware/sanitize.js`) every incoming object is
walked and any key that starts with `$`, contains `.`, or is `__proto__` /
`constructor` / `prototype` is **removed**. Values are untouched — a student may
legitimately submit `$` in their CSS and `a.b.c()` in their JS.

**At the driver** `mongoose.set('sanitizeFilter', true)` neutralises any operator
that still reaches a query.

That second layer has a sharp edge worth knowing about: it also rewrites *your
own* operators into a literal `$eq` on the operator object, which matches
nothing and fails **silently**. Every intentional operator in this codebase is
therefore wrapped in `mongoose.trusted({ … })`:

```js
filter._id = mongoose.trusted({ $in: latestIds });   // ✅ survives
filter._id = { $in: latestIds };                     // ❌ silently matches nothing
```

Five real query sites were affected. A regression test pins the behaviour so
nobody re-introduces it.

> `server/tests/unit/middleware.test.js` → *"operator-shaped keys are stripped"*,
> *"prototype pollution attempts are stripped"*, *"sanitizeFilter neutralises
> untrusted operators but not mongoose.trusted ones"*.
> `server/tests/integration/auth.test.js` → *"a NoSQL operator payload cannot
> bypass the login"*.

Search inputs additionally go through `escapeRegex()` before reaching a `$regex`,
so `.*` is a literal, not a full scan.

---

## 7. T7 — Credential attacks

| Control | Detail |
|---|---|
| Hashing | bcrypt, cost 12 (4 in tests). `passwordHash` is `select: false` |
| Uniform errors | Unknown e-mail and wrong password return the identical code and message |
| Timing | An unknown e-mail still pays for a bcrypt hash, so response time does not reveal registration |
| Lockout | 8 failures → 10-minute lock |
| Rate limit | 20 attempts / 15 min per client; **successful logins are refunded**, so the limit is a brute-force ceiling, not a cap on signing in |
| Enumeration | Registration reveals a taken e-mail (unavoidable), but nothing else does |
| Audit | Every failure is recorded with IP, so a burst is visible in the admin log |

**Role escalation at registration is impossible.** Self-registration always
creates a `student`, whatever the body claims. The only exceptions are the very
first account on an empty database and an e-mail matching
`BOOTSTRAP_ADMIN_EMAIL` — otherwise a fresh deployment could never promote
anyone.

---

## 8. T8 — XSS

**The client contains no `innerHTML` assignment.** Not one. `el()` and
`render()` in `client/assets/js/core/dom.js` set `textContent`; the Markdown
renderer builds DOM nodes; the syntax highlighter emits `<span>` elements via
`createElement`. There is no code path that turns a string into markup, so
injecting markup is not "prevented" — it is *unrepresentable*.

Add the strict CSP (`script-src 'self'`, no inline, no eval, `object-src 'none'`,
`base-uri 'self'`) and the access token living only in a module-scoped variable,
and a successful injection would still have no long-lived credential to steal.

> `server/tests/e2e/security.spec.js` → *"markup in student code is rendered,
> never executed by the app"* submits `<img src=x onerror="parent.__pwned=true">`
> and `<script>top.__pwned=true</script>`, then asserts `window.__pwned` is
> still falsy. Also *"the access token is never written to browser storage"*.

---

## 9. T9/T10 — Availability

| Vector | Control |
|---|---|
| Huge submission | 60 kB per pane, 150 kB total, 1 MB body cap — rejected before the grader |
| Pathological HTML | 20 000-node cap; the parser reports truncation instead of allocating |
| Catastrophic regex in a test | Nested-quantifier patterns like `(a+)+b` are **refused at authoring time**; patterns are length-capped and flag-filtered |
| Slow grading | 3 s budget across all assertions; remaining tests are reported as skipped, never silently dropped |
| Selector blow-up | Result cap of 5 000; matching is right-to-left; depth-bounded |
| Request floods | 300/min general, 20/15 min auth, 12/min submissions |
| Unbounded listings | `limit` capped at 100; sort fields are allow-listed so no query can hit an unindexed column |
| Infinite loop in student code | Runs in a separate agent cluster; every sandbox wait is time-bounded |
| Log growth | Audit entries expire after 365 days (TTL index); refresh tokens expire at their own TTL |

---

## 10. Response headers

Application (`securityHeaders`):

```http
Content-Security-Policy: default-src 'self'; base-uri 'self'; object-src 'none';
                         script-src 'self'; style-src 'self' 'unsafe-inline';
                         img-src 'self' data: blob:; font-src 'self' data:;
                         connect-src 'self'; frame-src 'self';
                         form-action 'self'; frame-ancestors 'none';
                         upgrade-insecure-requests
X-Content-Type-Options: nosniff
X-Frame-Options: DENY
Referrer-Policy: strict-origin-when-cross-origin
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Resource-Policy: same-origin
Permissions-Policy: accelerometer=(), camera=(), geolocation=(), microphone=() …
Strict-Transport-Security: max-age=31536000; includeSubDomains   (production)
```

`style-src` allows inline because the UI sets a handful of dynamic custom
properties (theme accent, chart geometry) through `style` attributes. Scripts —
which are what actually matter — stay locked down.

> `server/tests/e2e/security.spec.js` → *"the security headers are what the app
> claims"* asserts each of these on a live response.

---

## 11. Operational requirements

Before running this anywhere real:

- [ ] Set `JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET` to distinct random values
      of 32+ characters. **The server refuses to start in production without
      them** (`server/src/config/env.js`).
- [ ] Terminate TLS in front, set `TRUST_PROXY=true`, and keep
      `AUTH_COOKIE_SECURE=true` (the default in production).
- [ ] `TRUST_PROXY` must stay **off** unless a proxy really is in front:
      trusting `X-Forwarded-For` unconditionally lets any client forge its own
      address and walk past the rate limiter.
- [ ] Run MongoDB with authentication enabled and reachable only from the app.
- [ ] Set `BOOTSTRAP_ADMIN_EMAIL`, create that account first, then unset it.
- [ ] Ship logs somewhere durable — they are already credential-redacted.
- [ ] `npm ci --omit=dev` in production; the dev tree pulls in a MongoDB binary
      and a browser.

---

## 12. Known limitations

Stated because an honest limitation is worth more than a false claim:

1. **Runtime assertions are unverifiable by design.** The security requirement
   forbids executing student code server-side, so a determined student can make
   their own behaviour tests pass. Mitigated by: default-zero weighting, a
   visible `unverified` badge, and full instructor visibility.
2. **The rate limiter is per-process.** N instances allow N× the limit.
3. **No CSRF token.** The API is bearer-authenticated and the refresh cookie is
   `SameSite=Lax` on a `POST`-only path, so a cross-site form cannot drive it.
   A stricter deployment should still add one.
4. **No dependency scanning in CI.** Six runtime dependencies, all mainstream,
   but `npm audit` belongs in a pipeline.
5. **Instructors are trusted.** They can author regexes and read all submissions.
   The audit log records what they did; it does not prevent it.

---

## Reporting

Found something? Open an issue describing the impact and how to reproduce it.
Please do not include real student data in the report.
