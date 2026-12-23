#!/usr/bin/env bash
set -euo pipefail

CLUSTER_NAME="${CLUSTER_NAME:-monitoring-lab}"
CONTEXT="kind-${CLUSTER_NAME}"
LAB_ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
DASHBOARD_FILE="$LAB_ROOT/platform/logging/grafana/opensearch.json"

fail() {
  echo "[opensearch-dashboard] ERROR: $*" >&2
  exit 1
}

command -v kubectl >/dev/null 2>&1 || fail "kubectl is required but was not found."
[[ -f "$DASHBOARD_FILE" ]] || fail "Dashboard JSON not found. Run node platform/logging/grafana/build-dashboard.mjs first."

kubectl --context "$CONTEXT" -n monitoring get service monitoring-stack-grafana >/dev/null ||
  fail "Grafana service was not found in namespace monitoring."
kubectl --context "$CONTEXT" -n logging get servicemonitor opensearch-cluster-master-service-monitor >/dev/null ||
  fail "OpenSearch ServiceMonitor was not found in namespace logging."

echo "[opensearch-dashboard] Provisioning Grafana dashboard"
kubectl --context "$CONTEXT" create configmap opensearch-dashboard \
  --namespace monitoring \
  --from-file=opensearch.json="$DASHBOARD_FILE" \
  --dry-run=client -o yaml |
  kubectl --context "$CONTEXT" apply -f -
kubectl --context "$CONTEXT" -n monitoring label configmap opensearch-dashboard \
  grafana_dashboard=1 --overwrite

echo "[opensearch-dashboard] Done. Open Grafana → Dashboards → OpenSearch Overview."
