#!/usr/bin/env sh
set -eu

# ---------------------------------------------------------------------------
# Provision a running KNJudge instance.
#
# One entry point for every way the app runs: bare Node, Docker Compose, or a
# Kubernetes deployment. It applies pending migrations first, then fills the
# database with the exercise catalogue, a cohort and a submission history.
#
#   ./scripts/provision.sh                       against the local .env
#   ./scripts/provision.sh --reset               drop everything first
#   ./scripts/provision.sh --scale faculty       120 students instead of 32
#   TARGET=compose ./scripts/provision.sh        inside the compose api container
#   TARGET=k8s ./scripts/provision.sh            inside the first api pod
#
# Safe to re-run: provisioning is idempotent on exercise slug and account email,
# and migrations are recorded so they apply exactly once.
# ---------------------------------------------------------------------------

TARGET="${TARGET:-local}"
NAMESPACE="${NAMESPACE:-knjudge}"
COMPOSE_FILE="${COMPOSE_FILE:-infra/docker/compose.yaml}"
SCALE="${SCALE:-lab}"
RESET=""
EXTRA=""

while [ $# -gt 0 ]; do
  case "$1" in
    --reset)  RESET="--reset" ;;
    --scale)  shift; SCALE="$1" ;;
    --scale=*) SCALE="${1#--scale=}" ;;
    --admin)  shift; EXTRA="$EXTRA --admin=$1" ;;
    --admin=*) EXTRA="$EXTRA $1" ;;
    -h|--help)
      sed -n '3,20p' "$0" | sed 's/^# \{0,1\}//'
      exit 0
      ;;
    *) printf 'unknown option: %s\n' "$1" >&2; exit 2 ;;
  esac
  shift
done

say() { printf '\033[1m==>\033[0m %s\n' "$1"; }

if [ -n "$RESET" ] && [ "${ASSUME_YES:-no}" != "yes" ]; then
  printf '%s\n' "--reset drops every collection in the target database."
  printf '%s' 'Type "reset" to continue: '
  read -r answer
  [ "$answer" = "reset" ] || { echo 'Cancelled.'; exit 1; }
fi

case "$TARGET" in
  local)
    say "migrating (local)"
    node server/scripts/migrate.js
    say "provisioning (local, scale=$SCALE)"
    node server/scripts/provision.js --scale="$SCALE" $RESET $EXTRA
    ;;

  compose)
    say "migrating (compose)"
    docker compose -f "$COMPOSE_FILE" exec -T api node server/scripts/migrate.js
    say "provisioning (compose, scale=$SCALE)"
    docker compose -f "$COMPOSE_FILE" exec -T api \
      node server/scripts/provision.js --scale="$SCALE" $RESET $EXTRA
    say "credentials are inside the api container:"
    echo "  docker compose -f $COMPOSE_FILE exec api cat .provisioned-accounts.txt"
    ;;

  k8s)
    pod="$(kubectl -n "$NAMESPACE" get pods -l app=knjudge-api -o jsonpath='{.items[0].metadata.name}')"
    [ -n "$pod" ] || { echo "no api pod found in namespace $NAMESPACE" >&2; exit 1; }

    say "migrating (k8s, pod $pod)"
    kubectl -n "$NAMESPACE" exec "$pod" -- node server/scripts/migrate.js
    say "provisioning (k8s, scale=$SCALE)"
    kubectl -n "$NAMESPACE" exec "$pod" -- \
      node server/scripts/provision.js --scale="$SCALE" $RESET $EXTRA
    say "credentials are inside the pod:"
    echo "  kubectl -n $NAMESPACE exec $pod -- cat .provisioned-accounts.txt"
    ;;

  *)
    echo "unknown TARGET \"$TARGET\" — use local, compose or k8s" >&2
    exit 2
    ;;
esac

say "done"
