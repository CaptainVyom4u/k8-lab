#!/bin/bash
set -e
CLUSTER_NAME="monitoring-lab"
PROJECT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
CONFIG_FILE="$PROJECT_ROOT/environments/kind/cluster.yaml"

echo "======================================="
echo "Creating Kind Cluster: $CLUSTER_NAME"
echo "======================================="
if ! command -v kind &> /dev/null
then
    echo "kind could not be found. Please install kind first."
    exit 1
fi

if [ ! -f "$CONFIG_FILE" ]; then
    echo "Configuration file $CONFIG_FILE not found!"
    exit 1
fi

if kind get clusters | grep -q "^$CLUSTER_NAME$"; then
    echo "Cluster $CLUSTER_NAME already exists. Deleting it first."
    kind delete cluster --name "$CLUSTER_NAME"
fi

echo "Creating cluster $CLUSTER_NAME using config file $CONFIG_FILE..."
kind create cluster --name "$CLUSTER_NAME" --config "$CONFIG_FILE" --wait 5m

echo "======================================="
echo "Cluster $CLUSTER_NAME created successfully."
echo "======================================="

# Verify nodes
kubectl --context "kind-$CLUSTER_NAME" get nodes