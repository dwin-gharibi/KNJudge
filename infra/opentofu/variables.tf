variable "kubeconfig_path" {
  description = "Path to the kubeconfig used to reach the cluster."
  type        = string
  default     = "~/.kube/config"
}

variable "kube_context" {
  description = "Which kubeconfig context to use. Empty means the current one."
  type        = string
  default     = ""
}

variable "namespace" {
  description = "Namespace to deploy into."
  type        = string
  default     = "knjudge"
}

variable "mongodb_uri" {
  description = "MongoDB connection string. Use a replica set in production."
  type        = string
  sensitive   = true

  validation {
    # Caught here rather than by a pod that crash-loops with a connection error.
    condition     = can(regex("^mongodb(\\+srv)?://", var.mongodb_uri))
    error_message = "The URI must start with mongodb:// or mongodb+srv://."
  }
}

variable "api_image" {
  description = "The API image, including its tag."
  type        = string
  default     = "ghcr.io/knjudge/api:latest"

  validation {
    # A moving tag makes a rollback impossible and a rollout unreproducible:
    # two replicas started an hour apart can be running different code.
    condition     = !endswith(var.api_image, ":latest")
    error_message = "Pin the API image to a real tag or digest, not :latest."
  }
}

variable "worker_image" {
  description = "The judge worker image, including its tag."
  type        = string
  default     = "ghcr.io/knjudge/worker:latest"

  validation {
    condition     = !endswith(var.worker_image, ":latest")
    error_message = "Pin the worker image to a real tag or digest, not :latest."
  }
}

variable "api_replicas" {
  description = "How many API pods to run."
  type        = number
  default     = 2

  validation {
    condition     = var.api_replicas >= 2
    error_message = "Run at least two, or a node drain is an outage."
  }
}

variable "worker_replicas" {
  description = "Baseline judge worker count. The HPA scales above this."
  type        = number
  default     = 2
}

variable "worker_judges" {
  description = "Which judges the workers advertise."
  type        = list(string)
  default     = ["jest", "cypress", "command"]
}

variable "worker_concurrency" {
  description = "Concurrent jobs per worker."
  type        = number
  default     = 2
}

variable "max_upload_bytes" {
  description = "Ceiling for a single uploaded archive."
  type        = number
  default     = 8388608
}

variable "log_level" {
  description = "silent | error | warn | info | debug"
  type        = string
  default     = "info"

  validation {
    condition     = contains(["silent", "error", "warn", "info", "debug"], var.log_level)
    error_message = "Not a recognised log level."
  }
}

variable "hostname" {
  description = "Public hostname for the ingress."
  type        = string
  default     = "knjudge.example.ir"
}
