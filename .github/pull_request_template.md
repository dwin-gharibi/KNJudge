## What changed

<!-- What this does, and why. The diff shows the what; the reason is the part
     that is not recoverable from the code six months from now. -->

## Why

## How it was checked

- [ ] `npm run lint`
- [ ] `npm run verify`
- [ ] `npm test`
- [ ] `npm run test:e2e`
- [ ] Provisioning still self-checks clean (`npm run provision -- --reset --scale=demo`)

## Anything a reviewer should look at closely

<!-- A trade-off you made, a case you are unsure about, a thing you could not
     test. Naming it here is faster than having it found. -->

## If this touches grading or the sandbox

- [ ] The API still cannot execute student code
- [ ] Nothing a sandbox or worker reports is trusted as a score
- [ ] New assertion kinds have a unit test and an exercise that uses them
