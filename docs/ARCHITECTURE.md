<div align="center">
<img src="media/brand/logo.svg" alt="" width="56" height="56">
</div>

# Architecture

How KNJudge is put together, and why each piece is the way it is.

---

## 1. The shape of the system

<div align="center">
<img src="media/diagrams/01-system-overview.png" alt="System overview" width="100%">

### Every layer a request meets

<div align="center">
<img src="media/diagrams/06-request-lifecycle.png" alt="A request passing security headers, rate limiting, body parsing, sanitising and compression, then authentication, authorisation and validation before it reaches a controller" width="100%">
</div>

The order matters and is not accidental: a request that will be rejected never
reaches a compressor, operators are stripped from the body before any query is
built from it, and authorisation runs before validation so a caller who may not
touch a resource learns nothing about its shape.
</div>


```mermaid
flowchart TB
    subgraph browser["🌐 Browser"]
        direction TB
        SPA["<b>KNJudge SPA</b><br/>vanilla ES modules · no build step<br/>router · store · i18n (fa/en)"]
        ED["<b>Code editor</b><br/>textarea + highlight overlay"]
        SBX["<b>Sandbox runner</b><br/>opaque origin · no network"]
        INNER["<b>Student document</b><br/>nested iframe · allow-scripts"]

        SPA --> ED
        SPA -- "postMessage(sources, tests)" --> SBX
        SBX -- "srcdoc" --> INNER
        INNER -- "observations" --> SBX
        SBX -- "postMessage(observations)" --> SPA
    end

    subgraph server["⚙️ Node.js · Express"]
        direction TB
        MW["<b>Middleware</b><br/>requestId → security headers → CORS<br/>→ logger → body parse → NoSQL sanitise"]
        RT["<b>Routes</b><br/>auth · exercises · tests<br/>submissions · reports · admin"]
        CTL["<b>Controllers</b>"]
        GR["<b>🔒 Grader</b><br/>parses, never executes"]
        SVC["<b>Services</b><br/>tokens · audit"]

        MW --> RT --> CTL
        CTL --> GR
        CTL --> SVC
    end

    subgraph libs["📦 Hand-written analysis libraries"]
        direction LR
        HP["HTML<br/>tokenizer + parser"]
        SEL["CSS<br/>selector engine"]
        CSS["CSS<br/>parser"]
        JSA["JavaScript<br/>lexical analyser"]
    end

    subgraph data["🗄️ MongoDB"]
        direction LR
        U[(Users)]
        E[(Exercises)]
        T[(Tests)]
        S[(Submissions)]
        R[(Results)]
        A[(AuditLogs)]
    end

    SPA -- "REST + JWT" --> MW
    GR --> HP & SEL & CSS & JSA
    CTL --> data

    style GR fill:#5b6cff,color:#fff
    style SBX fill:#c0392b,color:#fff
    style INNER fill:#c0392b,color:#fff
```

Three things are worth noticing in that picture:

1. **The grader has no arrow into anything that executes.** It reads source and
   walks data structures. There is no `eval`, no `new Function`, no `vm`, no
   child process anywhere in its dependency graph.
2. **Student code only ever runs inside the red boxes**, two frames deep, in an
   origin that has nothing to be same-as.
3. **The browser never sends a grade.** It sends source code, and — for the few
   assertions that need a live DOM — raw observations. The verdict is always
   computed on the server.

---

## 2. Repository layout

