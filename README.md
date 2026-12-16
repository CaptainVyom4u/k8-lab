# k8-lab — Kubernetes Observability Lab

A hands-on Kubernetes monitoring and observability lab built entirely on a local laptop.
No cloud account needed — everything runs inside a multi-node [Kind](https://kind.sigs.k8s.io/) cluster.

---

## Overview

This project is a structured learning lab for building a production-style observability stack on Kubernetes.
It covers cluster provisioning, Helm-based deployments, metrics collection, dashboarding, and alerting —
all the components you would operate in a real SRE environment.

```
┌───────────────────────────────────────────────────────────┐
│                    monitoring-lab (Kind)                   │
│                                                           │
│  ┌─────────────┐   ┌─────────────┐   ┌────────────────┐  │
│  │ control-    │   │  worker-1   │   │   worker-2     │  │
│  │  plane      │   │             │   │                │  │
│  └─────────────┘   └──────┬──────┘   └───────┬────────┘  │
│                           │                  │            │
│          ┌────────────────┴──────────────────┘            │
│          │         Observability Stack                     │
│          │                                                 │
│   ┌──────┴──────┐  ┌──────────┐  ┌──────────────────┐    │
│   │ Prometheus  │  │ Grafana  │  │  Alertmanager    │    │
│   └──────┬──────┘  └──────────┘  └──────────────────┘    │
│          │ scrapes                                        │
│   ┌──────┴──────────────────┐                            │
│   │  Node Exporter          │  ← DaemonSet (1 per node)  │
│   │  kube-state-metrics     │  ← Deployment (1 replica)  │
│   └─────────────────────────┘                            │
└───────────────────────────────────────────────────────────┘
```

---

## Technology Stack

| Tool | Version | Purpose |
|---|---|---|
| [Docker Desktop](https://www.docker.com/products/docker-desktop/) | Latest | Container runtime for Kind nodes |
| [Kind](https://kind.sigs.k8s.io/) | v0.24+ | Kubernetes IN Docker — local multi-node cluster |
| [kubectl](https://kubernetes.io/docs/tasks/tools/) | v1.29+ | Kubernetes CLI |
| [Helm](https://helm.sh/) | v3.x | Package manager — deploys the full stack in one command |
| [kube-prometheus-stack](https://github.com/prometheus-community/helm-charts/tree/main/charts/kube-prometheus-stack) | Latest | Umbrella chart: Prometheus + Grafana + Alertmanager |
| [Prometheus](https://prometheus.io/) | v2.x | Pull-based metrics collection and time-series storage |
| [Grafana](https://grafana.com/) | v10.x | Dashboards and visualization |
| [Alertmanager](https://prometheus.io/docs/alerting/latest/alertmanager/) | v0.x | Alert routing, grouping, and silencing |
| [Node Exporter](https://github.com/prometheus/node_exporter) | v1.x | Host-level hardware and OS metrics (DaemonSet) |
| [kube-state-metrics](https://github.com/kubernetes/kube-state-metrics) | v2.x | Kubernetes object state metrics |

---

## Prerequisites

Install the following tools before getting started:

```bash
# macOS (using Homebrew)
brew install kind kubectl helm

# Verify versions
kind version        # kind v0.24+
kubectl version --client
helm version
```

Docker Desktop must be running with at least:
- **4 CPU cores** allocated
- **8 GB memory** allocated

---

## Project Structure

```
k8-lab/
├── scripts/
│   ├── create-cluster.sh      # Create the Kind cluster
│   ├── cluster-status.sh      # Check cluster and pod health
│   └── delete-cluster.sh      # Tear down the cluster
├── kind/
│   └── cluster.yaml           # Kind cluster definition (3-node)
├── helm/
│   └── monitoring-values.yaml # kube-prometheus-stack Helm values
├── apps/
│   └── pulsecart/
│       └── helm/pulsecart/    # PulseCart Helm chart
└── README.md
```

---

## Infrastructure

### Cluster Configuration

A 3-node Kind cluster with custom pod and service subnets:

```yaml
kind: Cluster
apiVersion: kind.x-k8s.io/v1alpha4
name: monitoring-lab
networking:
  podSubnet: "10.244.0.0/16"
  serviceSubnet: "10.96.0.0/16"
nodes:
  - role: control-plane
  - role: worker
  - role: worker
```

| Node | Role |
|---|---|
| `monitoring-lab-control-plane` | API server, scheduler, etcd, controller manager |
| `monitoring-lab-worker` | Workload node — runs Prometheus, Grafana |
| `monitoring-lab-worker2` | Workload node — runs Node Exporter, KSM |

---

## Helm Configuration

The full stack is deployed using the `kube-prometheus-stack` chart.
Key configuration from `helm/values.yaml`:

```yaml
# Grafana
grafana:
  enabled: true
  adminUser: admin
  adminPassword: admin
  persistence:
    enabled: false
  resources:
    requests: { memory: 128Mi, cpu: 100m }
    limits:   { memory: 512Mi, cpu: 500m }

# Prometheus
prometheus:
  enabled: true
  prometheusSpec:
    replicas: 1
    retention: 3d
    retentionSize: "5GiB"
    resources:
      requests: { memory: 1Gi,  cpu: 500m }
      limits:   { memory: 2Gi,  cpu: 2    }

# Alertmanager
alertmanager:
  enabled: true
  alertmanagerSpec:
    replicas: 1
    resources:
      requests: { memory: 128Mi, cpu: 100m }
      limits:   { memory: 512Mi, cpu: 500m }

# Exporters
nodeExporter:
  enabled: true      # DaemonSet — 1 pod per node

kubeStateMetrics:
  enabled: true      # Deployment — talks to K8s API

prometheusOperator:
  enabled: true
```

---

## Getting Started

### 1 — Create the cluster

```bash
./scripts/create-cluster.sh
```

Spins up a 3-node Kind cluster with custom networking. Takes ~2–3 minutes.

### 2 — Deploy the observability stack

```bash
# Add the Prometheus community Helm repo
helm repo add prometheus-community https://prometheus-community.github.io/helm-charts
helm repo update

# Deploy kube-prometheus-stack
helm upgrade --install monitoring prometheus-community/kube-prometheus-stack \
  --namespace monitoring \
  --create-namespace \
  --values helm/values.yaml
```

### 3 — Verify the deployment

```bash
./scripts/cluster-status.sh

# Or manually:
kubectl get pods -n monitoring
kubectl get svc  -n monitoring
```

Expected output — all pods `Running`:
```
NAME                                        READY   STATUS    RESTARTS
alertmanager-monitoring-alertmanager-0      2/2     Running   0
monitoring-grafana-xxxx                     3/3     Running   0
monitoring-kube-state-metrics-xxxx          1/1     Running   0
monitoring-prometheus-node-exporter-xxxx    2/2     Running   0  ← per node
monitoring-prometheus-node-exporter-yyyy    2/2     Running   0  ← per node
prometheus-monitoring-prometheus-0          2/2     Running   0
```

---

## Accessing the UIs

### Prometheus

```bash
kubectl --context kind-monitoring-lab -n monitoring \
  port-forward svc/monitoring-stack-kube-prom-prometheus 9091:9090
```
Open: http://localhost:9091

Navigate to **Status → Targets** to see all scrape endpoints.

### Grafana

```bash
kubectl --context kind-monitoring-lab -n monitoring \
  port-forward svc/monitoring-stack-grafana 3001:80
```
Open: http://localhost:3001

Login with the Grafana admin credentials configured for the monitoring release.

Pre-built dashboards available under **Dashboards → Browse**:
- Kubernetes / Compute Resources / Cluster
- Kubernetes / Nodes
- Node Exporter / Nodes
- Kubernetes / Pods

### Alertmanager

```bash
kubectl --context kind-monitoring-lab -n monitoring \
  port-forward svc/monitoring-stack-kube-prom-alertmanager 9093:9093
```
Open: http://localhost:9093

---

## Key PromQL Queries

Useful queries to run in the Prometheus UI or Grafana:

```promql
# CPU usage % per node
100 - (avg by(instance)(rate(node_cpu_seconds_total{mode="idle"}[5m])) * 100)

# Memory used % per node
(1 - node_memory_MemAvailable_bytes / node_memory_MemTotal_bytes) * 100

# Disk usage % per mount point
(1 - node_filesystem_avail_bytes / node_filesystem_size_bytes) * 100

# Pods not in Running phase
kube_pod_status_phase{phase!="Running"}

# Container restarts in the last hour
increase(kube_pod_container_status_restarts_total[1h]) > 0

# Network receive rate (MB/s)
rate(node_network_receive_bytes_total[5m]) / 1024 / 1024
```

> **Tip:** Always use `rate()` on counter metrics — raw counters reset on pod restart
> and produce misleading spikes in graphs.

---

## Understanding the Components

### Node Exporter vs kube-state-metrics

| | Node Exporter | kube-state-metrics |
|---|---|---|
| **Answers** | "How is the host machine doing?" | "How are Kubernetes objects doing?" |
| **Metrics** | CPU, memory, disk, network, load | Pod phase, deployment replicas, restarts, OOMKilled |
| **Deployment** | DaemonSet — 1 pod per node | Single Deployment — talks to K8s API |
| **Example metric** | `node_memory_MemAvailable_bytes` | `kube_pod_status_phase` |

---

## Teardown

```bash
./scripts/delete-cluster.sh

# Or manually:
kind delete cluster --name monitoring-lab
```

---

## Learning Roadmap

This lab is part of a structured DevOps/SRE learning path:

- [x] **Phase 1** — Docker Desktop setup and container fundamentals
- [x] **Phase 2** — Kind cluster creation and kubectl basics
- [x] **Phase 3** — Prometheus architecture, PromQL, Node Exporter, kube-state-metrics
- [ ] **Phase 4** — Grafana dashboards built from scratch using PromQL
- [ ] **Phase 5** — Alertmanager rules (CPU, memory, pod crash-loops)
- [ ] **Phase 6** — Recording rules for pre-computed expensive queries
- [ ] **Phase 7** — Failure simulation and observability coverage validation

---

## Resources

- [Prometheus Documentation](https://prometheus.io/docs/)
- [Grafana Documentation](https://grafana.com/docs/)
- [kube-prometheus-stack Chart](https://github.com/prometheus-community/helm-charts/tree/main/charts/kube-prometheus-stack)
- [Kind Quick Start](https://kind.sigs.k8s.io/docs/user/quick-start/)
- [PromQL Cheat Sheet](https://promlabs.com/promql-cheat-sheet/)

---

## Author

**Anshul Bhardwaj**  
Senior DevOps Engineer — Cloud Observability  
[GitHub](https://github.com/CaptainVyom4u)

---

## PulseCart application guide

PulseCart is an instrumented storefront with built-in synthetic traffic and
fault injection. Deploy it to the local Kind cluster using the Helm chart
described below. The chart integrates it with the lab's Prometheus and Grafana.

### What is in the box

- **Instrumented service** — HTTP golden signals, business counters, histograms,
  gauges and Node.js/process default metrics.
- **Prometheus** — scrapes the app every 5 seconds, retains 3 days of data,
  and evaluates alert rules every 5 seconds.
- **Grafana** — Prometheus datasource and the *PulseCart · DevOps Monitoring Demo*
  dashboard are provisioned from files, so there is no manual setup.
- **Chaos controls** — switch fault modes from the UI or the API while you watch
  the metrics react. The control endpoints stay available during faults.
- **Demo traffic** — enabled by default, with a mix of product reads and order
  attempts, so panels start moving before you click anything.
- **Tests and load generator** — deterministic endpoint/metric tests and a
  zero-dependency HTTP load generator.

### Demo walkthrough

Give it about 30 seconds after startup for the first panels to populate.

1. **Open the UI and Grafana.** The UI is running built-in traffic; Grafana
   refreshes every 5 seconds. The top row shows request rate, 5xx error rate,
   p95 latency, in-flight requests, orders/min and revenue/min.
2. **Inject slow API.** Choose **Slow API** in the UI. Product and order calls
   get 250–600 ms extra latency and payments take 600–1200 ms longer. Watch
   *p95 latency*, *Latency percentiles* and *Payment duration* rise. After
   roughly a minute, `PulseCartHighLatency` moves from pending to firing at
   <http://localhost:9091/alerts>.
3. **Trigger an error storm.** Switch to **Error storm**. About 40% of product
   and order traffic returns HTTP 503. The 5xx ratio, the status-code panel and
   `PulseCartHighErrorRate` react. Clicking **Order now** in the UI shows failed
   orders in the event stream.
4. **Take payments down.** Switch to **Payment outage**. About 80% of order
   payments are declined with HTTP 502. *Orders per minute* shows failed
   `payment_declined` attempts and `PulseCartPaymentOutage` fires. The UI's
   5xx ratio is cumulative, so it will lag behind the rate-based Grafana panels.
5. **Recover and compare.** Switch back to **Nominal**. Latency and errors fall
   on the dashboard and the alerts resolve.

Timing is approximate: alert expressions use a 1-minute rate window and most
alerts have a 30-second `for` clause, so expect roughly 60–90 seconds from
injecting a fault to seeing a firing alert. Alerts are visible in Prometheus'
UI. Alertmanager handles notifications and silences; see
[Slack notifications](#slack-notifications) to configure one for PulseCart.

#### Chaos modes

| Mode | What happens | Metrics to watch | Alert |
| --- | --- | --- | --- |
| `normal` | Everything behaves normally | All green | — |
| `slow` | Storefront API calls wait an extra 250–600 ms; payment processing takes 600–1200 ms longer | `pulsecart_http_request_duration_seconds`, `pulsecart_payment_duration_seconds`, p95 quantiles | `PulseCartHighLatency` (p95 > 1s for 30s) |
| `error_storm` | ~40% of product and order requests return HTTP 503 before reaching the handler | 5xx ratio, `status_code` label, event stream errors | `PulseCartHighErrorRate` (5xx ratio > 15% for 30s) |
| `payment_outage` | ~80% of payments are declined; POST `/api/orders` returns HTTP 502 | `pulsecart_orders_failed_total{reason="payment_declined"}`, created vs failed orders, payment duration | `PulseCartPaymentOutage` (failure ratio > 20% for 30s) |

The control plane (`/api/chaos`, `/api/stats`, `/metrics` and health endpoints)
is exempt from injection, so you can always recover and the UI stays usable.

### Metrics reference

All app metrics carry the default label `app="pulsecart"`. Prometheus labels
scraped samples with `job="pulsecart"` and an `instance` identifying the pod
endpoint. `route` labels are route templates (for example `/api/orders/:id`),
never raw URLs or order IDs, to keep cardinality bounded.

| Metric | Type | Labels | Meaning |
| --- | --- | --- | --- |
| `pulsecart_http_requests_total` | Counter | `method`, `route`, `status_code` | Completed instrumented HTTP requests |
| `pulsecart_http_request_duration_seconds` | Histogram | `method`, `route`, `status_code` | Request latency (buckets 5 ms … 5 s) |
| `pulsecart_http_requests_in_flight` | Gauge | — | Instrumented requests currently being served |
| `pulsecart_orders_created_total` | Counter | — | Confirmed orders |
| `pulsecart_orders_failed_total` | Counter | `reason` (`unknown_product`, `invalid_quantity`, `payment_declined`) | Failed order attempts |
| `pulsecart_revenue_cents_total` | Counter | — | Confirmed revenue in cents |
| `pulsecart_orders_in_progress` | Gauge | — | Order requests waiting on payment |
| `pulsecart_payment_duration_seconds` | Histogram | `result` (`success`, `failure`) | Time spent in the simulated payment step |
| `pulsecart_chaos_enabled` | Gauge | `mode` (`normal`, `slow`, `error_storm`, `payment_outage`) | One-hot: `1` for the active mode, `0` otherwise |
| `pulsecart_background_traffic_enabled` | Gauge | — | `1` when built-in traffic is enabled |
| `pulsecart_build_info` | Gauge | `version` | Build info |

`/metrics` also includes the Node.js/process default metrics with the
`pulsecart_` prefix, for example:
`pulsecart_process_cpu_seconds_total`,
`pulsecart_process_resident_memory_bytes`,
`pulsecart_nodejs_heap_size_used_bytes`,
`pulsecart_nodejs_eventloop_lag_p99_seconds`,
`pulsecart_nodejs_gc_duration_seconds`, and
`pulsecart_nodejs_version_info`.

Excluded from the HTTP request metrics by design: `/metrics`, `/healthz`,
`/readyz`, `/api/stats` (the UI's own telemetry feed) and `/favicon.ico`.
`/api/stats` is still a real endpoint, it just does not generate traffic noise
in the dashboards.

#### PromQL cookbook

```promql
## Is the scrape target healthy?
up{job="pulsecart"}

## Requests per second and 5xx ratio
sum(rate(pulsecart_http_requests_total[1m]))
100 * sum(rate(pulsecart_http_requests_total{status_code=~"5.."}[1m]))
  / sum(rate(pulsecart_http_requests_total[1m]))

## Request rate by route and status code
sum by (route) (rate(pulsecart_http_requests_total[1m]))
sum by (status_code) (rate(pulsecart_http_requests_total[1m]))

## p50 / p95 / p99 latency overall and p95 by route
histogram_quantile(0.50, sum by (le) (rate(pulsecart_http_request_duration_seconds_bucket[1m])))
histogram_quantile(0.95, sum by (le) (rate(pulsecart_http_request_duration_seconds_bucket[1m])))
histogram_quantile(0.99, sum by (le) (rate(pulsecart_http_request_duration_seconds_bucket[1m])))
histogram_quantile(0.95, sum by (le, route) (rate(pulsecart_http_request_duration_seconds_bucket[1m])))

## Throughput and business signals
sum(increase(pulsecart_orders_created_total[1m]))
sum by (reason) (increase(pulsecart_orders_failed_total[1m]))
sum(increase(pulsecart_revenue_cents_total[1m])) / 100
sum(pulsecart_orders_in_progress)

## Is a fault currently injected?
sum(pulsecart_chaos_enabled{mode!="normal"})

## Payment latency
histogram_quantile(0.95, sum by (le) (rate(pulsecart_payment_duration_seconds_bucket[1m])))

## Runtime
100 * sum(rate(pulsecart_process_cpu_seconds_total[1m]))
max(pulsecart_process_resident_memory_bytes)
```

### HTTP API

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/` | Demo storefront UI |
| `GET` | `/metrics` | Prometheus exposition endpoint |
| `GET` | `/healthz`, `/readyz` | Liveness and readiness checks |
| `GET` | `/api/products` | Product catalog |
| `POST` | `/api/orders` | Create an order: `{"productId": "usb-c-dock", "quantity": 1}` |
| `GET` | `/api/orders/:id` | Look up an order created by this process |
| `GET` | `/api/chaos` | Current mode, available modes, descriptions |
| `POST` | `/api/chaos` | Switch mode: `{"mode": "slow"}` |
| `GET` | `/api/stats` | Cumulative telemetry used by the UI (not instrumented) |

`POST /api/orders` returns `201` with the confirmed order, `404`
`UNKNOWN_PRODUCT`, `400` `INVALID_QUANTITY` / `INVALID_JSON`, `503`
`INJECTED_FAILURE` during an error storm, or `502` `PAYMENT_DECLINED` during
a payment outage. Quantity must be an integer from 1 to 10 and defaults to 1.

```bash
## Place an order
curl -s -X POST http://localhost:8080/api/orders \
  -H 'Content-Type: application/json' \
  -d '{"productId":"usb-c-dock","quantity":1}'

## Switch chaos modes
curl -s -X POST http://localhost:8080/api/chaos \
  -H 'Content-Type: application/json' -d '{"mode":"slow"}'
curl -s -X POST http://localhost:8080/api/chaos \
  -H 'Content-Type: application/json' -d '{"mode":"normal"}'

## Inspect a few metrics
curl -s http://localhost:8080/metrics | grep '^pulsecart_orders'
```

Orders are stored in memory only and orders/failed-attempt counters reset when
the app process restarts.

### Alert rules

The PulseCart Helm chart creates a Kubernetes `PrometheusRule` from
[`prometheusrule.yaml`](apps/pulsecart/helm/pulsecart/templates/prometheusrule.yaml).
Its `release: monitoring-stack` label matches the Prometheus Operator's rule
selector, so deploying PulseCart with `./scripts/deploy-pulsecart.sh` installs
the rules in the app namespace.

The `pulsecart-golden-signals` group defines:

| Alert | Condition | For | Severity |
| --- | --- | --- | --- |
| `PulseCartDown` | `up{job="pulsecart"} == 0` | 20s | critical |
| `PulseCartHighErrorRate` | 5xx ratio > 15% over 1m | 30s | warning |
| `PulseCartHighLatency` | p95 latency > 1s over 1m | 30s | warning |
| `PulseCartPaymentOutage` | payment decline ratio > 20% over 1m | 30s | warning |

Redeploy the chart after changing the `PrometheusRule` template:

```bash
./scripts/deploy-pulsecart.sh
```

In Prometheus, open **Alerts** (`/alerts`) to see pending or firing alerts and
**Rules** (`/rules`) to confirm that the PulseCart rule group was loaded.
Alertmanager handles notifications and silences; it does not define or evaluate
these rules.

#### Slack notifications

The optional
[`AlertmanagerConfig`](apps/pulsecart/monitoring/alertmanager/AlertmanagerConfig.yaml)
routes PulseCart alerts to Slack only. It is not applied automatically. Set its
`channel` to the Slack channel you selected when creating the Incoming Webhook.

The webhook URL must be stored in a Kubernetes Secret named
`pulsecart-notification-secrets` in the `pulsecart` namespace. In Slack, copy
the Incoming Webhook URL using Slack's **Copy** button. Keep it out of chat and
Git. On macOS, the following reads the clipboard, validates the URL without
printing it, and saves it in a private file. If the clipboard contains an
unexpected character, it exits without saving:

```bash
umask 077
mkdir -p "$HOME/.config/pulsecart"
python3 <<'PY'
from pathlib import Path
import re
import subprocess

url = subprocess.check_output(["pbpaste"]).strip(b"\r\n")
valid = re.fullmatch(
    rb"https://hooks\.slack\.com/services/[^/\s]+/[^/\s]+/[^/\s]+",
    url,
)
if not valid or any(byte < 32 or byte == 127 for byte in url):
    raise SystemExit("Clipboard is not a clean Slack webhook URL; nothing was saved.")

path = Path.home() / ".config/pulsecart/slack-webhook-url"
path.parent.mkdir(parents=True, exist_ok=True)
path.parent.chmod(0o700)
path.write_bytes(url)
path.chmod(0o600)
print("Valid webhook URL saved privately; value not displayed.")
PY
```

Create or update the Kubernetes Secret from that file. This command does not
print the URL and can be rerun safely if you need to replace it:

```bash
kubectl --context kind-monitoring-lab -n pulsecart create secret generic \
  pulsecart-notification-secrets \
  --from-file=slack-webhook-url="$HOME/.config/pulsecart/slack-webhook-url" \
  --dry-run=client -o yaml |
kubectl --context kind-monitoring-lab apply -f -
```

To confirm the key exists without exposing its value:

```bash
kubectl --context kind-monitoring-lab -n pulsecart \
  describe secret pulsecart-notification-secrets
```

Then redeploy PulseCart so alert rules include the namespace label used by
Alertmanager's namespace-scoped routing, and apply the config:

```bash
./scripts/deploy-pulsecart.sh
kubectl --context kind-monitoring-lab apply \
  -f apps/pulsecart/monitoring/alertmanager/AlertmanagerConfig.yaml
```

Do not commit the Secret or actual webhook URL. The notification config is
ready to apply after the Secret has been created.

### Load generator

With PulseCart deployed and its service port-forwarded to `localhost:8080`, run
the load generator from the app directory:

```bash
cd apps/pulsecart
npm run load -- --rps 40 --duration 60 --orders 0.4
```

Options: `--url`, `--rps` (1–500), `--duration` (seconds), `--orders` (share of
requests that attempt orders), `--help`. The script prints completed/5xx
counts and latency percentiles, which is handy for comparing a calm run with a
chaos run.

### Deploy to the local Kind cluster with Helm

The Helm chart deploys one PulseCart pod and a ClusterIP Service. It also
creates a ServiceMonitor for the `/metrics` endpoint, which is discovered by
the `kube-prometheus-stack` release in the Kubernetes observability lab. The
chart defaults assume that stack is installed in namespace `monitoring` with
Helm release name `monitoring-stack`.

You need Docker Desktop (or another running Docker engine), `kind`, `kubectl`,
and Helm installed.

#### 1. Create the cluster and install monitoring

The cluster and monitoring setup live at the root of this repository. Create
the cluster only if it does not already exist. The script deletes and
recreates the cluster when it finds an existing one.

```bash
cd /path/to/k8s-lab
if ! kind get clusters | grep -qx monitoring-lab; then
  ./scripts/create-cluster.sh
fi
```

Install the Prometheus Operator, Prometheus, and Grafana stack:

```bash
cd /path/to/k8s-lab
./scripts/install-monitoring.sh
kubectl --context kind-monitoring-lab -n monitoring get pods
```

Wait until the monitoring pods are ready before proceeding. The install script
uses `helm/monitoring-values.yaml`, which configures Prometheus to discover
ServiceMonitors across namespaces.

#### 2. Build and load PulseCart

Run these commands from the PulseCart directory so Docker uses its
`Dockerfile`:

```bash
cd /path/to/k8s-lab/apps/pulsecart
docker build -t pulsecart:1.0.0 .
kind load docker-image pulsecart:1.0.0 --name monitoring-lab
```

#### 3. Install or upgrade the Helm release

```bash
helm upgrade --install pulsecart ./helm/pulsecart \
  --kube-context kind-monitoring-lab \
  --namespace pulsecart --create-namespace \
  --wait
```

Helm creates the `pulsecart` namespace, a Deployment, a ClusterIP Service, and
a ServiceMonitor. Check that the pod is ready and the monitor exists:

```bash
kubectl --context kind-monitoring-lab -n pulsecart get pods,svc,servicemonitor
```

For later app code changes, build and load a new image tag, then upgrade using
that same tag, for example:

```bash
docker build -t pulsecart:1.0.1 .
kind load docker-image pulsecart:1.0.1 --name monitoring-lab
helm upgrade pulsecart ./helm/pulsecart \
  --kube-context kind-monitoring-lab \
  --namespace pulsecart \
  --set image.tag=1.0.1 \
  --wait
```

The ServiceMonitor is labeled `release: monitoring-stack` to match the
Prometheus Operator selector. Keep this value aligned with the actual Helm
release name if you installed the monitoring stack under a different name.
See the app's chart values in [`apps/pulsecart/helm/pulsecart/values.yaml`](apps/pulsecart/helm/pulsecart/values.yaml).

The ServiceMonitor is the scrape integration for this Helm deployment. The
Prometheus Operator must select ServiceMonitors across namespaces and use the
`release: monitoring-stack` label. The example values file at
[`helm/monitoring-values.yaml`](helm/monitoring-values.yaml) sets this
explicitly. Re-run `scripts/install-monitoring.sh` after changing those values.

Open the app and monitoring UIs using port-forwards (run each in a separate
terminal):

```bash
kubectl --context kind-monitoring-lab -n pulsecart \
  port-forward svc/pulsecart-pulsecart 8080:8080
kubectl --context kind-monitoring-lab -n monitoring \
  port-forward svc/monitoring-stack-kube-prom-prometheus 9091:9090
kubectl --context kind-monitoring-lab -n monitoring \
  port-forward svc/monitoring-stack-grafana 3001:80
```

In Prometheus, check **Status → Targets** for the `serviceMonitor/pulsecart/...`
target, or query `up{job="pulsecart"}` and
`pulsecart_http_requests_total`. The deploy script provisions the dashboard in
Grafana under **Dashboards → General**. If the dashboard ConfigMap is missing,
rerun `./scripts/deploy-pulsecart.sh` from the repository root.

The default dashboard datasource UID is `prometheus`, matching the datasource
provisioned by `kube-prometheus-stack`. If you change that datasource UID,
update the dashboard's datasource references as well.

### Project layout

```
apps/pulsecart/
├── src/
│   ├── app.js          Express app, route labels, HTTP instrumentation, chaos middleware
│   ├── domain.js       Products, order/payment simulation, chaos modes
│   ├── metrics.js      Prometheus registry and metric definitions
│   ├── server.js       Listening process, env config, traffic start/stop, shutdown
│   ├── traffic.js      Built-in synthetic traffic generator
│   └── info.js         Service name/version constants
├── public/index.html   Self-contained demo UI (no external assets)
├── helm/pulsecart/
│   ├── Chart.yaml
│   ├── values.yaml
│   └── templates/      Deployment, Service, ServiceMonitor, PrometheusRule
├── monitoring/
│   ├── alertmanager/AlertmanagerConfig.yaml
│   └── grafana/
│       ├── provisioning/datasources/prometheus.yml
│       ├── provisioning/dashboards/dashboards.yml
│       └── dashboards/pulsecart.json
├── scripts/
│   ├── load.js
│   └── build-dashboard.mjs
├── test/app.test.js
├── Dockerfile
└── package.json
```

The Grafana dashboard JSON is generated from
[`apps/pulsecart/scripts/build-dashboard.mjs`](apps/pulsecart/scripts/build-dashboard.mjs).
Edit the panel definitions there and run:

```bash
npm run dashboard:build
```

Grafana's file provisioning re-reads changed dashboards every 10 seconds.

### Troubleshooting

- **Local port is already in use** — choose a different local port in the
  `kubectl port-forward` command. For example, use `8081:8080` instead of
  `8080:8080` for the PulseCart service.
- **Grafana home page is not the dashboard** — open **Dashboards → PulseCart →
  PulseCart · DevOps Monitoring Demo**. Anonymous Viewer access is enabled; if
  you need admin features, log in with `admin` / `admin`.
- **Prometheus target is down** — check the app pod, Service, endpoints, and
  ServiceMonitor:
  `kubectl --context kind-monitoring-lab -n pulsecart get pods,svc,endpoints,servicemonitors`.
- **Panels say "No data"** — wait 15–30 seconds after startup. The alert rules
  need a 1-minute window plus their `for` duration, so they take longer than
  panels to appear. In Prometheus, confirm `up{job="pulsecart"} == 1`.
- **Metrics endpoint looks busy** — `/metrics` includes many Node.js default
  metrics. Use `curl -s http://localhost:8080/metrics | grep '^pulsecart_'` or
  query Prometheus directly.

### Demo-only caveats

This is a teaching/demo project, not production e-commerce. Grafana has
anonymous read-only access and a default `admin`/`admin` login, order data is
in memory, and the "payment provider" is simulated. Alertmanager is provided
by the Kubernetes monitoring stack. Keep the stack on localhost or a trusted
demo network and do not expose it to the public internet.
