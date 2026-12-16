#!/usr/bin/env bash
set -euo pipefail

CLUSTER_NAME="${CLUSTER_NAME:-monitoring-lab}"
CONTEXT="kind-${CLUSTER_NAME}"
LAB_ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
NAMESPACE="${PULSECART_NAMESPACE:-pulsecart}"
RELEASE_NAME="${PULSECART_RELEASE:-pulsecart}"
MONITORING_RELEASE="${MONITORING_RELEASE:-monitoring-stack}"
IMAGE_NAME="${PULSECART_IMAGE:-pulsecart}"
APP_ROOT="${PULSECART_ROOT:-$LAB_ROOT/apps/pulsecart}"

fail() {
  echo "[pulsecart] ERROR: $*" >&2
  exit 1
}

for cmd in docker helm kubectl kind; do
  command -v "$cmd" >/dev/null 2>&1 || fail "$cmd is required but was not found."
done

[[ -f "$APP_ROOT/Dockerfile" ]] || fail "PulseCart Dockerfile not found under $APP_ROOT. Set PULSECART_ROOT to the app directory."
[[ -f "$APP_ROOT/helm/pulsecart/Chart.yaml" ]] || fail "Helm chart not found under $APP_ROOT/helm/pulsecart."

IMAGE_TAG="${IMAGE_TAG:-$(awk -F '"' '/^appVersion:/ { print $2; exit }' "$APP_ROOT/helm/pulsecart/Chart.yaml")}"
[[ -n "$IMAGE_TAG" ]] || fail "Could not determine image tag from package.json; set IMAGE_TAG."

if ! kind get clusters | grep -Fxq "$CLUSTER_NAME"; then
  fail "Kind cluster '$CLUSTER_NAME' was not found. Create it before deploying PulseCart."
fi

kubectl --context "$CONTEXT" get nodes >/dev/null ||
  fail "Could not access Kubernetes context '$CONTEXT'."
helm --kube-context "$CONTEXT" status "$MONITORING_RELEASE" -n monitoring >/dev/null 2>&1 ||
  fail "Monitoring release '$MONITORING_RELEASE' is not installed in namespace monitoring. Run scripts/install-monitoring.sh first."
kubectl --context "$CONTEXT" get crd servicemonitors.monitoring.coreos.com >/dev/null 2>&1 ||
  fail "ServiceMonitor CRD is missing. Install kube-prometheus-stack before PulseCart."
kubectl --context "$CONTEXT" get crd prometheusrules.monitoring.coreos.com >/dev/null 2>&1 ||
  fail "PrometheusRule CRD is missing. Install kube-prometheus-stack before PulseCart."

echo "[pulsecart] Building ${IMAGE_NAME}:${IMAGE_TAG} from $APP_ROOT"
docker build -t "${IMAGE_NAME}:${IMAGE_TAG}" "$APP_ROOT"

echo "[pulsecart] Loading image into Kind cluster $CLUSTER_NAME"
kind load docker-image "${IMAGE_NAME}:${IMAGE_TAG}" --name "$CLUSTER_NAME"

echo "[pulsecart] Installing Helm release $RELEASE_NAME in namespace $NAMESPACE"
helm upgrade --install "$RELEASE_NAME" "$APP_ROOT/helm/pulsecart" \
  --kube-context "$CONTEXT" \
  --namespace "$NAMESPACE" \
  --create-namespace \
  --set-string "image.repository=${IMAGE_NAME}" \
  --set-string "image.tag=${IMAGE_TAG}" \
  --set-string "serviceMonitor.additionalLabels.release=${MONITORING_RELEASE}" \
  --set-string "prometheusRule.additionalLabels.release=${MONITORING_RELEASE}" \
  --wait \
  --timeout 5m

echo "[pulsecart] Provisioning Grafana dashboard"
kubectl create configmap pulsecart-dashboard \
  --namespace monitoring \
  --from-file=pulsecart.json="$APP_ROOT/monitoring/grafana/dashboards/pulsecart.json" \
  --dry-run=client -o yaml |
  kubectl --context "$CONTEXT" apply -f -
kubectl --context "$CONTEXT" -n monitoring label configmap pulsecart-dashboard \
  grafana_dashboard=1 --overwrite

kubectl --context "$CONTEXT" -n "$NAMESPACE" get pods,svc,servicemonitors,prometheusrules
echo "[pulsecart] Deployment complete. Check up{job=\"pulsecart\"} = 1 and PulseCart alerts in Prometheus."