```
knjudge/
├── client/                      # No build step — served as-is
│   ├── index.html
│   ├── sandbox/runner.html      # The isolated execution frame
│   └── assets/{css,fonts,js}
│
├── server/
│   ├── src/                     # The API. Provably cannot execute student code.
│   │   ├── config/              # env · constants · permissions · db
│   │   ├── models/              # 14 collections
│   │   ├── routes/ controllers/ middleware/
│   │   ├── services/
│   │   │   ├── grader/          # assertions · assertion-helpers · assertions.extra
│   │   │   ├── judge/           # registry · queue · dispatch (mongo | redis)
│   │   │   ├── storage · rbac · settings · audit
│   │   └── lib/                 # Hand-written, zero dependencies
│   │       ├── html/ css/ selector/ js/     # the analysis engine
│   │       ├── archive/zip.js               # ZIP reader/writer
│   │       ├── http/multipart.js            # multipart/form-data
│   │       ├── text/csv.js                  # RFC 4180
│   │       └── redis/client.js              # RESP
│   │
│   ├── worker/                  # The ONLY place student code executes.
│   │   ├── index.js             #   Separate entry point — verify proves the
│   │   ├── sandbox.js           #   API's require graph cannot reach here.
│   │   ├── judges/              #   jest · cypress · command · react · express
│   │   └── reporters/           #   junit · tap
│   │
│   ├── scripts/provision.js       the catalogue, a cohort, a history
│   ├── scripts/migrate.js         versioned, locked, applied once
│   └── tests/  unit/ · integration/ · e2e/
│
├── infra/
│   ├── docker/   Dockerfile.api · Dockerfile.worker · compose.yaml
│   ├── k8s/      base/ · overlays/production/
│   ├── ansible/  roles/knjudge — systemd units for plain VMs
│   └── opentofu/ namespace · secrets · config
│
├── scripts/      verify.js · capture-demo.js · lib/gif.js
└── docs/         API · ARCHITECTURE · SECURITY · TESTING · media/
```

## 3. The grader

The centre of the project. Its contract is one sentence:

> **Student code is analysed, never executed.**

### 3.1 Pipeline

```mermaid
flowchart LR
    SRC["Submission<br/>html · css · js"] --> P

    subgraph P["Parse once"]
        direction TB
        P1["HTML → DOM tree"]
        P2["CSS → rule model<br/>(+ inline &lt;style&gt;)"]
        P3["JS → token regions<br/>(+ inline &lt;script&gt;)"]
    end

    P --> CTX["Evaluation context"]
    CTX --> LOOP{"For each test"}

    LOOP -->|"static"| EV["Evaluate on the server<br/><b>verified ✓</b>"]
    LOOP -->|"runtime"| PEND["Mark pending<br/>the browser will observe"]

    EV --> AGG["Weighted score<br/>+ coverage + diagnostics"]
    PEND --> AGG
    AGG --> REP["Report → MongoDB"]

    style EV fill:#27ae60,color:#fff
    style PEND fill:#e67e22,color:#fff
```

Parsing happens **once per submission**, not once per assertion. Sixty tests on
one document cost one parse and sixty tree walks.

### 3.2 The assertion catalogue

Every assertion is a self-describing object carrying its own validation schema,
evaluator and bilingual labels:

```js
{
  kind: 'css.declaration',
  mode: 'static',
  group: 'css',
  label:       { fa: 'اعلان CSS', en: 'CSS declaration' },
  description: { fa: '…',          en: '…' },
  fields: [ /* drives BOTH validation and the authoring form */ ],
  validate(config) { /* throws AssertionConfigError with the field named */ },
  describe(config) { /* the human sentence shown as "expected" */ },
  evaluate(config, ctx) { /* → { passed, expected, actual, evidence } */ },
}
```

Three things fall out of that single definition:

| Consumer | What it uses |
|---|---|
| `POST /api/exercises/:id/tests` | `validate()` — a malformed test is rejected at authoring time, with the offending field named |
| `GET /api/tests/catalogue` | `fields` — the browser **generates the authoring form** from it |
| The grading loop | `evaluate()` — a thin `for` loop, no per-kind branching |

Adding an assertion kind is one object in one file. It appears in the UI with
no front-end change at all.

**128 judge components** ship today, in eleven families:

```
html.*      element-exists · element-count · text · attribute · class
            nesting · document-structure · pattern · unique-ids
            heading-order · semantic-elements · no-inline-style
            element-order · table-structure · meta-tag · comment-count
            element-total · nesting-depth · form-validation · input-type
            text-length · no-empty-elements · responsive-images
css.*       selector-exists · declaration · responsive · pattern
            variable-defined · variable-used · layout-mode · no-important
            rule-count · unit-usage · at-rule · transition · selector-count
            colour-scheme · reduced-motion · media-query-count
js.*        uses-api · event-listener · pattern · metric · no-syntax-errors
            no-risky-apis · array-method · dom-query · comment-ratio
            function-count · line-count · nesting-depth
            + 22 language-feature checks (const/var, arrow functions,
              destructuring, async/await, strict vs loose equality, …)
a11y.*      image-alt · form-labels · document-language · landmarks
            link-text · button-name · no-positive-tabindex
perf.*      html-size · css-size · js-size · dom-nodes
            image-dimensions · script-loading
security.*  no-inline-handlers · no-innerhtml · external-link-rel
            no-eval · no-secrets · form-method
project.*   file-exists · file-content · package-field · file-count
            directory-exists · no-artifacts · entrypoint    ← uploaded projects
react.*     component · jsx · hook · no-index-keys
express.*   route · middleware · status-code · error-handler
runtime.*   behavior · no-errors                  ← browser-evaluated, unverified
jest.* cypress.* command.*                        ← worker-evaluated, verified
```

