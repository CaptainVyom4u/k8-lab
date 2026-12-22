#!/usr/bin/env bash
set -euo pipefail

CLUSTER_NAME="${CLUSTER_NAME:-monitoring-lab}"
CONTEXT="kind-${CLUSTER_NAME}"
PROJECT_ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
VALUES_DIR="$PROJECT_ROOT/platform/logging/helm"

OPENSEARCH_CHART_VERSION="3.11.0"
DASHBOARDS_CHART_VERSION="3.10.0"
FLUENT_BIT_CHART_VERSION="0.59.1"

fail() {
  echo "[logging] ERROR: $*" >&2
  exit 1
}

for cmd in helm kubectl kind; do
  command -v "$cmd" >/dev/null 2>&1 || fail "$cmd is required but was not found."
done

kind get clusters | grep -Fxq "$CLUSTER_NAME" ||
  fail "Kind cluster '$CLUSTER_NAME' was not found. Create it with environments/kind/cluster.yaml first."
kubectl --context "$CONTEXT" get nodes >/dev/null ||
  fail "Could not access Kubernetes context '$CONTEXT'."
LOGGING_NODES="$(kubectl --context "$CONTEXT" get nodes -l workload=logging -o name)"
[[ -n "$LOGGING_NODES" ]] ||
  fail "No node has workload=logging. Recreate the Kind cluster with the updated configuration first."

helm repo add opensearch https://opensearch-project.github.io/helm-charts --force-update
helm repo add fluent https://fluent.github.io/helm-charts --force-update
helm repo update

kubectl --context "$CONTEXT" create namespace logging --dry-run=client -o yaml |
  kubectl --context "$CONTEXT" apply -f -

echo "[logging] Installing single-node OpenSearch"
helm upgrade --install opensearch opensearch/opensearch \
  --kube-context "$CONTEXT" \
  --namespace logging \
  --version "$OPENSEARCH_CHART_VERSION" \
  --values "$VALUES_DIR/opensearch-values.yaml" \
  --wait \
  --timeout 15m

echo "[logging] Installing OpenSearch Dashboards"
helm upgrade --install opensearch-dashboards opensearch/opensearch-dashboards \
  --kube-context "$CONTEXT" \
  --namespace logging \
  --version "$DASHBOARDS_CHART_VERSION" \
  --values "$VALUES_DIR/opensearch-dashboards-values.yaml" \
  --wait \
  --timeout 10m

echo "[logging] Installing Fluent Bit on all nodes"
helm upgrade --install fluent-bit fluent/fluent-bit \
  --kube-context "$CONTEXT" \
  --namespace logging \
  --version "$FLUENT_BIT_CHART_VERSION" \
  --values "$VALUES_DIR/fluent-bit-values.yaml" \
  --wait \
  --timeout 10m

kubectl --context "$CONTEXT" -n logging get pods -o wide
echo "[logging] Done. Port-forward svc/opensearch-dashboards 5601:5601 to open the UI."
