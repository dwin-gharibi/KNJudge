<div align="center">
<img src="../docs/media/brand/logo.svg" alt="" width="56" height="56">
</div>

# Infrastructure

Four ways to run KNJudge, in increasing order of how much you are asking of it.

| Path | For | Start here |
| ---- | --- | ---------- |
| [`docker/compose.yaml`](docker/compose.yaml) | One machine, everything included | `docker compose -f infra/docker/compose.yaml up --build` |
| [`k8s/`](k8s) | A cluster | `kubectl apply -k infra/k8s/base` |
| [`opentofu/`](opentofu) | A cluster, declared | `tofu plan -var-file=production.tfvars` |
| [`ansible/`](ansible) | Plain virtual machines | `ansible-playbook -i inventory.ini site.yml` |

---

## The shape of a deployment

Each target has its own picture, generated from the same script as every other
diagram in the repository (`npm run diagrams`) and drawn from the manifests in
this directory rather than from memory:

<div align="center">
<img src="../docs/media/diagrams/12-kubernetes.png" alt="The Kubernetes deployment: ingress to service to a two-replica API with config and secrets, Redis dispatch to autoscaled workers whose only egress is the API, and a reaper CronJob" width="72%">
</div>

<table>
<tr>
<td width="50%"><img src="../docs/media/diagrams/14-compose.png" alt="Docker Compose: three networks — frontend holds the API, backend holds Mongo and Redis, judges holds the workers with no route to the database"><br><sub><b>Compose</b> — one machine, three networks; the judges network has no route to the database.</sub></td>
<td width="50%"><img src="../docs/media/diagrams/13-ansible.png" alt="Ansible: a pre-flight secret assertion, then idempotent roles provisioning API hosts and worker hosts as systemd services"><br><sub><b>Ansible</b> — two host groups, systemd units, and a pre-flight that fails before touching a host.</sub></td>
</tr>
</table>


<div align="center">
<img src="../docs/media/diagrams/05-deployment.png" alt="Deployment topology: an ingress on the reachable network, the API and its data on an internal one, and judge workers on an internal network with no egress" width="80%">
</div>

Two properties are worth stating plainly, because every manifest here exists to
preserve one of them.

**The API cannot execute student code.** Not "does not" — cannot. Its image
carries no test runners and no browser, and `npm run verify` walks the API's
require graph and fails if it can reach `server/worker/` at all.

**A worker is assumed to be compromised.** It holds no database credentials,
runs as an unprivileged user on a read-only filesystem with all capabilities
dropped, and — the control that actually matters — a NetworkPolicy that permits
egress to DNS and the API and nothing else. A submission that opens a socket
reaches nothing.

---

## The broker

Job dispatch has two drivers, chosen by `JUDGE_BROKER_URL`:

- **Unset** — workers poll MongoDB. `findOneAndUpdate` is atomic, so claims are
  correct with no extra infrastructure; the cost is up to one poll interval of
  latency before a submission is picked up.
- **Set** — Redis Streams with a consumer group. Workers block on
  `XREADGROUP`, so they are woken the moment work arrives, and idle workers
  stop generating query load.

**MongoDB stays the record either way.** Redis carries job *ids*, never
submission content. If the broker is lost, no submission is lost: the jobs are
still queued in Mongo, the reaper requeues anything in flight, and dispatch
falls back to polling automatically rather than refusing to start.

That is also why the Redis pod has persistence switched off and lives on an
`emptyDir` — there is nothing in it worth keeping. The one Redis setting that
does matter is `maxmemory-policy noeviction`: under the default policy Redis
would silently evict stream entries when memory filled, which looks exactly
like jobs vanishing.

---

## Before going to production

1. **Generate real secrets.** The server refuses to start in production without
   `JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET`, and refuses anything under 32
   characters. `openssl rand -hex 48`, each one separately.
2. **Pin image tags.** The OpenTofu variables reject `:latest` outright.
3. **Move Terraform state somewhere encrypted.** It holds the generated signing
   keys in plain text — see the note in `opentofu/backend.tf`.
4. **Check your CNI enforces NetworkPolicy.** On a CNI that ignores them,
   `networkpolicy.yaml` is decoration and the worker isolation is not real.
   Calico, Cilium and most managed clusters enforce them; the default kindnet
   does not.
5. **Point the reaper somewhere.** The CronJob requeues jobs whose worker died.
   Without it a killed worker leaves a student watching "grading…" indefinitely.

---

## Scaling

The queue is what makes this simple: the API is unchanged whether there is one
worker or forty.

```bash
docker compose -f infra/docker/compose.yaml up --scale worker=6
kubectl -n knjudge scale deploy/knjudge-worker --replicas=8
```

The HorizontalPodAutoscaler scales on CPU and, if you export
`knjudge_judge_queue_depth` through a metrics adapter, on queue depth — which
is the better signal, because CPU only rises *after* the backlog has formed.

Scale-down is deliberately slow (a five-minute stabilisation window): a worker
killed mid-job costs a re-run, and a student waiting.