### 3.3 Why the analysis libraries are hand-written

The brief asks for the core logic to be the team's own, but there is a second,
better reason: **a grader built on `cheerio` + `postcss` + a JS parser inherits
their idea of what "correct" means.** Writing them means the grader can:

- report *teaching* diagnostics (`<span> was never closed`) instead of silently
  repairing the markup the way a browser-faithful parser does;
- keep byte offsets, so a message can point at the character that caused it;
- share one philosophy across HTML, CSS and JS — most importantly, **strings
  and comments are not code**, which is what stops
  `// addEventListener` from passing a `js.uses-api` assertion.

| Library | Handles |
|---|---|
| `lib/html` | quoting styles, void elements, raw-text `<script>`/`<style>`, implied closes (`<li>`, `<td>`, `<p>`), character references, unclosed-tag diagnostics |
| `lib/selector` | type/id/class/`*`, all four combinators, every attribute operator with `i` flag, structural + `nth-child(An+B)` + `:not/:is/:where/:has` (including relative `:has(> li)`) |
| `lib/css` | selector lists, at-rules, nested `@media`, `!important`, shorthand expansion, value normalisation (`#fff` ≡ `white` ≡ `rgb(255,255,255)`) |
| `lib/js` | a real lexer: strings, template literals with `${}`, regex-vs-division, comments — so assertions see code, not text |

All four are bounded: node caps, result caps, time budgets, and no unbounded
recursion. Pathological input degrades, it does not hang.

---

## 4. The trust boundary

This is the part of the design most worth defending in a viva.

Some assertions genuinely need a live DOM — *"after clicking `#go`, does
`#out` say `done`?"* cannot be answered by reading source. But the security
requirement is absolute: **student code must never execute on the server.**

The resolution is to split *observation* from *judgement*:

```mermaid
sequenceDiagram
    autonumber
    participant S as Student
    participant A as App (page)
    participant X as Sandbox (opaque origin)
    participant API as Server
    participant DB as MongoDB

    S->>A: Submit html/css/js
    A->>API: POST /exercises/:id/submissions
    API->>API: grade() — parse, never execute
    Note over API: static assertions decided here<br/>verified ✓
    API->>DB: store report (runtime tests = pending)
    API-->>A: report + runtimePlan

    A->>X: postMessage(sources, runtime tests)
    X->>X: render in nested iframe, drive the steps
    Note over X: reports what it SAW,<br/>never a pass/fail
    X-->>A: observations — e.g. { value: "done" }

    A->>API: POST /submissions/:id/run-tests { observations }
    API->>API: re-grade statics from STORED source
    API->>API: evaluateRuntimeObservation(storedConfig, observation)
    Note over API: the verdict is computed here,<br/>flagged verified: false
    API->>DB: merged report, score recomputed server-side
    API-->>A: final report
```

What a fully hostile client can achieve:

| Attempt | Outcome |
|---|---|
| Send `score: 100` in the submission body | Ignored — the validator strips unknown fields, and the score is computed |
| Send `passed: true` for a runtime test | The endpoint has no `passed` field. Only `observed` is read |
| Lie in `observed` | Affects **only** its own runtime assertion, which is flagged `verified: false` and — under the default `verified-only` policy — **contributes nothing to the score** |
| Claim a *static* test passed | Impossible: the merge only touches results the server itself marked `pending` |

An exercise can opt into `scorePolicy: 'combined'`, which lets sandbox results
count. That is a deliberate, per-exercise trade-off of rigour for convenience,
and the UI labels every unverified row so nobody is misled.

---

## 5. Request lifecycle

