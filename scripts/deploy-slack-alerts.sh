#!/usr/bin/env bash
set -euo pipefail

CONTEXT="kind-${CLUSTER_NAME:-monitoring-lab}"
LAB_ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_FILE="$LAB_ROOT/.env"

grep -q '^SLACK_WEBHOOK_URL=' "$ENV_FILE" || {
  echo "[slack-alerts] ERROR: SLACK_WEBHOOK_URL is missing from .env." >&2
  exit 1
}

kubectl --context "$CONTEXT" -n pulsecart create secret generic \
  pulsecart-notification-secrets \
  --from-env-file=<(grep '^SLACK_WEBHOOK_URL=' "$ENV_FILE") \
  --dry-run=client -o yaml |
  kubectl --context "$CONTEXT" apply -f -

kubectl --context "$CONTEXT" apply \
  -f "$LAB_ROOT/platform/observability/alertmanager/AlertmanagerConfig.yaml"
