#!/usr/bin/env bash
set -euo pipefail

CLUSTER_NAME="${CLUSTER_NAME:-monitoring-lab}"
CONTEXT="kind-${CLUSTER_NAME}"
LAB_ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
APP_NAMESPACE="${PULSECART_NAMESPACE:-pulsecart}"
APP_RELEASE="${PULSECART_RELEASE:-pulsecart}"
MONITORING_RELEASE="${MONITORING_RELEASE:-monitoring-stack}"
OBSERVABILITY_RELEASE="${PULSECART_MONITORING_RELEASE:-pulsecart-monitoring}"
CHART_DIR="$LAB_ROOT/platform/observability/helm/pulsecart-monitoring"
DASHBOARD_FILE="$LAB_ROOT/apps/pulsecart/monitoring/grafana/dashboards/pulsecart.json"

fail() {
  echo "[pulsecart-monitoring] ERROR: $*" >&2
  exit 1
}

for cmd in helm kubectl kind; do
  command -v "$cmd" >/dev/null 2>&1 || fail "$cmd is required but was not found."
done

if ! kind get clusters | grep -Fxq "$CLUSTER_NAME"; then
  fail "Kind cluster '$CLUSTER_NAME' was not found. Create it before installing PulseCart monitoring."
fi

kubectl --context "$CONTEXT" get nodes >/dev/null ||
  fail "Could not access Kubernetes context '$CONTEXT'."
helm --kube-context "$CONTEXT" status "$MONITORING_RELEASE" -n monitoring >/dev/null 2>&1 ||
  fail "Monitoring release '$MONITORING_RELEASE' is not installed in namespace monitoring. Run scripts/install-monitoring.sh first."
helm --kube-context "$CONTEXT" status "$APP_RELEASE" -n "$APP_NAMESPACE" >/dev/null 2>&1 ||
  fail "PulseCart release '$APP_RELEASE' is not installed in namespace '$APP_NAMESPACE'. Run scripts/deploy-pulsecart.sh first."
kubectl --context "$CONTEXT" get crd servicemonitors.monitoring.coreos.com >/dev/null 2>&1 ||
  fail "ServiceMonitor CRD is missing. Install kube-prometheus-stack first."
kubectl --context "$CONTEXT" get crd prometheusrules.monitoring.coreos.com >/dev/null 2>&1 ||
  fail "PrometheusRule CRD is missing. Install kube-prometheus-stack first."
[[ -f "$CHART_DIR/Chart.yaml" ]] || fail "PulseCart monitoring chart not found under $CHART_DIR."
[[ -f "$DASHBOARD_FILE" ]] || fail "PulseCart Grafana dashboard not found at $DASHBOARD_FILE."

echo "[pulsecart-monitoring] Installing ServiceMonitor and PrometheusRule"
helm upgrade --install "$OBSERVABILITY_RELEASE" "$CHART_DIR" \
  --kube-context "$CONTEXT" \
  --namespace "$APP_NAMESPACE" \
  --set-string "app.release=${APP_RELEASE}" \
  --set-string "monitoring.release=${MONITORING_RELEASE}" \
  --wait \
  --timeout 5m

echo "[pulsecart-monitoring] Provisioning Grafana dashboard"
kubectl --context "$CONTEXT" create configmap pulsecart-dashboard \
  --namespace monitoring \
  --from-file=pulsecart.json="$DASHBOARD_FILE" \
  --dry-run=client -o yaml |
  kubectl --context "$CONTEXT" apply -f -
kubectl --context "$CONTEXT" -n monitoring label configmap pulsecart-dashboard \
  grafana_dashboard=1 --overwrite

kubectl --context "$CONTEXT" -n "$APP_NAMESPACE" get servicemonitors,prometheusrules
echo "[pulsecart-monitoring] Done. Check up{job=\"pulsecart\"} = 1 and PulseCart alerts in Prometheus."
