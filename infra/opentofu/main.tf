# ---------------------------------------------------------------------------
# KNJudge on Kubernetes, as infrastructure-as-code.
#
#   tofu init && tofu plan -var-file=production.tfvars
#
# This provisions exactly one thing: the **secrets**, generated here so a
# working deployment never needs a human to paste one into a shell (which is
# where secrets end up in shell history and, worse, in git). Everything
# declarative — the namespace, the ConfigMap, the workloads — belongs to the
# Kubernetes manifests in `../k8s`, applied with kustomize. Splitting ownership
# this way is deliberate: the previous version had tofu *and* kustomize both
# create the namespace and the ConfigMap, so `tofu apply` and `kubectl apply -k`
# each reverted the other's copy and drifted forever. One object, one owner.
#
# It also does *not* provision the cluster itself or the database — those belong
# to whoever owns the account, and a module that creates a managed Kubernetes
# cluster as a side effect of deploying an application is how people end up with
# three of them.
#
# Written for OpenTofu; it is Terraform-compatible and runs unchanged there.
# ---------------------------------------------------------------------------

terraform {
  required_version = ">= 1.6"

  required_providers {
    kubernetes = {
      source  = "hashicorp/kubernetes"
      version = "~> 2.30"
    }
    random = {
      source  = "hashicorp/random"
      version = "~> 3.6"
    }
  }
}

provider "kubernetes" {
  config_path    = var.kubeconfig_path
  config_context = var.kube_context
}

# ---------------------------------------------------------------------------
# Secrets
#
# Generated here rather than passed in, so a working deployment never requires
# a human to paste a secret into a shell — which is where secrets end up in
# shell history. They live in the state file, so the state must be stored
# encrypted and remotely; see backend.tf.
# ---------------------------------------------------------------------------

resource "random_password" "jwt_access" {
  length  = 64
  special = false
}

resource "random_password" "jwt_refresh" {
  length  = 64
  special = false
}

resource "random_password" "worker_token" {
  length  = 48
  special = false
}

# The namespace is created by kustomize (`../k8s/base/namespace.yaml`), which
# also stamps the pod-security enforce label. Tofu writes its secrets into that
# namespace by name; apply kustomize first (pods pend until the secret exists,
# then start) — see outputs.tf.

resource "kubernetes_secret_v1" "api" {
  metadata {
    name      = "knjudge-secrets"
    namespace = var.namespace
  }

  data = {
    JWT_ACCESS_SECRET  = random_password.jwt_access.result
    JWT_REFRESH_SECRET = random_password.jwt_refresh.result
    JUDGE_WORKER_TOKEN = random_password.worker_token.result
    MONGODB_URI        = var.mongodb_uri
  }

  type = "Opaque"
}

# The worker gets its own secret holding exactly one value.
#
# Sharing the API's secret would hand every submission the JWT signing keys and
# the database URI — the entire threat model inverted for the sake of one fewer
# resource.
resource "kubernetes_secret_v1" "worker" {
  metadata {
    name      = "knjudge-worker-secrets"
    namespace = var.namespace
  }

  data = {
    JUDGE_WORKER_TOKEN = random_password.worker_token.result
  }

  type = "Opaque"
}

# The ConfigMap is owned by kustomize (`../k8s/base/configmap.yaml`), not by
# tofu — see the header. Its one namespace-specific value, the Redis broker URL,
# is a static in-cluster DNS name there.