```mermaid
flowchart LR
    REQ([Request]) --> ID[requestId]
    ID --> SEC[security headers<br/>CSP · HSTS · nosniff]
    SEC --> CORS[CORS allow-list]
    CORS --> LOG[request logger]
    LOG --> BODY[json / urlencoded<br/>1 MB cap]
    BODY --> SAN["🛡️ sanitise<br/>strip $-keys, dotted keys,<br/>__proto__"]
    SAN --> RL[rate limit]
    RL --> AUTH{authenticate?}
    AUTH -->|"public"| VAL
    AUTH -->|"bearer"| RBAC[RBAC<br/>role ≥ required]
    RBAC --> VAL[validate<br/>reports every error at once]
    VAL --> CTRL[controller]
    CTRL --> RES([Response<br/>ok / data / pagination])
    CTRL -.->|throws| ERR["error handler<br/>→ ok:false, code, requestId"]

    style SAN fill:#c0392b,color:#fff
    style ERR fill:#e67e22,color:#fff
```

Order is the design. Reading top to bottom: identify the request, secure it,
parse it, sanitise it, authorise it, validate it, run it, and translate anything
that went wrong. Nothing downstream ever has to wonder whether an earlier stage
ran.

---

## 5b. Distributed judging

<div align="center">
<img src="media/diagrams/03-job-lifecycle.png" alt="A judge job, end to end" width="80%">
</div>


Three judges answer a test three fundamentally different ways, and the platform
needs all three. The `where` field on each judge is what keeps the security
property auditable.

| Judge | Where it runs | Executes student code | Result is |
| ----- | ------------- | --------------------- | --------- |
| `static` | The API process, by reading the source | **No** | Verified |
| `runtime` | The student's browser, doubly sandboxed | Yes | **Unverified** |
| `jest` `cypress` `command` | The worker fleet, in a container | Yes | Verified |
| `react` `express` | The worker fleet, staged install → build → test | Yes | Verified |

```mermaid
flowchart LR
    S["Submission"] --> API["API process"]

    API -->|"static assertions"| G["Read the source<br/><b>never execute</b>"]
    G --> R[("Report<br/>verified")]

    API -->|"runtime assertions"| B["Browser sandbox<br/>opaque origin"]
    B -->|"observations only"| API

    API -->|"worker assertions"| Q["JudgeJob<br/>(MongoDB — the record)"]
    Q -.->|"job id only"| BR["Redis Streams<br/>(delivery)"]
    BR -->|"XREADGROUP BLOCK"| W["Judge worker<br/>no egress · no DB creds"]
    Q -->|"poll, if no broker"| W
    W -->|"outcomes only"| API
    API --> R

    style G fill:#1f4d2e,stroke:#2ea043,color:#fff
    style W fill:#5c2d2d,stroke:#c0392b,color:#fff
    style BR fill:#3a2d5c,stroke:#9b5bff,color:#fff
```

### Why MongoDB holds the record and Redis only the delivery

The queue could have been Redis alone. It is not, and the split is the reason
adding a broker was safe:

- **MongoDB** holds the job, its history, its retry count, its output and
  everything the reports read.
- **Redis** holds a stream entry containing an id. No submission content ever
  enters the broker.

So losing Redis costs *claim latency*, not work. The jobs are still queued, the
reaper recovers anything in flight, and dispatch falls back to polling rather
than refusing to start. The stream entry is a doorbell; the authoritative claim
is still the atomic `findOneAndUpdate`, which is what lets a mixed fleet — some
workers on Redis, some polling — run without double-executing a job.

Streams rather than a list (`BRPOPLPUSH`) because consumer groups give three
things a list does not: an explicit acknowledgement, a pending-entry list that
survives a crashed consumer, and `XAUTOCLAIM` to hand abandoned work to a live
worker.

### What a worker is trusted with

Nothing. It receives a self-contained job over HTTP and returns outcomes.

- It is **not told the weights**. The score is recomputed on the API from what
  is stored, so a compromised worker can lie about whether a test passed but
  cannot change what that is worth.
- Results are **matched against the job's own test list**; anything else is
  discarded.
- A test it never mentions is recorded **unresolved**, not passed.
- Every claim increments a **fence**, so a worker that hung, was reaped and came
  back cannot overwrite a newer run.

The `verify` script proves the separation is real rather than conventional: it
walks the API's require graph and fails if it can reach `server/worker/` at all.

---

## 6. Data model

