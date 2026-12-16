# PulseCart

PulseCart is an instrumented demo storefront for learning Prometheus and Grafana. It includes a storefront UI, synthetic traffic, order and payment metrics, and fault-injection controls. Its `/metrics` endpoint exposes HTTP, business, Node.js, and process metrics.

## Run with Docker Compose

From the repository root:

```bash
cd apps/pulsecart
docker compose up -d --build
```

Open the storefront at <http://localhost:8080>, Prometheus at
<http://localhost:9091>, and Grafana at <http://localhost:3001>.

## Deploy to the local Kind cluster with Helm

Prerequisites: Docker, Kind, kubectl, Helm, and the `monitoring-lab` cluster
with the `monitoring-stack` release installed. From the repository root:

```bash
./scripts/deploy-pulsecart.sh
```

The script builds the app image, loads it into Kind, installs or upgrades the
PulseCart Helm release, and provisions its Grafana dashboard and Prometheus
alert rules. Confirm the deployment with:

```bash
kubectl --context kind-monitoring-lab -n pulsecart \
  get pods,svc,servicemonitors,prometheusrules
```

See the [repository README](../../README.md) for cluster setup, the full
metrics/API reference, demo walkthrough, Prometheus/Grafana queries, and
troubleshooting.
