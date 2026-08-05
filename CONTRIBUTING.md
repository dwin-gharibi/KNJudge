# Contributing

## Getting a working copy

```bash
npm ci
cp .env.example .env

docker run -d -p 27017:27017 --name knjudge-mongo mongo:7 \
  mongod --replSet rs0 --bind_ip_all
docker exec knjudge-mongo mongosh --quiet --eval \
  "rs.initiate({_id:'rs0',members:[{_id:0,host:'127.0.0.1:27017'}]})"

npm run migrate
npm run provision -- --scale=demo
npm run dev
```

A replica set rather than a standalone `mongod`: the code uses transactions and
change streams, and neither exists without one. Testing against a standalone is
testing something else.

## Before you push

```bash
npm run lint      # ESLint + Stylelint
npm run verify    # routes, docs and the assertion catalogue agree
npm test          # unit + integration
npm run test:e2e  # a real browser against the real server
```

`task check` or `make check` runs all four in the order CI does.

If you have no MongoDB binary and cannot download one — a sandboxed CI runner,
an air-gapped machine — point the suites at a container instead:

```bash
export MONGODB_URI_TEST="mongodb://127.0.0.1:27017/knjudge-test?replicaSet=rs0&directConnection=true"
```

Both the integration harness and the e2e harness honour it, and the e2e one
gives each Playwright worker its own database so the specs cannot clobber each
other.

## House rules

**No build step.** The client is ES modules served as-is; the server is
CommonJS. Adding a bundler is a change to the architecture, not a convenience,
and needs to be argued for rather than merged.

**Seven runtime dependencies.** Every addition is one more thing to audit and
one more thing that can be yanked from a registry. Prefer writing the 40 lines.

**Logical properties in CSS.** `margin-inline-start`, not `margin-left`. The
interface mirrors for Persian, and Stylelint enforces this — the only exemption
is the code editor, which sets `direction: ltr` on itself deliberately.

**The API never executes student code.** Not "should not" — cannot. Anything
that would change that is the one thing this project exists to avoid, and there
are tests asserting it. See [docs/SECURITY.md](docs/SECURITY.md).

**No `innerHTML` in the client.** Student content is attacker-controlled.
`textContent`, or build nodes with `el()`. ESLint enforces this too.

## Adding an assertion kind

Assertions live in three files, split only by size:

| File | Holds |
| ---- | ----- |
| `assertions.js` | The core families and the shared machinery |
| `assertions.extra.js` | Counting and boolean assertions built on helpers |
| `assertions.more.js` | ARIA, structure, modern CSS, React and Express |

Each one is an object with four members:

```js
{
  kind: 'css.logical-properties',
  mode: 'static',
  group: 'css',
  label: L('…', '…'),
  description: L('…', '…'),
  fields: [],
  validate(config)  {},
  describe(config)  {},
  evaluate(config, ctx) {},
}
```

`evidence` matters more than it looks: "3 elements have no accessible name" is a
verdict, and the three selectors are what lets somebody fix it.

Add a unit test in `server/tests/unit/`, and add an exercise in
`server/scripts/data/exercises.js` that uses it — the provisioner grades every
reference solution against its own suite and fails the build if one does not
score 100%, so a broken assertion cannot ship quietly.

## Adding an exercise

`server/scripts/data/exercises.js`. Each entry needs a statement, a starter
tree, a reference solution tree and a weighted suite. Then:

```bash
npm run provision -- --reset --scale=demo
```

The self-check at the end is not optional: if your reference solution does not
pass your own tests, the provisioner exits non-zero and CI fails.

## Commits

Present tense, and say what changed rather than which file changed. The
interesting part of a message is *why*, especially when the change is small and
the reason is not.

## Security

Do not open an issue for a vulnerability. See [SECURITY.md](SECURITY.md).
