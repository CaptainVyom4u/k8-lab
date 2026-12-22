#!/usr/bin/env bash
set -euo pipefail

CONTEXT="kind-${CLUSTER_NAME:-monitoring-lab}"
LAB_ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"

kubectl --context "$CONTEXT" -n pulsecart create secret generic \
  pulsecart-notification-secrets \
  --from-file=slack-webhook-url=<(tr -d '\r\n' < "$LAB_ROOT/.env") \
  --dry-run=client -o yaml |
  kubectl --context "$CONTEXT" apply -f -

kubectl --context "$CONTEXT" apply \
  -f "$LAB_ROOT/platform/observability/alertmanager/AlertmanagerConfig.yaml"