```mermaid
erDiagram
    ROLE     ||--o{ USER : "grants permissions to"
    USER     ||--o{ EXERCISE : authors
    USER     ||--o{ SUBMISSION : submits
    USER     ||--o{ AUDITLOG : triggers
    USER     ||--o{ REFRESHTOKEN : holds
    USER     ||--o{ ASSET : uploads
    USER     ||--o{ INVITATION : "is invited by"
    GROUP    }o--o{ USER : "has members"
    GROUP    }o--o{ EXERCISE : scopes
    EXERCISE ||--o{ TEST : has
    EXERCISE ||--o{ SUBMISSION : receives
    EXERCISE ||--o| ASSET : "starter / solution / attachments"
    SUBMISSION ||--o{ RESULT : produces
    SUBMISSION ||--o| ASSET : "uploaded project"
    SUBMISSION ||--o| JUDGEJOB : queues
    TEST     ||--o{ RESULT : evaluated_by
    WORKER   ||--o{ JUDGEJOB : claims

    ROLE {
        string key UK "student|ta|instructor|admin|…"
        array  permissions "subset of the 42"
        int    rank "for at-least-as-privileged checks"
        bool   system "seeded roles cannot be deleted"
    }
    USER {
        string name
        string email UK
        string passwordHash "bcrypt · select:false"
        string role FK "a ROLE.key, not an enum"
        enum   status "active|suspended"
        int    tokenVersion "invalidates all JWTs"
    }
    EXERCISE {
        string  title
        string  slug UK
        string  description "Markdown statement"
        object  starter "html|css|js"
        object  solution "staff-only · select:false"
        object  judge "type + per-judge config"
        enum    submissionMode "editor|upload|both"
        objectid starterAsset FK "the init.zip"
        bool    published
        date    dueAt
        enum    scorePolicy "verified-only|combined"
        object  stats "denormalised counters"
    }
    TEST {
        string kind "one of 128"
        mixed  config "validated by the assertion"
        float  weight
        bool   hidden "students see pass/fail only"
        int    order
    }
    SUBMISSION {
        int    revision "per student+exercise"
        object sources
        objectid archive FK "when submitted as a project"
        float  score
        float  verifiedScore "server-proven only"
        float  coverage
        array  results "embedded, fast single read"
        enum   judgeStatus "queued|running|done|failed"
        object feedback "body + scoreOverride"
    }
    RESULT {
        bool   passed
        bool   verified
        enum   source "server|sandbox"
        string group
        date   submittedAt
    }
    ASSET {
        objectid file FK "GridFS"
        enum   purpose "decides who may read it"
        string checksum "SHA-256 · de-duplicates"
        object archive "entry listing, capped"
        bool   attached "unattached ones are swept"
    }
    JUDGEJOB {
        string judge "jest|cypress|command|react|express"
        enum   status "queued|claimed|running|succeeded|failed"
        object payload "sources, config, tests — never weights"
        int    attempts
        int    fence "stops a resurrected worker overwriting"
    }
    WORKER {
        string workerId UK
        array  judges "what it declares it can run"
        int    concurrency
        date   lastSeenAt "heartbeat"
    }
    SETTING {
        string key UK "always 'singleton'"
        object branding
        object auth "registration mode, default role"
        object grading "score policy, late penalty"
        object judging "which judges may be used"
    }
```

Three things in that diagram are worth pausing on.

**`USER.role` is a foreign key, not an enum.** Roles are rows in `ROLE` with an
editable permission set, so an instance can invent "a TA who reviews but does
not publish" without a code change. The model deliberately dropped its enum —
keeping one would have made every custom role fail validation at save time.

**`SETTING` has no relationships.** It is a single document, by key, because its
fields are read together on almost every request that needs any of them and are
written a handful of times in an instance's life. One document also means a
change is atomic: no request can observe half of a grading-policy update.

**`ASSET.purpose` is load-bearing.** It is recorded at upload time and never
changes, which makes it the thing authorisation checks against — an exercise's
`starterAsset` must be an `exercise-starter`, so it cannot be pointed at a
solution archive and handed to every student.

`Submission.results` and the `Result` collection hold the same rows on purpose.
They serve opposite access patterns: reading **one** submission wants the array
(one document, one round-trip); reporting across **thousands** wants the flat,
indexed collection (`{exercise, test, passed}`) so *"which assertion does the
class fail most?"* is an index scan rather than an unwind over every submission.
Both are written by the same code path, so they cannot drift.

---

## 7. Front end

No framework, no bundler, no build step. `npm start` serves the files as they
are on disk.

