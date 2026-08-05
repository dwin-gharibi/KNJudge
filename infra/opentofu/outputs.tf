output "namespace" {
  description = "The namespace the secrets were written into (created by kustomize)."
  value       = var.namespace
}

output "url" {
  description = "Where the platform will answer once DNS points at the ingress."
  value       = "https://${var.hostname}"
}

output "worker_token" {
  description = <<-EOT
    The shared judge token. Needed only to run a worker outside the cluster —
    on a GPU box, or a machine with a browser the cluster nodes lack.

    Marked sensitive, so read it deliberately:
      tofu output -raw worker_token
  EOT
  value       = random_password.worker_token.result
  sensitive   = true
}

output "next_steps" {
  description = "What is left to do by hand."
  value       = <<-EOT
    Order matters: kustomize owns the namespace, config and workloads; tofu
    owns only the secrets. Apply the manifests first — the pods will pend until
    tofu writes the secrets they mount, then start on their own.

    1. Apply the namespace, config and workloads:
         kubectl apply -k infra/k8s/base

    2. Write the secrets (this apply):
         tofu apply -var-file=production.tfvars

    3. Point ${var.hostname} at the ingress controller's address.

    4. Create the first administrator by setting BOOTSTRAP_ADMIN_EMAIL and
       registering with that address. (The demo seed is refused in production;
       it exists for local development, not for a real instance.)

    5. Confirm the judge fleet registered:
         kubectl -n ${var.namespace} logs -l app.kubernetes.io/component=worker
       and check /api/judge/status reports a non-zero capacity.
  EOT
}
