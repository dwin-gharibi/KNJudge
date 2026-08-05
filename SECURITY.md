# Security policy

## Reporting a vulnerability

**Do not open a public issue.** Use GitHub's private vulnerability reporting on
this repository, or email the maintainers directly.

Please include what you can of: the version or commit, what you did, what
happened, and what you expected. A proof of concept is welcome and never
required — a clear description of the flaw is worth more than a weaponised one.

You will get an acknowledgement within a few days and an assessment within two
weeks. If a fix is warranted we will agree a disclosure date with you rather
than announce one at you.

## What is in scope

The threat this project is built around is **grading code you cannot trust**.
Anything that lets a submission escape the boundaries below is in scope:

- Student code executing on the API process, in any form
- Escaping the browser sandbox: reaching the app's origin, cookies, storage or
  DOM from the runner or the nested student frame
- Escaping a judge worker: reading another job's workspace, reaching the
  network, or persisting between jobs
- Reading or writing another user's submissions, feedback or account
- Privilege escalation across roles, including through invitations, group
  membership, or the registration bootstrap
- Path traversal through an uploaded archive or a submitted file tree
- Anything that makes an unverified result count as a verified one

Also in scope, as ordinary vulnerabilities: authentication and session flaws,
injection, SSRF, and denial of service that a single unprivileged user can
trigger.

## What is out of scope

- Findings that require an administrator account you were given
- Missing hardening headers with no demonstrated impact
- Rate limits being *too generous* on a deployment you configured
- Automated scanner output with no analysis attached
- Social engineering, physical access, and attacks on infrastructure this
  repository does not manage

## The design, in three sentences

The API reads student code and never runs it — that is a property of the
architecture rather than a promise, and it is asserted by tests. Code that must
run does so either in the student's own browser, in a doubly-sandboxed
opaque-origin iframe whose results are recorded as **unverified**, or in a
disposable worker container with no database credentials and no network egress.
Every score is computed on the API from data it already had; nothing a sandbox
or a worker reports is trusted as a grade.

The full model is in [docs/SECURITY.md](docs/SECURITY.md).