```mermaid
flowchart TB
    APP["app.js<br/>route table + boot"] --> R["core/router.js<br/>hash routes · guards · per-route container"]
    R --> PG["pages/*.js<br/>lazily imported"]
    APP --> SH["components/shell.js<br/>sidebar · topbar · drawer"]

    PG --> API["core/api.js<br/>silent refresh · one error shape"]
    PG --> DOM["core/dom.js<br/>el() · render() — text only, never HTML"]
    PG --> UI["core/ui.js<br/>toast · modal · confirm · theme"]
    PG --> I18N["core/i18n.js<br/>fa/en · dir switch"]

    PG --> ED["components/editor.js"]
    ED --> HL["components/highlight.js<br/>own HTML/CSS/JS tokenizers"]
    PG --> SB["components/sandbox.js"]
    PG --> CH["components/charts.js<br/>inline SVG, no library"]
    PG --> MD["components/markdown.js<br/>builds nodes, never innerHTML"]

    style DOM fill:#27ae60,color:#fff
    style MD fill:#27ae60,color:#fff
```

Two decisions carry most of the weight:

**`el()` sets text, never HTML.** There is no `innerHTML` assignment anywhere in
the client. Rendering untrusted content — student code, instructor statements,
user names — cannot inject markup, because there is no code path that parses a
string into DOM. XSS is structurally impossible rather than a discipline you
have to remember.

**Every stylesheet uses logical properties.** `margin-inline`, `inset-block-start`,
`padding-inline-end`. Switching to Persian sets `dir="rtl"` on `<html>` and the
entire layout mirrors — sidebar, icons, tables, the drawer slide direction —
with zero direction-specific CSS.

### The editor

A `<textarea>` layered over a highlighted `<pre>`:

```
┌─ .editor ─────────────────────────────────────────┐
│ ┌ gutter ┐ ┌─ .editor__scroll ──────────────────┐ │
│ │  1     │ │ ┌ pre.editor__highlight ─────────┐ │ │  ← coloured, pointer-events:none
│ │  2     │ │ │ <span class="tok-tag">div</…   │ │ │
│ │  3     │ │ └────────────────────────────────┘ │ │
│ │        │ │ ┌ textarea.editor__input ────────┐ │ │  ← transparent text, real caret
│ │        │ │ │ (identical metrics, on top)    │ │ │
│ │        │ │ └────────────────────────────────┘ │ │
│ └────────┘ └────────────────────────────────────┘ │
└───────────────────────────────────────────────────┘
```

The two layers must agree on font, size, line-height, padding, letter-spacing
and wrapping, and scroll together. In exchange, everything native keeps working:
the caret, IME composition, undo history, mobile keyboards, screen readers,
find-in-page. A `contenteditable` re-implementation would lose all of it, and
auto-indent alone is not worth that trade.

---

## 8. Deliberate limitations

Stated plainly, because pretending otherwise is worse than the limitation:

| Choice | Consequence | Why it is the right call here |
|---|---|---|
| Rate limiter is in-process | N instances enforce N× the limit | No Redis to run for a course platform; the `store` parameter is the seam where a shared backend slots in |
| Grading runs inline, not queued | A submission holds a request for ~10 ms | It is bounded, CPU-light parsing; a queue would add operational weight and make the student wait longer, not less |
| Selector engine covers a subset of CSS | `::part`, `:nth-child(of …)` unsupported | Every construct that appears in an introductory HTML/CSS course is supported, and unsupported syntax is *rejected loudly* at authoring time rather than silently never matching |
| Runtime assertions are unverified | A determined student can pass their own behaviour tests | They contribute nothing to the score by default, are labelled in the UI, and the static half — which they cannot touch — is where the marks are |
| No build step | No tree-shaking or minification | The whole client is ~120 kB of source served over HTTP/2; a build step would cost more in setup friction than it saves in bytes |

---

## 9. Where to start reading

| If you want to understand… | Read |
|---|---|
| How a submission is graded | `server/src/services/grader/index.js` |
| What can be asserted | `server/src/services/grader/assertions.js` |
| Why student code is safe | `client/sandbox/runner.html` + `server/src/middleware/security.js` |
| How the API is shaped | `server/src/routes/` then `docs/API.md` |
| How the UI is built | `client/assets/js/core/dom.js` then any `pages/*.js` |
| Whether it all works | `server/tests/e2e/journeys.spec.js` |
