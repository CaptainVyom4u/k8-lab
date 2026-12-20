#!/bin/bash
set -e
PROJECT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
CLUSTER_NAME="monitoring-lab"
NAMESPACE="monitoring"
RELEASE_NAME="monitoring-stack"

CHART="prometheus-community/kube-prometheus-stack"
CHART_VERSION="96.2.1"
VALUES_FILE="$PROJECT_ROOT/platform/observability/helm/monitoring-values.yaml"

echo "======================================="
echo "Installing Monitoring Stack in Cluster: $CLUSTER_NAME"
echo "======================================="  

for cmd in kubectl helm kind; do
    if ! command -v $cmd &> /dev/null; then
        echo "$cmd could not be found. Please install $cmd first."
        exit 1
    fi
done

if ! kind get clusters | grep -q "^$CLUSTER_NAME$"; then
    echo "Cluster $CLUSTER_NAME not found. Please create the cluster first."
    exit 1
fi

CONTEXT="kind-$CLUSTER_NAME"

if [[ ! -f "$VALUES_FILE" ]]; then
    echo "Values file $VALUES_FILE not found!"
    exit 1
fi

echo "using context: $CONTEXT"

kubectl config use-context "$CONTEXT"

echo "adding prometheus-community repo to helm..."
helm repo add prometheus-community https://prometheus-community.github.io/helm-charts --force-update

helm repo update
kubectl create namespace "$NAMESPACE" --dry-run=client -o yaml | kubectl apply -f -

echo "installing monitoring stack..."

helm upgrade --install "$RELEASE_NAME" "$CHART" \
    --namespace "$NAMESPACE" \
    --version "$CHART_VERSION" \
    -f "$VALUES_FILE" \
    --wait \
    --timeout 15m

echo "======================================="    
echo "Monitoring stack installed successfully in cluster $CLUSTER_NAME."
echo "======================================="

echo ""
echo "hem release list:"
helm list -n "$NAMESPACE"

echo ""
echo "monitoring stack pods:"
kubectl get pods -n "$NAMESPACE"
