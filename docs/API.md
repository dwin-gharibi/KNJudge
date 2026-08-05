<div align="center">
<img src="media/brand/logo.svg" alt="" width="56" height="56">
</div>

# KNJudge — HTTP API Reference

Every endpoint lives under `/api`. The API is REST-shaped: resources are nouns,
the method carries the verb, and the status code carries the outcome.

- [Conventions](#conventions)
- [Authentication](#authentication)
- [Roles and permissions](#roles-and-permissions)
- [People, invitations and import](#people-invitations-and-import)
- [Groups](#groups)
- [Files](#files)
- [Exercises](#exercises)
- [Tests (assertions)](#tests-assertions)
- [Submissions](#submissions)
- [Judges and workers](#judges-and-workers)
- [Reports](#reports)
- [Administration](#administration)
- [Service](#service)
- [Assertion catalogue](#assertion-catalogue)

---

## Conventions

### Response envelope

Every response — success or failure — has the same outer shape, so a client has
exactly one unwrapping path and never has to guess whether a payload is the
resource or a wrapper around it.

**Success**

```json
{ "ok": true, "data": { "…": "…" } }
```

**Paginated success**

```json
{
  "ok": true,
  "data": [ "…" ],
  "pagination": {
    "page": 1,
    "limit": 20,
    "total": 137,
    "totalPages": 7,
    "hasNext": true,
    "hasPrevious": false
  }
}
```

**Failure**

```json
{
  "ok": false,
  "error": {
    "code": "VALIDATION_FAILED",
    "message": "Some fields are not valid.",
    "details": [
      { "field": "email", "message": "Enter a valid email address" },
      { "field": "password", "message": "At least 8 characters" }
    ]
  },
  "requestId": "3f9c1e7a"
}
```

`requestId` is echoed on every error and is written to the server log alongside
the stack trace, so a user can quote eight characters and an operator can find
the exact request. Stack traces are never included in a production response.

Validation reports **every** invalid field at once, not just the first — a form
should be able to mark all of its errors in one round trip.

### Status codes

| Code | Meaning |
| ---- | ------- |
| `200` | OK |
| `201` | Created |
| `204` | No content (successful delete) |
| `400` | Malformed request |
| `401` | Not authenticated, or the access token expired |
| `403` | Authenticated, but the role is insufficient |
| `404` | No such resource, or not visible to this caller |
| `409` | Conflict (duplicate email, duplicate slug) |
| `422` | Validation failed — see `error.details` |
| `429` | Rate limited — see `Retry-After` |
| `500` | Unexpected server fault |
| `503` | Database unreachable (`/api/health` only) |

### Pagination, sorting and filtering

List endpoints accept:

| Query | Default | Notes |
| ----- | ------- | ----- |
| `page` | `1` | 1-based |
| `limit` | `20` | Clamped to `MAX_PAGE_SIZE` (100) |
| `sort` | endpoint-specific | **Allow-listed.** An unrecognised field is discarded, not passed to Mongo |
| `order` | `desc` | `asc` or `desc` |

Sort fields are allow-listed deliberately: it closes the gap where `?sort=` is
used to force an unindexed collection scan, or to smuggle an operator into the
query.

### Authentication scheme

Two tokens, with deliberately different storage:

| Token | Lifetime | Where it lives | Why |
| ----- | -------- | -------------- | --- |
| **Access** | 30 min | `Authorization: Bearer …`, held in a JavaScript variable only | Short-lived, so a leak expires quickly. Never written to `localStorage` — anything readable by script is readable by injected script |
| **Refresh** | 14 days | `HttpOnly; SameSite=Lax` cookie | Unreadable from page scripts by construction, and rotated on every use |

Refresh tokens are **rotated**: each `POST /auth/refresh` invalidates the token
it consumed and issues a new one. Only a SHA-256 hash of each token is stored,
so a database disclosure does not yield usable credentials.

Access tokens carry a `tv` (token version) claim checked against the user
record. Changing a password or a role increments that counter, which invalidates
every previously issued access token immediately — a monotonic counter rather
than a timestamp, because JWT `iat` has one-second resolution and cannot
distinguish a token issued just before a password change from one issued just
after.

### Authorisation

Authorisation is by **permission**, not by role name. A role is a named set of
permissions, stored in the database and editable; `student`, `ta`, `instructor`
and `admin` are the four the platform seeds itself with, and an instance can
add its own.

Every endpoint below names the permission it requires. Where this reference says
"**`exercise:publish`**", it means exactly that: any role holding that
permission may call it, whatever the role is called.

Responses are compressed with brotli or gzip when the client's
`Accept-Encoding` says so, and `Vary: Accept-Encoding` is always set. Bodies
under a kilobyte and already-compressed types (PNG, ZIP, WebM) are sent
through untouched.

Two conventions are worth knowing:

- **Ownership is a separate permission from access.** `submission:read.own` and
  `submission:read.any` are distinct, because "read your own" is universal and
  "read anyone's" is a staff power. Collapsing them into one check plus an `if`
  is how cross-tenant reads get shipped.
- **A refusal names what was missing.** A 403 carries
  `details.missing`, so a UI can say *which* permission the account lacks
  rather than "forbidden".

The rank ladder still exists, but only for ordering lists and for a handful of
genuinely seniority-shaped checks. It is not what decides access.

### Rate limits

| Scope | Window | Max |
| ----- | ------ | --- |
| General | 60 s | 300 |
| `/auth/login`, `/auth/register`, `/auth/refresh`, `/auth/change-password` | 15 min | 20 |
| Submissions, dry runs, runtime reporting | 60 s | 12 |
| Uploads | 60 s | 20 |

Exceeding a limit returns `429` with a `Retry-After` header.

---

## Authentication

### `POST /api/auth/register`

Creates an account. Public.

```json
{
  "name": "دوین غریبی",
  "email": "dwin.gharibi@student.knjudge.local",
  "password": "S0me-strong-passphrase",
  "studentId": "40012345"
}
```

Passwords must be at least 8 characters and contain a letter and a digit. They
are hashed with bcrypt (12 rounds by default) and never stored, logged or
returned. `studentId` is optional.

Returns `201` with `{ user, accessToken }` and sets the refresh cookie.
Returns `409` if the email is taken.

If `BOOTSTRAP_ADMIN_EMAIL` matches, the account is created as `admin` — this is
how a fresh deployment gets its first administrator without a manual database
edit.

### `POST /api/auth/login`

```json
{ "email": "dwin.gharibi@student.knjudge.local", "password": "S0me-strong-passphrase" }
```

Returns `200` with `{ user, accessToken }` and sets the refresh cookie.

A wrong password and an unknown address return the *same* `401` with the same
`INVALID_CREDENTIALS` code, so the endpoint cannot be used to enumerate
registered addresses. An unknown address still spends the time to hash the
supplied password — an instant rejection would be a timing oracle that leaks
which addresses exist, defeating the identical message.

After **8** consecutive failures the account is locked for **10 minutes** and
further attempts return `429` with `ACCOUNT_LOCKED` and `retryAfterMinutes`. A
successful sign-in resets the counter.

A suspended account is refused with `403` / `ACCOUNT_SUSPENDED`. Note the order:
the password is verified *before* the suspension check, so the suspended state of
an account is never revealed to someone who does not already know its password.

Every outcome — success, unknown account, wrong password — is written to the
audit log.

### `POST /api/auth/refresh`

Takes the refresh cookie, returns a new access token, and rotates the refresh
cookie. Requires no `Authorization` header — this is the call the client makes
at boot to restore a session.

Presenting an already-rotated token is treated as a replay: the response is
`401`.

### `POST /api/auth/logout`

Revokes the presented refresh token and clears the cookie. Always `204`, whether
or not a valid session existed.

### `GET /api/auth/me`

The signed-in user. Requires authentication.

### `PATCH /api/auth/me`

Updates `name`, `studentId` and `locale` (`fa` or `en`). Requires
authentication. Role and status are deliberately **not** editable here — see
[Administration](#administration).

### `POST /api/auth/change-password`

```json
{ "currentPassword": "…", "newPassword": "…" }
```

Verifies the current password, then increments the token version — which signs
out every other session immediately. The caller's own session is re-issued.

### `GET /api/auth/sessions`

Lists the caller's active refresh tokens with their creation time, last use and
user agent. The current session is flagged.

---

## Roles and permissions

A role is a named set of permissions. There are 42 permissions in 6 groups, and
four roles are seeded on first boot — `student`, `ta`, `instructor` and `admin`.
System roles cannot be deleted or re-keyed; their **permissions can be changed**,
which is the point.

### `GET /api/roles/catalogue`

Every permission, grouped and bilingually labelled, for the role editor.
Requires **`role:read`**.

```json
{
  "groups": [
    {
      "key": "exercises",
      "label": { "fa": "تمرین‌ها", "en": "Exercises" },
      "permissions": [
        { "key": "exercise:read",   "label": { "fa": "…", "en": "View exercises" } },
        { "key": "exercise:delete", "label": { "…": "…" }, "dangerous": true }
      ]
    }
  ]
}
```

`dangerous` marks permissions that can escalate privilege or destroy data. The
UI warns before granting them.

### `GET /api/roles` · `GET /api/roles/:key`

The roles, each with a `userCount` so a change's blast radius is visible before
it is made. **`role:read`**.

### `POST /api/roles`

```json
{
  "key": "grader",
  "name": { "fa": "مصحح", "en": "Grader" },
  "description": { "fa": "…", "en": "Reviews submissions only." },
  "rank": 1,
  "permissions": ["exercise:read", "submission:read.any", "submission:review"]
}
```

**`role:manage`**. An unknown permission key is a `422` naming it — unlike
storage, which silently drops one. An administrator who mistypes
`exercise:pubish` must be told, not left believing they granted something.

### `PATCH /api/roles/:key`

Changes a role's permissions, name or rank. **`role:manage`**.

Two behaviours worth knowing:

- **Narrowing a role signs out everyone holding it.** Losing a permission takes
  effect immediately rather than whenever a token happens to expire, via the
  token-version counter.
- **A change that would leave nobody able to administer is refused**, with
  `WOULD_ORPHAN_ADMINISTRATION`. Without this an admin can remove `role:manage`
  from the only role that has it and permanently lock the instance, with no path
  back through the product.

### `DELETE /api/roles/:key`

**`role:manage`**. Refuses a system role (`ROLE_IS_SYSTEM`) and a role still
held by users (`ROLE_IN_USE`, with the count).

---

## People, invitations and import

### `GET /api/people`

Accounts, with `search` (name, email, student number), `role`, `status` and
`group` filters. **`user:read`**.

### `GET /api/people/:id`

One account with its cohorts and an activity summary — attempts, exercises
attempted, best and average score, last submission. **`user:read`**.

### `POST /api/people` · `PATCH /api/people/:id`

Create and edit. **`user:create`** / **`user:update`**. Changing an account's
email address bumps its token version: an address is an identity, and old
sessions must not survive it changing.

### `PATCH /api/people/:id/role`

**`user:role`**. Bumps the token version, because every outstanding token
described the old role. Refuses to let the last administrator demote themselves.

### `PATCH /api/people/:id/status`

`active` or `suspended`. **`user:status`**. Suspension ends the account's
sessions immediately. You cannot suspend yourself.

### `DELETE /api/people/:id`

**`user:delete`**. An account with submissions returns `409`
`USER_HAS_SUBMISSIONS` unless `?force=true` — suspending keeps the academic
record, deleting destroys it, and that should be a deliberate choice rather than
a click. Removes the user from every cohort.

### `POST /api/people/:id/reset-password`

**`user:update`**. Sets a new password, clears any lockout and invalidates every
session.

### Invitations

Open registration is fine for a demo and wrong for a course. An invitation names
the address, the role and the cohort up front, so the account that appears is the
one the instructor intended.

| Method | Path | Notes |
| ------ | ---- | ----- |
| `POST` | `/api/people/invitations` | **`user:invite`**. Returns the token **once** |
| `GET` | `/api/people/invitations` | **`user:invite`**. `?status=pending` |
| `DELETE` | `/api/people/invitations/:id` | **`user:invite`**. Revokes it |
| `GET` | `/api/people/invitations/:token/preview` | **Public** — the holder is not signed in yet |

```json
{ "email": "sina@example.ir", "name": "سینا کاظمی", "role": "ta", "expiresInDays": 14 }
```

Only a SHA-256 hash of the token is stored, for the same reason passwords are
hashed. The plaintext exists exactly once, in the creating response, alongside an
`acceptPath` to pass on.

A token is **bound to the address it was issued to**. Registering with a
different one is `INVITATION_EMAIL_MISMATCH` — otherwise a leaked staff
invitation promotes whoever finds it. Re-inviting an address revokes the
outstanding invitation rather than accumulating a second.

To close open registration entirely, set `auth.registrationMode` to
`invite-only` in settings; a walk-up registration is then `403`
`REGISTRATION_CLOSED` and an invitation is the only way in.

### `POST /api/people/import`

A CSV roster, as a `file` upload or a `csv` field. **`user:import`**.

```csv
email,name,studentid,role,group
dwin.gharibi@student.example.edu,Dwin Gharibi,40012001,student,section-a
negin.sharifi@student.example.edu,نگین شریفی,40012002,student,section-a
```

`?dryRun=true` reports what *would* happen and changes nothing.

The whole file is validated first and reported on together: a class list with one
bad address tells the instructor which row, rather than failing at row 43 having
already created 42 accounts. Every rejected row carries a reason — not a valid
email, duplicated within this file, an account already exists, not an assignable
role.

A row with no password gets a generated one, reported back once so it can be
distributed. A password supplied in the CSV is never echoed.

---

## Groups

A cohort: the group of people taking a course together. Without it, "the class
average" is instance-wide, which is wrong the moment two sections share a
deployment.

| Method | Path | Permission |
| ------ | ---- | ---------- |
| `GET` | `/api/groups` | `group:read` |
| `GET` | `/api/groups/mine` | any signed-in user |
| `GET` | `/api/groups/:id` | `group:read` |
| `POST` | `/api/groups` | `group:manage` |
| `PATCH` | `/api/groups/:id` | `group:manage` |
| `DELETE` | `/api/groups/:id` | `group:manage` |
| `POST` | `/api/groups/:id/members` | `group:manage` |
| `DELETE` | `/api/groups/:id/members/:userId` | `group:manage` |
| `PUT` | `/api/groups/:id/exercises` | `group:manage` |
| `POST` | `/api/groups/join` | any signed-in user |

Members are added by id, **email or student number** — an instructor pastes the
column they have, and unmatched entries come back in `notFound` rather than
failing the whole request.

Setting `joinOpen` mints a join code students can enrol with. Closing enrolment
**burns the code**: one that survived being switched off would still work when it
was switched back on, which is not what "closed" means to whoever clicked it.

A group's `exercises` list, when non-empty, scopes what its members can see.
Empty means "everything published", which is right for a single course.

---

## Files

Uploads back the starter projects, project submissions and instructor test
bundles.

### `POST /api/assets`

`multipart/form-data` with one `file` and a `purpose`.

| Purpose | Who may upload | Accepts | Limit |
| ------- | -------------- | ------- | ----- |
| `exercise-starter` | staff | zip | 8 MB |
| `exercise-attachment` | staff | zip, pdf, images, text | 8 MB |
| `exercise-solution` | staff | zip | 8 MB |
| `judge-bundle` | staff | zip | 8 MB |
| `submission-archive` | anyone | zip | 8 MB |
| `avatar` | anyone | png, jpeg, webp | 1 MB |
| `import` | admin | csv | 2 MB |

The response carries the archive's listing, so a UI can render a file tree
without downloading anything:

```json
{
  "id": "…", "filename": "init.zip", "contentType": "application/zip",
  "size": 4821, "checksum": "9f2c…",
  "archive": { "entryCount": 4, "totalSize": 9210,
    "entries": [{ "name": "index.html", "size": 512 }] }
}
```

**The declared Content-Type is a hint and nothing else.** The real type comes
from the magic bytes, and a mismatch is refused — a shell script named
`starter.zip` is `422`, not stored.

An archive is **read at upload time**, so path traversal, symlinks, encrypted
entries, duplicate names, entry floods and zip bombs are rejected at the door
rather than discovered later by a worker that has already been handed one.
Identical bytes for the same purpose and uploader de-duplicate to one asset.

### `GET /api/assets/:id` · `/download` · `/entries` · `/file/*`

Metadata, bytes, the archive listing, and one file's text content out of an
archive — the last is how the workspace opens a starter project's files in the
editor without shipping a ZIP reader to the browser.

Read access is **per purpose**: a reference solution is staff-only, a submission
archive belongs to its author (staff may review it), and a starter follows its
exercise's published flag. Refusals are `404` rather than `403`, so a student
cannot learn a solution archive exists.

Downloads are served inert — `Content-Disposition: attachment`, `nosniff`, and
`Content-Security-Policy: default-src 'none'; sandbox` — so an uploaded file can
never be interpreted as a document in the app's own origin. A non-ASCII filename
is sent in both the ASCII and RFC 5987 forms. `ETag` is the content hash, so a
repeat download is a `304`.

### `DELETE /api/assets/:id`

The uploader or an admin. A file in use by an exercise or submission is `400`
`ASSET_IN_USE`. Uploads never claimed by a resource are swept after 24 hours, so
an abandoned authoring form does not leak a file forever.

---

## Judges and workers

An exercise names a **judge**, which decides how its tests are answered.

| Judge | Runs | Executes student code | Verified |
| ----- | ---- | --------------------- | -------- |
| `static` | API process | **No** — reads the source | Yes |
| `runtime` | Student's browser, sandboxed | Yes, in an opaque-origin iframe | No |
| `jest` | Worker fleet | Yes, in an isolated container | Yes |
| `cypress` | Worker fleet | Yes, in an isolated container | Yes |
| `command` | Worker fleet | Yes, in an isolated container | Yes |
| `react` | Worker fleet | Yes — staged install → build → test | Yes |
| `express` | Worker fleet | Yes — staged install → migrate → test | Yes |

`GET /api/judge/status` returns this catalogue with each judge's configuration
schema, alongside the live fleet.

### Operator endpoints

| Method | Path | Permission | Purpose |
| ------ | ---- | ---------- | ------- |
| `GET` | `/api/judge/status` | `judge:read` | Workers, capacity, queue depth, broker health |
| `GET` | `/api/judge/jobs` | `judge:read` | Recent jobs, filterable by status and judge |
| `GET` | `/api/judge/jobs/:id` | `judge:read` | One job with its stdout and stderr |
| `POST` | `/api/judge/jobs/:id/retry` | `judge:manage` | Requeue a failed job |
| `POST` | `/api/judge/reap` | `judge:manage` | Requeue jobs whose worker died |

`status` answers the question that is otherwise a log-reading exercise —
**`uncoveredJudges`** lists judges that are enabled but which no live worker can
run, which is why everything is stuck in `queued`.

### Worker endpoints

Under `/api/judge/workers/*`. These are **not** session-authenticated: a worker
holds a shared secret (`JUDGE_WORKER_TOKEN`) and sends an `X-Worker-Id` header.
A worker is not a person and must not be able to do anything a person can.

| Method | Path | Purpose |
| ------ | ---- | ------- |
| `POST` | `/register` | Declare hostname, version, runnable judges, concurrency |
| `POST` | `/claim` | Take at most one job |
| `GET` | `/jobs/:id/asset/:kind` | Fetch the `submission` or `bundle` archive |
| `POST` | `/jobs/:id/heartbeat` | Still alive; marks the job running |
| `POST` | `/jobs/:id/result` | Report outcomes |

Three properties make a compromised worker survivable:

- **It is told no weights.** A claimed job carries test ids, titles and configs
  — never the weights. The score is recomputed on the API from what is stored.
- **Fencing.** Every claim increments a counter. A worker that hung, was
  presumed dead and came back gets `409 JOB_FENCED` rather than overwriting a
  newer run's result.
- **Results are checked against the job.** An outcome for a test the job was not
  given is discarded, and a test the worker never mentions is recorded
  unresolved rather than silently passing — a runner that crashes half way must
  not award marks.

If `JUDGE_WORKER_TOKEN` is unset the whole fleet API refuses with
`WORKER_AUTH_DISABLED`. An instance that has not deliberately enabled
distributed judging should not accept work from anything claiming to be a worker.

### Dispatch

How a queued job reaches a worker is set by `JUDGE_BROKER_URL`:

- **Unset** — workers poll MongoDB. `findOneAndUpdate` is atomic, so claims are
  correct with no extra infrastructure; the cost is up to one poll interval of
  latency.
- **Set** — Redis Streams with a consumer group. Workers block on `XREADGROUP`
  and are woken the moment work arrives.

**MongoDB is the record either way.** The broker carries job *ids*, never
submission content, so losing it costs latency rather than work: jobs are still
queued, the reaper recovers anything in flight, and dispatch falls back to
polling rather than refusing to start.

## Exercises

### `GET /api/exercises`

Lists exercises. Students see published exercises only; staff see drafts too.

| Query | Notes |
| ----- | ----- |
| `search` | Matches title and tags. The input is escaped before it reaches the regex, so it cannot inject a pattern |
| `difficulty` | `easy`, `medium`, `hard` |
| `tag` | Exact tag match |
| `published` | Staff only |
| `sort` | `createdAt`, `updatedAt`, `title`, `difficulty`, `order`, `publishedAt` |

When the caller is authenticated, each exercise carries a `myProgress` block
(`bestScore`, `attempts`, `solved`).

### `POST /api/exercises`

Creates an exercise. **Staff.**

```json
{
  "title": "شمارندهٔ کلیک",
  "summary": "یک شمارنده با دکمه بسازید.",
  "description": "## صورت تمرین\n…",
  "difficulty": "easy",
  "tags": ["js", "dom"],
  "starter": { "html": "…", "css": "", "javascript": "" },
  "solution": { "html": "…", "css": "…", "javascript": "…" },
  "published": false,
  "dueAt": "2026-08-01T20:30:00.000Z",
  "maxSubmissions": 20,
  "allowLate": true,
  "scorePolicy": "verified-only"
}
```

`description` is Markdown, rendered client-side by a renderer that emits text
nodes only — it never produces raw HTML, so a malicious statement cannot inject
script.

The slug is derived from the title and de-duplicated automatically.

`scorePolicy` is either `verified-only` (default — only server-verified
assertions count toward the score) or `combined` (browser-reported runtime
assertions count too). See [SECURITY.md](SECURITY.md) for why the default is
what it is.

**Judge configuration.** An exercise names how it is judged:

```json
{
  "judge": {
    "type": "jest",
    "config": {
      "bundleAsset": "<asset id of your spec archive>",
      "testMatch": "**/*.test.js",
      "setupCommand": "npm ci",
      "timeoutMs": 60000
    }
  },
  "submissionMode": "upload",
  "starterAsset": "<asset id of init.zip>",
  "attachments": ["<asset id>"]
}
```

- `judge.type` is one of `static`, `runtime`, `jest`, `cypress`, `command`,
  `react` or `express`. The config is validated against that judge's own schema,
  and every bad field is reported at once (`422 INVALID_JUDGE_CONFIG`). The
  framework judges take `installCommand`, `buildCommand` / `setupCommand` and
  `testCommand`, each with a working default, so an exercise that follows the
  convention configures nothing.
- `submissionMode` is `editor` (three panes), `upload` (a project archive) or
  `both`. It follows from the exercise, so the author chooses it — and the
  server enforces it, not the UI.
- `starterAsset` is the `init.zip` handed to students; `solutionAsset` is a
  reference-solution archive kept staff-only; `attachments` are supplementary
  material shown with the statement.

Three gates, each with its own error code, because they mean different things:

| Code | Meaning |
| ---- | ------- |
| `422 UNKNOWN_JUDGE` | Nothing on this instance will ever run that judge — a client error |
| `422 JUDGE_DISABLED` | The judge exists but an administrator has switched it off. The message says so, because "unknown judge" would send an instructor hunting for a typo that is not there. The response lists what *is* enabled |
| `422 ASSET_WRONG_PURPOSE` | An asset id points at the wrong kind of file |

That last one matters more than it looks. Every asset records its purpose at
upload time, and it cannot be changed afterwards, so it is a reliable thing to
check against. Without it an author could point `starterAsset` at another
exercise's solution archive and hand every student the answers — or point a
Jest `bundleAsset` at one, and the worker would happily unpack it into the
student's workspace. Asset-shaped fields *inside* a judge config are checked the
same way.

To **detach** an archive, send `null` explicitly. An absent key means "leave it
alone"; only an explicit `null` clears the reference.

### `GET /api/exercises/:id`

Fetch by id **or slug**. Returns the exercise with its tests. Hidden tests are
returned to students with their configuration stripped — a student learns that a
hidden test exists and what it is worth, but not what it checks.

A student requesting an unpublished exercise gets `404`, not `403`: a draft's
existence is itself not public.

### `PATCH /api/exercises/:id`

Partial update. **Staff.** Same field rules as create — including the judge
gates, which are re-checked on every update: switching a live exercise onto a
judge nobody can run fails here rather than at the next submission.

A TA may only modify exercises they authored; instructors and admins may modify
any.

### `DELETE /api/exercises/:id`

**Staff.** Cascades to the exercise's tests, submissions and result rows.

### `POST /api/exercises/:id/regrade`

**Staff.** Re-scores every stored submission against the exercise's *current*
tests, and reports what moved.

This closes a real gap rather than adding a convenience. Scores are computed at
submit time and stored; fix a test whose selector was wrong, and every
submission taken before the fix keeps a score the platform itself now disagrees
with — silently, and the gradebook, the reports and the leaderboard all inherit
it.

```json
{
  "total": 42, "changed": 11, "unchanged": 31,
  "changes": [{ "submission": "…", "student": "…", "revision": 2, "before": 50, "after": 100 }],
  "truncated": false
}
```

Runtime assertions are the interesting case. Their verdicts came from a browser
that is long gone, so re-running the static grader alone would turn every one of
them back into *pending* and quietly lower scores — a regrade that loses
information is worse than none. The stored observation-derived results are
carried across instead, keyed by test id, and results belonging to a test the
author has since removed are dropped.

Refuses an exercise with no active tests (`422 NO_TESTS`).

### `POST /api/exercises/:id/duplicate`

**Staff.** Copies the exercise and all its tests as a new **draft** owned by the
caller. Optional body: `{ "title": "…", "slug": "…" }`.

Authoring a variant of an existing exercise is the commonest thing an instructor
does between terms, and doing it by hand means re-entering a dozen assertion
configs by eye.

Three deliberate choices: the copy is always unpublished, it never carries the
original's submissions, and its `dueAt` is cleared — carrying last term's
deadline over would silently mark every new submission late. Archives are
referenced rather than re-uploaded; the bytes are identical and GridFS
de-duplicates by checksum. Ownership transfers to the copier, because a TA may
only edit exercises they authored and a copy they could not edit would be
useless to them.

### `POST /api/exercises/:id/validate`

**Staff.** Grades the exercise's own reference solution against its own tests and
returns the report.

This is the guard against the most common authoring mistake: a test whose
selector is subtly wrong and which therefore cannot be passed by *anyone*,
including the author. Run it before publishing; the provisioner runs it for every
exercise it creates and refuses to finish if one scores below 100.

---

## Tests (assertions)

A "test" is a single assertion attached to an exercise. Each has a `kind` from
the [catalogue](#assertion-catalogue), a `config` matching that kind's schema, a
`weight`, and a `hidden` flag.

### `GET /api/tests/catalogue`

The full machine-readable catalogue: every kind with its `mode`, `group`,
bilingual labels, and a `fields` schema describing each configuration field
(type, required, default, options, help text).

Public. The authoring UI is generated from this response rather than hard-coding
a form per kind — add an assertion kind on the server and its form appears in the
UI with no client change.

### `GET /api/exercises/:id/tests`

The tests for one exercise. Hidden test configuration is stripped for students.

### `POST /api/exercises/:id/tests`

Creates a test. **Staff.**

```json
{
  "title": "دکمه شناسهٔ درست دارد",
  "kind": "html.element-exists",
  "config": { "selector": "#increment", "min": 1 },
  "weight": 2,
  "hidden": false,
  "hint": "از شناسهٔ increment استفاده کنید."
}
```

The `config` is validated against the kind's own schema before it is stored, and
the error names the offending field. An invalid CSS selector is rejected at
authoring time with a `selector` field error rather than silently failing to
match for every student later.

Regular-expression configs are screened for catastrophic backtracking and
rejected if they are pathological.

| Field | Notes |
| ----- | ----- |
| `hidden` | The student sees only whether it passed, never how it works. |
| `sample` | A worked example: always visible, run on demand, and **never counted in the score**. Mutually exclusive with `hidden` — setting `sample` clears it, enforced in the model rather than here, because tests are also created by the provisioner, by exercise duplication and by the fixtures. |
| `weight` | Ignored for a sample. |

### `PATCH /api/tests/:id` · `DELETE /api/tests/:id`

Update or remove a test. **Staff.**

### `PATCH /api/exercises/:id/tests/reorder`

Reorders tests. **Staff.** Body: `{ "order": ["<testId>", "<testId>", …] }` — the complete list of test ids in their new order.

### `POST /api/tests/preview`

**Staff.** Runs one assertion config against arbitrary source without saving
anything, and returns what a student would see. Lets an author check an assertion
while writing it.

---

## Submissions

### `POST /api/exercises/:id/submissions`

Submits a solution. Graded synchronously; the report comes back in the response.

```json
{
  "html": "<!DOCTYPE html>…",
  "css": "#count { font-size: 3rem; }",
  "javascript": "document.querySelector('#increment')…"
}
```

Each field is capped at `MAX_SOURCE_CHARS` (60 000) and the total at
`MAX_TOTAL_SOURCE_CHARS` (150 000).

**The submitted code is never executed on the server.** Grading is performed by
a hand-written HTML parser, CSS parser and lexical JavaScript analyser. There is
no `eval`, no `new Function`, no `vm`, and no child process anywhere in the
grading path.

A project may be submitted as an archive instead, when the exercise allows it:

```json
{ "archive": "<asset id from POST /api/assets with purpose submission-archive>" }
```

The archive is checked three ways before anything is graded. It must have been
uploaded with purpose `submission-archive` (`400 ASSET_WRONG_PURPOSE`), it must
belong to the caller (`403 NOT_ASSET_OWNER` — an asset id in a request body is a
capability, and submitting somebody else's project under your own name is the
obvious thing to try), and it must be a readable ZIP.

**How an archive is graded.** The static assertions only understand "the HTML",
"the CSS" and "the JavaScript"; they have no concept of a file tree. So one
representative file per language is projected out of the archive — `index.html`
beats a nested page, `style.css` beats a nested stylesheet, and there are
fallbacks for a project that names things differently. That projection is what
the structural checks read.

The archive itself is kept and handed to the worker untouched. The projection is
a *view* for the assertions that need three strings, never a replacement for the
project.

An archive containing nothing gradeable is refused with `400 EMPTY_ARCHIVE`,
and the error lists what was actually in it — the commonest cause is zipping the
folder rather than its contents, and "no HTML found" would send a student
hunting for a file that is plainly there.

`submissionMode` is enforced here: `400 UPLOAD_NOT_ALLOWED` for an archive sent
to an editor-only exercise, `400 UPLOAD_REQUIRED` for pasted sources sent to an
upload-only one.

Returns `201` with the submission and its full report:

```json
{
  "id": "…",
  "revision": 3,
  "score": 87.5,
  "verifiedScore": 87.5,
  "effectiveScore": 87.5,
  "coverage": 85.71,
  "late": false,
  "totals": { "total": 8, "passed": 7, "failed": 1, "pending": 0, "skipped": 0 },
  "results": [
    {
      "test": "…",
      "title": "دکمه شناسهٔ درست دارد",
      "kind": "html.element-exists",
      "group": "html",
      "mode": "static",
      "weight": 2,
      "passed": true,
      "verified": true,
      "expected": "at least 1 element matching #increment",
      "actual": "found 1",
      "evidence": ["<button id=\"increment\">افزایش</button>"]
    }
  ],
  "diagnostics": { "html": [], "css": [], "js": [] },
  "analysis": { "html": { "elements": 14 }, "css": { "ruleCount": 2 }, "js": { "functionCount": 1 } }
}
```

A failing result always carries `expected` **and** `actual`. "Failed" alone
teaches nothing; "expected `display: flex`, found `display: block`" teaches the
lesson in one line.

**When the exercise uses a worker judge**, the response comes back immediately
with `judgeStatus: "queued"` and the worker-judged tests still pending. Poll
`GET /api/submissions/:id` until `judgeStatus` reaches `done` or `failed`; the
report is then complete and the score recomputed. `judgeOutput` carries the
runner's stdout, stderr and exit code, so a student can see why their suite
failed rather than only that it did.

`403` if the deadline has passed and `allowLate` is false, or the submission cap
is reached.

### `POST /api/exercises/:id/dry-run`

Identical grading, but nothing is recorded — no submission, no attempt counted,
no effect on the score. This is what the workspace's **Run tests** button calls.

`?samples=true` runs only the exercise's **sample** tests — worked examples the
student may run as often as they like — and returns `422 NO_SAMPLE_TESTS` if the
exercise has none. The filter is applied server-side: a client that asked for
"just the samples" and received the full set would be one `.filter()` away from
reading a hidden test's configuration.

The response carries `scorePolicy`, `weights` and `earned` alongside the usual
score block. Behaviour tests come back `pending` here — only the student's own
browser can run them — and once it has, it merges its observations into the
report it was handed and restates the counters from these numbers. Without them
the panel showed green rows above a "2 pending" count: one report contradicting
itself. Sending the inputs is not the same as trusting the answer — a real
submission is graded, scored and recorded entirely server-side.

### `POST /api/submissions/:id/run-tests`

Reports what the browser sandbox observed while executing runtime assertions.

```json
{
  "observations": [
    {
      "test": "<testId>",
      "observed": { "text": "1", "exists": true },
      "errors": [],
      "log": [],
      "durationMs": 34
    }
  ]
}
```

Note what this body cannot contain: **a `passed` flag**. The browser reports what
it *saw*; the server decides what that means by re-evaluating the stored
assertion config against the observation. A client that claims a perfect score
gets whatever the config actually implies.

Results merged from a sandbox are permanently flagged `verified: false` and,
under the default `verified-only` policy, contribute nothing to the score.
Merging can only ever fill in assertions the server itself marked pending — it
can never alter a verified result.

### `GET /api/submissions/me`

The caller's own submissions.

| Query | Notes |
| ----- | ----- |
| `exercise` | Filter to one exercise |
| `onlyLatest` | `true` returns just the newest attempt per exercise |
| `sort` | `createdAt`, `score`, `coverage`, `revision` |

### `GET /api/submissions/:id`

One submission with its full report and revision history. A student may read
only their own; staff may read any. A student requesting someone else's gets
`404` — ownership is enforced in the query, not by filtering after the fact.

### `GET /api/submissions/:id/compare`

Two revisions of the same exercise, side by side. Owner or staff.

`?against=<id>` picks the other revision; left out, it defaults to the
immediately preceding one — which is what "what did I change?" almost always
means. Whichever id is in the path, the *older* revision is always reported as
`before`, so "added" and "removed" read the way a reader expects.

```json
{
  "before": { "id": "…", "revision": 2, "score": 62.5, "totals": { … } },
  "after":  { "id": "…", "revision": 3, "score": 71,   "totals": { … } },
  "scoreDelta": 8.5,
  "verdicts": [
    { "test": "…", "title": "Card is flex", "weight": 3, "change": "broken",
      "was": true, "now": false, "expected": "display: flex", "actual": "display: block" },
    { "test": "…", "title": "App exists", "weight": 2, "change": "fixed", "was": false, "now": true }
  ],
  "sources": {
    "css": {
      "changed": true,
      "stats": { "added": 1, "removed": 1, "unchanged": 12 },
      "truncated": false,
      "hunks": [{ "start": 4, "end": 10, "ops": [
        { "type": "equal",  "text": ".card {",              "leftLine": 5, "rightLine": 5 },
        { "type": "delete", "text": "  display: block;",    "leftLine": 6, "rightLine": null },
        { "type": "insert", "text": "  display: flex;",     "leftLine": null, "rightLine": 6 }
      ] }]
    }
  }
}
```

`change` is one of `fixed`, `broken`, `still-passing`, `still-failing`,
`added` (the test did not exist in the earlier run), `removed`, or `unknown`
(a runtime assertion no browser has reported yet — calling that "broken" would
be a lie). Verdicts are sorted with regressions first, because a test the
student broke while fixing something else is invisible in a single report and
is the thing they most need to see.

Tests are matched **by id**, not by position: a test added or removed between
the two runs would otherwise shift everything after it and report a screenful
of changes nobody made.

The diff is a hand-written LCS line diff ([`lib/text/diff.js`](../server/src/lib/text/diff.js)),
returned as `diff -u`-style hunks with three lines of context. Common prefixes
and suffixes are stripped before the table is built — two revisions of an
eighty-line file usually differ in three lines — and the table is bounded, so a
pathological pair degrades to `truncated: true` and a full replacement rather
than allocating nine million cells.

Both submissions must belong to the same student and the same exercise
(`400 NOT_COMPARABLE`). Without that check, `?against=` would be a read
primitive for any submission in the database: the ownership check on the path
does not cover the target. A first submission has nothing behind it
(`404 NO_PREVIOUS_SUBMISSION`), which is an ordinary outcome rather than an
error.

### `GET /api/exercises/:id/submissions`

Every submission for one exercise. **Staff.** Supports `student`, `minScore`,
`maxScore`, `late` and `onlyLatest`.

### `PATCH /api/submissions/:id/feedback`

**Staff.** Attaches written feedback and, optionally, a manual score override.

```json
{ "body": "راه‌حل درست است؛ فقط نام‌گذاری متغیرها را بهتر کنید.", "scoreOverride": 95 }
```

An override is recorded alongside the automated score, never in place of it —
both remain visible, so a manual adjustment is always auditable.

### `DELETE /api/submissions/:id`

**Admin.** Removes the submission and its result rows.

---

## Reports

Every figure here is produced by a MongoDB aggregation rather than by loading
documents and reducing in Node — the difference between a report that stays fast
at 10 000 submissions and one that does not.

### `GET /api/reports/me`

The caller's own progress: summary counters, per-exercise best scores, a
score timeline, and `byAssertionGroup` — the pass rate per assertion category,
which is what drives the dashboard's "where to improve".

Unjudged runtime assertions are excluded from these aggregations. A runtime
assertion no browser ever reported is *unverifiable*, not failed, and counting it
would put "browser execution" at the top of every student's weak-areas list as an
artefact of the trust boundary.

### `GET /api/reports/leaderboard`

Ranked students by total score. Available to any signed-in user.

### `GET /api/reports/exercises`

**Staff.** Per-exercise difficulty: attempts, distinct students, average/best/
worst score, solve rate — plus `hardestTests`, the assertions with the lowest
pass rate across the course. That list is the single most useful teaching signal
the platform produces: it names the concept the class has not understood.

### `GET /api/reports/submissions`

**Staff.** Volume and score distribution over time: a daily series, a
ten-point histogram, cohort totals, and `byAssertionGroup`.

Accepts `since` (ISO date, default 30 days ago) and `exercise`.

### `GET /api/reports/users`

**Staff.** Per-student progress: attempts, exercises solved, average and best
score.

### `GET /api/reports/gradebook`

**`gradebook:read`.** Every student against every published exercise, as one
table. Built from a single aggregation plus two small lookups — the alternative,
a query per student, is what makes gradebooks time out at scale.

| Query | Meaning |
| ----- | ------- |
| `group` | Scope to one cohort's members |
| `missing=zero` | Count work never handed in as `0` in the average |
| `includeDrafts=true` | Include unpublished exercises as columns |

```json
{
  "exercises": [{ "id": "…", "title": "Click counter", "dueAt": "…", "totalWeight": 12 }],
  "rows": [
    {
      "student": { "id": "…", "name": "دوین غریبی", "studentId": "40012001" },
      "cells": [
        { "exercise": "…", "score": 70, "rawScore": 100, "daysLate": 3, "penalty": 30,
          "submission": "…", "attempts": 2, "overridden": false },
        { "exercise": "…", "score": null, "attempts": 0, "submission": null }
      ],
      "completed": 1,
      "average": 70
    }
  ],
  "columns": [{ "exercise": "…", "submitted": 4, "average": 82.5, "solved": 2 }],
  "summary": { "students": 5, "exercises": 7, "classAverage": 81.2, "submitted": 26 },
  "policy": { "latePenaltyPercentPerDay": 10, "treatMissingAsZero": false }
}
```

Two things this endpoint is deliberate about.

**A missing submission is `null`, not `0`.** Averaging blanks as zeroes silently
punishes a student who joined late, and it is the single most common way an
automatically generated gradebook lies. The caller has to ask for
`missing=zero` — and the UI that offers the toggle says what it does to the
average.

**The late penalty is applied at read time**, from the stored submission
timestamp and the exercise's *current* deadline, never baked into the
submission. An instructor who moves a deadline expects the marks to follow, and
a penalty frozen at submit time would not. `rawScore` is always the untouched
stored score, so the arithmetic is auditable. A manual `scoreOverride` outranks
both — that is what overriding means.

### `GET /api/reports/gradebook.csv`

**`gradebook:export`.** The same table as a CSV download. Reading and exporting
are separate permissions on purpose: a TA usually needs to see the marks without
being able to walk out with the whole cohort's in a file.

Serialised through the same hand-written writer as the roster importer, which
prefixes anything beginning `=`, `+`, `-` or `@` with an apostrophe. A student
named `=cmd|' /c calc'!A1` is a real attack on whoever opens the export.

### `GET /api/reports/public-stats`

**Public.** Four totals for the landing page — published exercises, submissions,
students — and nothing else. Deliberately not four fields lifted off the admin
dashboard: totals are safe to publish, but the moment this grows a "most active
student" it is publishing information about identifiable people to anonymous
visitors. Cached for five minutes. `404` when the public landing page is
switched off in settings.

---

## Administration

All endpoints below require **admin**.

| Method | Path | Purpose |
| ------ | ---- | ------- |
| `GET` | `/api/admin/stats` | Instance-wide counters |
| `GET` | `/api/admin/users` | List accounts — `search`, `role`, `status` |
| `GET` | `/api/admin/users/:id` | One account with its activity |
| `POST` | `/api/admin/users` | Create an account directly |
| `PATCH` | `/api/admin/users/:id/role` | Change role — bumps the token version, invalidating that user's sessions |
| `PATCH` | `/api/admin/users/:id/status` | `active` or `suspended` |
| `GET` | `/api/admin/audit-logs` | The audit trail — `actor`, `action`, `since`, `until` |
| `GET` | `/api/admin/settings` | The whole settings document, plus the judge and role catalogues |
| `PATCH` | `/api/admin/settings` | Partial update — **`settings:manage`** |

Every privileged mutation writes an audit entry recording actor, action, target,
IP and timestamp. Entries expire automatically after 365 days via a TTL index.

### Instance settings

`PATCH /api/admin/settings` merges one section at a time, so a form that renders
only the branding tab cannot wipe the grading policy — a whole-document replace
is the classic way a settings screen silently resets everything it did not draw.

| Section | Controls |
| ------- | -------- |
| `branding` | Site name, bilingual tagline, accent colour, support address, footer note |
| `auth` | Registration mode (`open` / `invite-only` / `closed`), default role, default language, self-enrolment, idle timeout |
| `grading` | Default score policy and submission cap, late acceptance, **late penalty per day**, whether hidden test titles and the reference solution are revealed |
| `judging` | **Which judge types may be used**, default timeout, concurrency, retry limit, heartbeat timeout, artefact retention |
| `features` | Leaderboard, public landing page, groups, uploads, gradebook |

Two integrity checks the schema cannot express, both of which are ways an
administrator can lock the instance out:

- a `defaultRole` that does not exist means every new registration fails
  validation at save time, with an error naming the *user* rather than the
  setting → `422 UNKNOWN_ROLE`;
- an empty `enabledJudges` means no exercise can be authored or graded at all
  → `422 NO_JUDGES`.

`accentColour` must match `#rrggbb`. The value is interpolated into a CSS
custom property, so accepting arbitrary text there would be stylesheet
injection.

The audit entry records the *paths* that changed, not just the section — an
administrator asking "who turned that off?" needs the field name, and ten
entries reading "grading changed" answer nothing.

---

## Service

### `GET /api/health`

Unauthenticated, cheap enough for a load balancer to poll.

```json
{
  "ok": true,
  "data": {
    "status": "healthy",
    "version": "1.0.0",
    "uptimeSeconds": 3841,
    "database": "connected",
    "timestamp": "2026-07-29T09:12:04.128Z"
  }
}
```

Returns `503` when the database is unreachable — a server that is up but
disconnected is not healthy, and should not receive traffic.

### `GET /api/meta`

Everything the client needs to configure itself at boot, and **public**, because
the landing page and the sign-in screen have to render before anyone is
authenticated: the instance name and version, the assertion kinds with their
labels, the judge catalogue with each judge's field schema, the source and
upload limits, and the same public settings subset as below.

### `GET /api/settings`

**Public.** The hand-picked subset of instance settings a visitor may see: the
site name and tagline, the accent colour, the support address, whether
registration is open, and which features are switched on.

An allow-list rather than a deny-list, deliberately. A deny-list means every
field added to the schema later is public by accident until somebody notices;
an allow-list means it is private by accident, which is the failure you want.
The judging section — which describes the fleet's internals — and the default
role are never served here.

---

## Assertion catalogue

**128 judge components**, in eleven families. Each is self-describing: it
carries its own field schema, validator, human-readable `describe()` and
evaluator in one place. Adding a kind means editing one file — the authoring
form, the validation messages and the report rendering all follow from the
schema.

| Family | Kinds | What it checks |
| ------ | ----: | -------------- |
| `html.*` | 23 | Elements, text, attributes, classes, nesting, document structure, unique ids, heading order, semantic elements, tables, meta tags, element order, form validation, input types, empty elements, responsive images, counts and depth |
| `css.*` | 16 | Selectors, declarations (shorthand-aware), media queries, custom properties, layout mode, `!important`, units, at-rules, transitions, colour scheme, reduced motion, rule and selector counts |
| `js.*` | 34 | APIs, event listeners, patterns, metrics, bracket balance, forbidden APIs, and the language-feature family — `const`/`var`, arrow functions, template literals, destructuring, spread, async/await, promises, strict vs loose equality, optional chaining, nullish coalescing, classes, modules, error handling, console, array methods, DOM query methods |
| `a11y.*` | 7 | Alt text, form labels, document language, landmarks, link text, button names, positive tabindex |
| `perf.*` | 6 | HTML/CSS/JS byte budgets, DOM node count, image dimensions, non-blocking scripts |
| `security.*` | 6 | Inline handlers, `innerHTML`, `eval`, `target="_blank"` without `noopener`, committed credentials, GET password forms |
| `project.*` | 7 | File and directory existence, file content, `package.json` fields, file counts, build artefacts, entry point |
| `runtime.*` | 2 | Interaction sequences and runtime errors, in the browser sandbox |
| `jest.*` `cypress.*` `command.*` | 3 | One named case from a worker-run suite |

`GET /api/tests/catalogue` returns all of it, machine-readable and bilingual.

### Details worth knowing

- **`css.declaration` normalises values.** `#fff`, `white` and
  `rgb(255,255,255)` are the same answer, and shorthands expand — a student who
  writes `font: bold 16px/1.5 sans-serif` satisfies an assertion on
  `font-weight`.
- **`js.*` counts code, not strings.** The lexer separates code from string
  literals, comments and regex literals, so a test cannot be passed by
  mentioning the answer in a comment.
- **`js.loose-equality` does not count `===`.** The distinction is the whole
  point of the check.
- **`project.*` needs an archive.** Against an editor submission they report
  "this submission is not a project archive" and skip, rather than failing — a
  student who answered in the editor has not made a mistake by not having a
  `package.json`.
- **`project.entrypoint` names the wrapping-folder mistake.** Zipping the folder
  rather than its contents is the most common upload error by a wide margin, and
  "index.html is missing" would send a student hunting for a file that is
  plainly there.
- **Regular expressions are screened** for catastrophic backtracking and
  rejected at authoring time.

### Where each family runs

| Mode | Where | Verified | Counts toward the score |
| ---- | ----- | -------- | ----------------------- |
| `static` | API process, by reading | Yes | Always |
| `runtime` | Browser sandbox | No | Only under the `combined` policy |
| `worker` | Judge fleet, in a container | Yes | Always |

The `static` families never execute anything — that property is enforced by
`npm run verify`, which greps the whole API for execution primitives and
separately proves the API's require graph cannot reach the worker.

---

## See also

- [ARCHITECTURE.md](ARCHITECTURE.md) — how the pieces fit together
- [SECURITY.md](SECURITY.md) — the threat model, and the test proving each control
- [TESTING.md](TESTING.md) — how to run and extend the suite
