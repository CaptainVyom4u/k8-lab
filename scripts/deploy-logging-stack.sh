#!/usr/bin/env bash
set -euo pipefail

CLUSTER_NAME="${CLUSTER_NAME:-monitoring-lab}"
CONTEXT="kind-${CLUSTER_NAME}"
PROJECT_ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
VALUES_DIR="$PROJECT_ROOT/platform/logging/helm"
ENV_FILE="$PROJECT_ROOT/.env"

OPENSEARCH_CHART_VERSION="3.11.0"
DASHBOARDS_CHART_VERSION="3.10.0"
FLUENT_BIT_CHART_VERSION="0.59.1"

fail() {
  echo "[logging] ERROR: $*" >&2
  exit 1
}

for cmd in helm kubectl kind python3 openssl; do
  command -v "$cmd" >/dev/null 2>&1 || fail "$cmd is required but was not found."
done
[[ -f "$ENV_FILE" ]] || fail ".env not found at $ENV_FILE."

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

echo "[logging] Creating or updating OpenSearch credentials Secret"
python3 - "$ENV_FILE" "$CONTEXT" <<'PY'
import base64
import json
from pathlib import Path
import re
import secrets
import stat
import subprocess
import sys

env_file = Path(sys.argv[1])
context = sys.argv[2]
if stat.S_IMODE(env_file.stat().st_mode) & 0o077:
    raise SystemExit(".env must be private; run chmod 600 .env.")

found = []
for line in env_file.read_bytes().splitlines():
    if not line or line.lstrip().startswith(b"#"):
        continue
    key, separator, value = line.partition(b"=")
    if separator and key == b"OPENSEARCH_INITIAL_ADMIN_PASSWORD":
        found.append(value)

if len(found) != 1:
    raise SystemExit(".env must contain exactly one OPENSEARCH_INITIAL_ADMIN_PASSWORD entry.")

password = found[0]
if (
    len(password) >= 2
    and password[:1] == password[-1:]
    and password[:1] in (b"'", b'"')
):
    password = password[1:-1]
if (
    len(password) < 8
    or not re.search(rb"[a-z]", password)
    or not re.search(rb"[A-Z]", password)
    or not re.search(rb"[0-9]", password)
    or not re.search(rb"[^A-Za-z0-9]", password)
):
    raise SystemExit(
        "OPENSEARCH_INITIAL_ADMIN_PASSWORD must be at least 8 characters and include "
        "lowercase, uppercase, numeric, and special characters."
    )

existing = subprocess.run(
    [
        "kubectl", "--context", context, "-n", "logging", "get",
        "secret", "opensearch-credentials", "--ignore-not-found", "-o", "json",
    ],
    check=True,
    capture_output=True,
)
existing_secret = json.loads(existing.stdout) if existing.stdout else {}
existing_data = existing_secret.get("data", {})
old_password = existing_data.get("OPENSEARCH_INITIAL_ADMIN_PASSWORD")
if old_password and base64.b64decode(old_password) != password:
    raise SystemExit(
        "The existing OpenSearch admin password differs from .env. Changing this "
        "initial password does not reset an initialized OpenSearch user."
    )

cookie = (
    base64.b64decode(existing_data["cookie"])
    if existing_data.get("cookie")
    else secrets.token_urlsafe(32).encode()
)
data = {
    "OPENSEARCH_INITIAL_ADMIN_PASSWORD": password,
    "username": b"admin",
    "password": password,
    "cookie": cookie,
}
secret = {
    "apiVersion": "v1",
    "kind": "Secret",
    "metadata": {
        "name": "opensearch-credentials",
        "namespace": "logging",
    },
    "type": "Opaque",
    "data": {
        key: base64.b64encode(value).decode("ascii")
        for key, value in data.items()
    },
}
subprocess.run(
    ["kubectl", "--context", context, "-n", "logging", "apply", "-f", "-"],
    input=json.dumps(secret).encode(),
    check=True,
)
PY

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
