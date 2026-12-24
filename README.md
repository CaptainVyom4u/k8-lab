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
│  ┌─────────────┐   ┌─────────────┐   ┌─────────────┐      │
│  │ control-    │   │  worker-1   │   │  worker-2   │      │
│  │  plane      │   │             │   │             │      │
│  └─────────────┘   └──────┬──────┘   └──────┬──────┘      │
│                            │                 │              │
│                  ┌─────────┴─────────┐                      │
│                  │    worker-3       │                      │
│                  │ workload=logging  │                      │
│                  └─────────┬─────────┘                      │
│                            │                                │
│          ┌─────────────────┴────────────────┐               │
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
| [Helm](https://helm.sh/) | v3.x | Package manager for platform, app, monitoring, and logging releases |
| [kube-prometheus-stack](https://github.com/prometheus-community/helm-charts/tree/main/charts/kube-prometheus-stack) | Latest | Umbrella chart: Prometheus + Grafana + Alertmanager |
| [Prometheus](https://prometheus.io/) | v2.x | Pull-based metrics collection and time-series storage |
| [Grafana](https://grafana.com/) | v10.x | Dashboards and visualization |
| [Alertmanager](https://prometheus.io/docs/alerting/latest/alertmanager/) | v0.x | Alert routing, grouping, and silencing |
| [Node Exporter](https://github.com/prometheus/node_exporter) | v1.x | Host-level hardware and OS metrics (DaemonSet) |
| [kube-state-metrics](https://github.com/kubernetes/kube-state-metrics) | v2.x | Kubernetes object state metrics |
| [OpenSearch](https://opensearch.org/) | Chart 3.11.0 | Single-node log storage for this local lab |
| [OpenSearch Dashboards](https://opensearch.org/docs/latest/dashboards/) | Chart 3.10.0 | Search and explore collected logs |
| [Fluent Bit](https://fluentbit.io/) | Chart 0.59.1 | Collect container logs from every Kind node and forward them to OpenSearch |
| [Jaeger](https://www.jaegertracing.io/) | Chart 4.21.0 / Jaeger 2.23.0 | Receive PulseCart OTLP traces, store them in OpenSearch, and query them in Jaeger UI |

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
│   ├── create-cluster.sh
│   ├── install-monitoring.sh
│   ├── deploy-pulsecart.sh
│   ├── deploy-pulsecart-monitoring.sh
│   ├── deploy-slack-alerts.sh
│   ├── deploy-logging-stack.sh
│   ├── deploy-opensearch-dashboard.sh
│   └── delete-cluster.sh
├── environments/
│   └── kind/cluster.yaml      # Local cluster configuration
├── platform/observability/
│   ├── helm/monitoring-values.yaml
│   ├── helm/pulsecart-monitoring/  # PulseCart ServiceMonitor and PrometheusRule
│   ├── fluent-bit-servicemonitor.yaml
│   ├── jaeger-values.yaml
│   └── alertmanager/AlertmanagerConfig.yaml
├── platform/logging/
│   ├── grafana/
│   │   ├── build-dashboard.mjs
│   │   └── opensearch.json       # Generated Grafana dashboard
│   └── helm/
│       ├── opensearch-values.yaml
│       ├── opensearch-dashboards-values.yaml
│       └── fluent-bit-values.yaml
├── apps/
│   └── pulsecart/             # App code and Helm chart
└── README.md
```

---

## Infrastructure

### Cluster Configuration

The 4-node Kind cluster uses custom pod and service subnets configured in
[`environments/kind/cluster.yaml`](environments/kind/cluster.yaml).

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
  - role: worker
    kubeadmConfigPatches:
      - |
        kind: JoinConfiguration
        nodeRegistration:
          kubeletExtraArgs:
            node-labels: "workload=logging"
```

| Node | Role |
|---|---|
| `monitoring-lab-control-plane` | API server, scheduler, etcd, controller manager |
| `monitoring-lab-worker` | Workload node — runs Prometheus, Grafana |
| `monitoring-lab-worker2` | Workload node — runs Node Exporter, KSM |
| `monitoring-lab-worker3` | Logging node — labeled `workload=logging` for OpenSearch and OpenSearch Dashboards |

Fluent Bit will run as a DaemonSet across the cluster to collect logs from all
nodes; the logging label is for scheduling the OpenSearch workloads. Kind
cannot add nodes to an existing cluster, so the cluster must be recreated to
use this configuration. `scripts/create-cluster.sh` deletes an existing
cluster before creating it, which removes its workloads and data.
Kind nodes are containers on the same host, so this extra node does not add
CPU or memory to Docker Desktop. OpenSearch will need additional host resources.

---

## Components and Helm releases

| Component | Configuration | Deployment |
|---|---|---|
| Kind environment | [`environments/kind/cluster.yaml`](environments/kind/cluster.yaml) | `scripts/create-cluster.sh` |
| Observability platform (Prometheus, Grafana, Alertmanager) | [`platform/observability/helm/monitoring-values.yaml`](platform/observability/helm/monitoring-values.yaml) | `scripts/install-monitoring.sh` installs one `kube-prometheus-stack` release |
| PulseCart app | [`apps/pulsecart/helm/pulsecart/`](apps/pulsecart/helm/pulsecart/) | `scripts/deploy-pulsecart.sh` installs the app only |
| PulseCart monitoring integration | [`platform/observability/helm/pulsecart-monitoring/`](platform/observability/helm/pulsecart-monitoring/) | `scripts/deploy-pulsecart-monitoring.sh` installs its ServiceMonitor and PrometheusRule |
| PulseCart alert routing | [`platform/observability/alertmanager/AlertmanagerConfig.yaml`](platform/observability/alertmanager/AlertmanagerConfig.yaml) | Apply after creating its Kubernetes Secret |
| Logging stack | [`platform/logging/helm/`](platform/logging/helm/) | `scripts/deploy-logging-stack.sh` installs three separate upstream Helm releases |

---

## Six-day learning path

### Day 1 — Create a cluster and deploy Prometheus and Grafana

Create the cluster only if it does not already exist. The script deletes and
recreates an existing cluster, so keep the guard:

```bash
if ! kind get clusters | grep -qx monitoring-lab; then
  ./scripts/create-cluster.sh
fi
```

Install the observability stack:

```bash
./scripts/install-monitoring.sh
kubectl --context kind-monitoring-lab get nodes
kubectl --context kind-monitoring-lab -n monitoring get pods,svc
```

This Helm release installs Prometheus, Grafana, Alertmanager, the Prometheus
Operator, and the `ServiceMonitor`/`PrometheusRule` CRDs. The CRDs let you
create app-specific monitoring resources later.

### Day 2 — Deploy PulseCart

```bash
./scripts/deploy-pulsecart.sh
kubectl --context kind-monitoring-lab -n pulsecart get pods,svc
```

The app chart creates only the app Deployment and Service. In one terminal,
forward its port:

```bash
kubectl --context kind-monitoring-lab -n pulsecart \
  port-forward svc/pulsecart-pulsecart 8080:8080
```

In another terminal, test its metrics endpoint before adding Prometheus
discovery:

```bash
curl http://localhost:8080/metrics
```

### Day 3 — Add scraping, alert rules, and the dashboard

```bash
./scripts/deploy-pulsecart-monitoring.sh
kubectl --context kind-monitoring-lab -n pulsecart \
  get servicemonitors,prometheusrules
```

This installs PulseCart's `ServiceMonitor` and `PrometheusRule` as a separate
Helm release, then provisions its Grafana dashboard. In Prometheus, check
**Status → Targets** and query `up{job="pulsecart"}`. Open **Alerts** or
**Rules** to confirm the alert rules loaded. The Day 1 stack must be installed
first because it provides the CRDs and the Prometheus Operator that watches
them.

The `ServiceMonitor` selects PulseCart's Service and scrapes its named `http`
port at `/metrics`. The `PrometheusRule` defines alert expressions over those
scraped metrics.

### Day 4 — Recreate Kind with a dedicated logging worker

The Kind configuration now includes a worker labeled `workload=logging`. Kind
cannot add a node to an existing cluster, so this step **deletes and recreates
the cluster**, including its workloads, Secrets, and stored data. Only run it
when you are ready to reinstall Days 1–3:

```bash
./scripts/create-cluster.sh
kubectl --context kind-monitoring-lab get nodes -L workload
```

Confirm one worker has the `workload=logging` label before continuing.

### Day 5 — Deploy OpenSearch, Dashboards, and Fluent Bit

The logging stack is installed in its own `logging` namespace and uses three
independent upstream Helm releases:

| Helm release | Upstream chart | Values file | What it does |
|---|---|---|---|
| `opensearch` | `opensearch/opensearch` `3.11.0` | [`opensearch-values.yaml`](platform/logging/helm/opensearch-values.yaml) | Runs a single OpenSearch node on the `workload=logging` worker |
| `opensearch-dashboards` | `opensearch/opensearch-dashboards` `3.10.0` | [`opensearch-dashboards-values.yaml`](platform/logging/helm/opensearch-dashboards-values.yaml) | Runs the UI on the logging worker and connects to the OpenSearch Service |
| `fluent-bit` | `fluent/fluent-bit` `0.59.1` | [`fluent-bit-values.yaml`](platform/logging/helm/fluent-bit-values.yaml) | Runs as a DaemonSet, reads container log files on each node, adds Kubernetes metadata, and sends records to OpenSearch |

The installer adds the upstream chart repositories, creates the namespace and
OpenSearch credentials Secret, then installs OpenSearch, Dashboards, and Fluent
Bit in dependency order. It waits for each Helm release and stops if the
logging-labeled node or a strong `OPENSEARCH_INITIAL_ADMIN_PASSWORD` entry in
`.env` is missing.

```bash
./scripts/deploy-logging-stack.sh
kubectl --context kind-monitoring-lab -n logging get pods -o wide
```

OpenSearch is configured as one node with a 512 MiB JVM heap. Security is
enabled: the username is `admin`, and the password is the value of
`OPENSEARCH_INITIAL_ADMIN_PASSWORD` in `.env`. The installer creates the
`opensearch-credentials` Secret and shares the needed credentials with
OpenSearch, Dashboards, and Fluent Bit without printing them. The initial
password is used during OpenSearch's first bootstrap; changing it in `.env`
later does not reset an initialized OpenSearch account.
The installer requires a password with at least eight characters, including
lowercase, uppercase, numeric, and special characters.

OpenSearch and Dashboards use HTTPS internally with the chart's demo
certificates. Dashboards and Fluent Bit skip certificate verification for
this local setup. The Dashboards UI itself is accessed over the local
port-forward below. Persistent storage is disabled, so deleting the OpenSearch
pod or cluster removes indexed logs. The chart enables a privileged init
container to set the required `vm.max_map_count` value. Dashboards and
OpenSearch are pinned to the logging worker. Fluent Bit has control-plane
tolerations so it can collect container logs from all nodes.

#### How the logging pillar works

The logging path is separate from the metrics path:

```text
container stdout/stderr
  -> container log file on its Kind node (/var/log/containers/*.log)
  -> Fluent Bit DaemonSet tails the file and adds Kubernetes metadata
  -> Fluent Bit sends the record to OpenSearch over authenticated HTTPS
  -> OpenSearch stores it in a daily kubernetes-YYYY.MM.DD index
  -> OpenSearch Dashboards searches and displays the record
```

Prometheus periodically **pulls numeric measurements** from `/metrics`, stores
time series, and Grafana graphs or aggregates them. Fluent Bit **collects log
events** from node files and forwards them, while OpenSearch indexes the
individual records for search in Dashboards. Metrics help answer “how much or
how often?”; logs help answer “what happened in this particular event?” This
lab covers metrics and logs; it does not yet collect distributed traces.

PulseCart writes one structured JSON access log to stdout for every completed
business request. Records include `timestamp`, `level`, `service`, `event`,
`method`, a normalized `route`, `status_code`, and `duration_ms`. Successful
requests use `info`, client errors use `warn`, and server errors use `error`.
Infrastructure endpoints such as `/metrics`, `/healthz`, `/readyz`, and
`/api/stats` are excluded to avoid noisy records. Request bodies, query strings,
and raw order IDs are not logged.

A sample application log line looks like:

```json
{"timestamp":"2026-12-22T12:00:00.000Z","level":"info","service":"pulsecart","event":"http_request","method":"GET","route":"/api/products","status_code":200,"duration_ms":4.2}
```

If PulseCart was already deployed before enabling request logs, rebuild and
roll out the updated image:

```bash
./scripts/deploy-pulsecart.sh
```

In one terminal, port-forward the app and leave it running:

```bash
kubectl --context kind-monitoring-lab -n pulsecart \
  port-forward svc/pulsecart-pulsecart 8080:8080
```

In another terminal, generate a request and confirm the JSON line in the
container logs:

```bash
curl --fail --silent --show-error http://localhost:8080/api/products >/dev/null
kubectl --context kind-monitoring-lab -n pulsecart \
  logs deployment/pulsecart-pulsecart --since=2m |
  grep '"event":"http_request"'
```

Open the UI with a local port-forward:

```bash
kubectl --context kind-monitoring-lab -n logging \
  port-forward svc/opensearch-dashboards 5601:5601
```

Open <http://localhost:5601> and sign in as `admin` using the password in
`.env`. In **Discover**, create a data view for `kubernetes-*` with `@timestamp`
as the time field if one does not already exist. Set the time range to **Last
15 minutes**, then search for `event: "http_request" AND route: "/api/products"`.
You should see `status_code: 200`, the request duration, and Kubernetes metadata
such as the PulseCart pod and namespace. Fluent Bit's `Merge_Log On` setting
parses the JSON line into searchable fields. Allow a short delay for collection
and indexing.

Check Helm release status and Fluent Bit logs if indices do not appear:

```bash
helm --kube-context kind-monitoring-lab list -n logging
kubectl --context kind-monitoring-lab -n logging \
  logs daemonset/fluent-bit --since=10m
```

You can also verify that OpenSearch has indices by forwarding its internal
Service in another terminal and querying the index API:

```bash
kubectl --context kind-monitoring-lab -n logging \
  port-forward svc/opensearch-cluster-master 9200:9200
curl --insecure --user admin 'https://localhost:9200/_cat/indices?v'
```

`curl` prompts for the password; enter the same value from `.env`.

This is a local learning configuration with persistence disabled. Keep the
services internal to the cluster and use port-forwarding; do not expose them
publicly. Logs are lost if the OpenSearch pod or cluster is removed. OpenSearch
also needs additional memory, so the existing Docker Desktop allocation may
need to be increased. The upstream OpenSearch chart recommends 8 GiB available
for an OpenSearch deployment; the metrics stack running alongside it adds to
the total.

### Day 6 — Monitor Fluent Bit and OpenSearch with Prometheus and Grafana

This step uses the Prometheus and Grafana release from Day 1 and the logging
stack from Day 5. A `ServiceMonitor` tells the Prometheus Operator where to
scrape metrics; Fluent Bit exposes its own metrics, while OpenSearch uses the
Prometheus exporter plugin.

#### 1. Expose Fluent Bit metrics

The Prometheus scrape configuration for Fluent Bit is the
[`fluent-bit-servicemonitor.yaml`](platform/observability/fluent-bit-servicemonitor.yaml)
ServiceMonitor. It scrapes `/api/v1/metrics/prometheus` on the Fluent Bit
Service's `http` port (`2020`). The Fluent Bit HTTP metrics server itself is
enabled in [`fluent-bit-values.yaml`](platform/logging/helm/fluent-bit-values.yaml).

If you change these settings, apply the Fluent Bit Helm release:

```bash
helm upgrade --install fluent-bit fluent/fluent-bit \
  --kube-context kind-monitoring-lab \
  --namespace logging \
  --version 0.59.1 \
  --values platform/logging/helm/fluent-bit-values.yaml \
  --wait --timeout 10m
```

#### 2. Tell Prometheus to scrape Fluent Bit

Apply the ServiceMonitor in
[`fluent-bit-servicemonitor.yaml`](platform/observability/fluent-bit-servicemonitor.yaml):

```bash
kubectl --context kind-monitoring-lab apply \
  -f platform/observability/fluent-bit-servicemonitor.yaml
kubectl --context kind-monitoring-lab -n logging \
  get servicemonitor fluent-bit
```

It selects the Fluent Bit Service in `logging`, scrapes port `http` every
30 seconds, and uses the `monitoring-stack` release label so the Prometheus
Operator discovers it. In Prometheus, open **Status → Targets** and find the
Fluent Bit target. It should be **UP**; the equivalent query is:

```promql
up{namespace="logging", service="fluent-bit"}
```

#### 3. Enable OpenSearch exporter metrics

The OpenSearch settings in
[`opensearch-values.yaml`](platform/logging/helm/opensearch-values.yaml)
install the Prometheus exporter plugin and enable its ServiceMonitor. The
exporter release (`3.10.1.0`) matches the OpenSearch application version
(`3.10.1`). The monitor scrapes `/_prometheus/metrics` over HTTPS, uses the
`opensearch-credentials` Secret for Basic Auth, and carries the
`monitoring-stack` release label. The local demo certificate is not verified.
The relevant values in `opensearch-values.yaml` are:

```yaml
plugins:
  enabled: true
  installList:
    - https://github.com/opensearch-project/opensearch-prometheus-exporter/releases/download/3.10.1.0/prometheus-exporter-3.10.1.0.zip
serviceMonitor:
  enabled: true
  path: /_prometheus/metrics
  scheme: https
  interval: 30s
  labels:
    release: monitoring-stack
  tlsConfig:
    insecureSkipVerify: true
  basicAuth:
    enabled: true
    existingSecret: opensearch-credentials
```

The referenced Secret supplies the `username` and `password` keys; do not put
credentials directly in the values file.

If these values change, upgrade only the OpenSearch release:

```bash
helm upgrade --install opensearch opensearch/opensearch \
  --kube-context kind-monitoring-lab \
  --namespace logging \
  --version 3.11.0 \
  --values platform/logging/helm/opensearch-values.yaml \
  --wait --timeout 15m
```

This can restart OpenSearch. Persistence is disabled in this lab, so indexed
logs can be lost when the OpenSearch pod is recreated. Check the ServiceMonitor
and scrape target:

```bash
kubectl --context kind-monitoring-lab -n logging \
  get servicemonitor opensearch-cluster-master-service-monitor
```

In Prometheus **Status → Targets**, find the OpenSearch target and confirm it is
**UP**. You can also query:

```promql
up{namespace="logging", service="opensearch-cluster-master"}
```

The OpenSearch exporter provides metrics such as node count, JVM heap, active
shards, CPU, filesystem capacity, indexing/search rates, and failed indexing
operations. The cluster may still show yellow in this single-node lab because
replica shards cannot be allocated to the same node; that does not by itself
mean the metrics scrape is down.

#### 4. Download and import the Fluent Bit and OpenSearch dashboards

The Fluent Bit and OpenSearch dashboards are downloaded from
[Grafana.com Dashboards](https://grafana.com/grafana/dashboards/) and imported
into the local Grafana instance:

1. Find a Fluent Bit or OpenSearch dashboard on Grafana.com that uses
   Prometheus and supports the metrics exposed by your exporter.
2. Download its dashboard JSON file.
3. Open the local Grafana UI. If needed, start the port-forward from the
   [Grafana access instructions](#grafana).
4. In Grafana, choose **Dashboards → New → Import**, upload the downloaded JSON,
   select the **Prometheus** datasource when prompted, and click **Import**.
5. Repeat for the other dashboard, then open both from **Dashboards → Browse**.

The OpenSearch exporter plugin and its ServiceMonitor are configured in
[`opensearch-values.yaml`](platform/logging/helm/opensearch-values.yaml); the
Fluent Bit scrape target is configured by the ServiceMonitor described above.
If an imported dashboard shows no data, confirm its Prometheus datasource and
compare its metric names and labels with the targets and queries in Prometheus.

### Day 7 — Trace PulseCart with OpenTelemetry, Jaeger, and OpenSearch

PulseCart is instrumented with the OpenTelemetry Node.js SDK. Automatic HTTP and
Express instrumentation creates request spans, and the order flow adds a
business span. Access logs include trace and span IDs for correlation. Tracing
starts when the app's OTLP traces endpoint is configured; the implementation
and its export test are in `apps/pulsecart/src/` and `apps/pulsecart/test/`.

#### 1. Deploy Jaeger with OpenSearch storage

Jaeger v2 receives OTLP traces and writes them to the existing OpenSearch
cluster. The chart deploys Jaeger's collector and query UI together; no separate
OpenTelemetry Collector or Tempo deployment is needed for this lab.

The Jaeger values are in
[`jaeger-values.yaml`](platform/observability/jaeger-values.yaml). They configure:

- The OTLP/gRPC receiver on port `4317` and OTLP/HTTP receiver on `4318`.
- Jaeger Query with its UI on port `16686`.
- OpenSearch at
  `https://opensearch-cluster-master.logging.svc.cluster.local:9200`.
- Basic Auth values from the existing `opensearch-credentials` Secret, injected
  into Jaeger as environment variables. Do not put credentials in the values
  file.
- The `pulsecart` index prefix, one shard per index, and zero replicas. Zero
  replicas avoids unassigned replica shards on this single-node OpenSearch
  cluster.

The local OpenSearch HTTPS endpoint uses a self-signed certificate. We checked
the endpoint from the OpenSearch pod: HTTPS on port `9200` returned `401` when
called without credentials, while plain HTTP did not return an HTTP response.
This confirmed that Jaeger must use HTTPS and authenticate with Basic Auth.

Jaeger does not trust the local demo certificate by default, so the lab config
sets `tls.insecure_skip_verify: true`. This skips certificate-chain and
hostname verification for Jaeger's OpenSearch connection; it does **not** turn
off TLS or OpenSearch Basic Auth. The username and password still come from the
`opensearch-credentials` Secret. Outside this local Kind lab, configure Jaeger
to trust the OpenSearch CA instead of skipping certificate verification.

Add the Jaeger chart repository and install the pinned chart in `logging`, the
namespace containing the OpenSearch credentials Secret:

```bash
helm repo add jaegertracing https://jaegertracing.github.io/helm-charts
helm repo update jaegertracing

helm upgrade --install jaeger jaegertracing/jaeger \
  --kube-context kind-monitoring-lab \
  --namespace logging \
  --version 4.21.0 \
  --values platform/observability/jaeger-values.yaml \
  --wait --timeout 5m
```

The Jaeger chart is marked experimental; keep the version pinned and review
chart changes before upgrading.

#### 2. Send PulseCart traces to Jaeger

Set `app.otlpTracesEndpoint` in
[`apps/pulsecart/helm/pulsecart/values.yaml`](apps/pulsecart/helm/pulsecart/values.yaml):

```yaml
app:
  otlpTracesEndpoint: "http://jaeger.logging.svc.cluster.local:4318/v1/traces"
```

From the repository root, build and load the instrumented image into Kind and
upgrade the PulseCart release:

```bash
IMAGE_TAG=1.0.0-otel ./scripts/deploy-pulsecart.sh
```

The unique image tag ensures the Deployment rolls out the instrumented image.
The deployment script builds the app image, loads it into the `monitoring-lab`
Kind cluster, and upgrades its Helm release. Keep tracing disabled by leaving
`app.otlpTracesEndpoint` empty when no OTLP receiver is deployed.

#### 3. Verify and view traces

Check that Jaeger is ready and its Service exposes the OTLP and query ports:

```bash
kubectl --context kind-monitoring-lab -n logging get pods,svc -l app.kubernetes.io/instance=jaeger
kubectl --context kind-monitoring-lab -n pulsecart rollout status deployment/pulsecart-pulsecart
```

Forward the Jaeger UI to localhost:

```bash
kubectl --context kind-monitoring-lab -n logging \
  port-forward svc/jaeger 16686:16686
```

Open <http://localhost:16686>, select the `pulsecart` service, and search a
recent time range. PulseCart's demo traffic generates requests automatically;
the traces include HTTP request spans and the order-processing span. Jaeger
stores trace indices with the `pulsecart` prefix in OpenSearch. OpenSearch
Dashboards can inspect those indices, while Jaeger UI provides the trace search
and span visualization.

This lab's OpenSearch persistence is disabled, so traces are lost if the
OpenSearch pod or cluster is recreated. No Prometheus scrape configuration is
needed for traces; PulseCart pushes OTLP to Jaeger, while Prometheus continues
to scrape metrics separately.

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
- [ ] **Phase 8** — Kubernetes log collection with Fluent Bit, OpenSearch, and OpenSearch Dashboards

---

## Resources

- [Prometheus Documentation](https://prometheus.io/docs/)
- [Grafana Documentation](https://grafana.com/docs/)
- [kube-prometheus-stack Chart](https://github.com/prometheus-community/helm-charts/tree/main/charts/kube-prometheus-stack)
- [Kind Quick Start](https://kind.sigs.k8s.io/docs/user/quick-start/)
- [PromQL Cheat Sheet](https://promlabs.com/promql-cheat-sheet/)
- [OpenSearch Helm Charts](https://github.com/opensearch-project/helm-charts)
- [Fluent Bit Helm Charts](https://github.com/fluent/helm-charts)

---

## Author

**Anshul Bhardwaj**  
Senior DevOps Engineer — Cloud Observability  
[GitHub](https://github.com/CaptainVyom4u)

---

## PulseCart application guide

PulseCart is an instrumented storefront with built-in synthetic traffic and
fault injection. Its app chart is independent of the observability platform;
Day 3 adds the separate scrape, alert, and dashboard integration.

### What is in the box

- **Instrumented service** — HTTP golden signals, business counters, histograms,
  gauges and Node.js/process default metrics.
- **App Helm chart** — deploys the PulseCart Deployment and Service only.
- **Monitoring Helm chart** — separately creates the ServiceMonitor and
  PrometheusRule; the Day 3 helper also provisions the Grafana dashboard.
- **Monitoring platform** — Prometheus scrapes every 5 seconds, retains 3 days
  of data, and evaluates alert rules every 5 seconds. Grafana's Prometheus
  datasource is provisioned by `kube-prometheus-stack`.
- **Chaos controls** — switch fault modes from the UI or the API while you watch
  the metrics react. The control endpoints stay available during faults.
- **Demo traffic** — enabled by default, with a mix of product reads and order
  attempts, so panels start moving before you click anything.
- **Tests and load generator** — deterministic endpoint/metric tests and a
  zero-dependency HTTP load generator.

### Demo walkthrough

Complete Days 1–3 in the learning path first. Give it about 30 seconds after
startup for the first panels to populate.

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

All app metrics carry the default label `app="pulsecart"`. After the Day 3
ServiceMonitor is installed, Prometheus labels scraped samples with
`job="pulsecart"` and an `instance` identifying the pod endpoint. `route`
labels are route templates (for example `/api/orders/:id`), never raw URLs or
order IDs, to keep cardinality bounded.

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

The separate PulseCart monitoring chart creates the `ServiceMonitor` and
`PrometheusRule` from
[`platform/observability/helm/pulsecart-monitoring/templates/`](platform/observability/helm/pulsecart-monitoring/templates/).
Its `release: monitoring-stack` label matches the Prometheus Operator's
selector. Deploy it after the app with `./scripts/deploy-pulsecart-monitoring.sh`.

The `pulsecart-golden-signals` group defines:

| Alert | Condition | For | Severity |
| --- | --- | --- | --- |
| `PulseCartDown` | `up{job="pulsecart"} == 0` | 20s | critical |
| `PulseCartHighErrorRate` | 5xx ratio > 15% over 1m | 30s | warning |
| `PulseCartHighLatency` | p95 latency > 1s over 1m | 30s | warning |
| `PulseCartPaymentOutage` | payment decline ratio > 20% over 1m | 30s | warning |

Redeploy the monitoring chart after changing the `PrometheusRule` template:

```bash
./scripts/deploy-pulsecart-monitoring.sh
```

In Prometheus, open **Alerts** (`/alerts`) to see pending or firing alerts and
**Rules** (`/rules`) to confirm that the PulseCart rule group was loaded.
Alertmanager handles notifications and silences; it does not define or evaluate
these rules.

#### Slack notifications

The optional
[`AlertmanagerConfig`](platform/observability/alertmanager/AlertmanagerConfig.yaml)
routes PulseCart alerts to Slack only. It is not applied automatically. Set its
`channel` to the Slack channel you selected when creating the Incoming Webhook.

The webhook URL must be stored in a Kubernetes Secret named
`pulsecart-notification-secrets` in the `pulsecart` namespace. In Slack, copy
the Incoming Webhook URL using Slack's **Copy** button. Keep it out of chat and
Git. Put the webhook and OpenSearch password in separate, unquoted entries in
the root `.env` file; the deployment scripts read only their own variable:

```dotenv
SLACK_WEBHOOK_URL=<Slack Incoming Webhook URL>
OPENSEARCH_INITIAL_ADMIN_PASSWORD=<strong password>
```

Restrict access to the file:

```bash
chmod 600 .env
```

From the repository root, create or update the Secret and apply the
`AlertmanagerConfig` with one script:

```bash
./scripts/deploy-slack-alerts.sh
```

The script reads only `SLACK_WEBHOOK_URL` from `.env` without printing it,
creates or updates the Secret, then applies
[`AlertmanagerConfig.yaml`](platform/observability/alertmanager/AlertmanagerConfig.yaml).
The `pulsecart` namespace and AlertmanagerConfig CRD must exist. Set
`CLUSTER_NAME` to target a different Kind cluster. Rerun the script after
changing `SLACK_WEBHOOK_URL` to rotate the Secret.

To confirm the Secret key and config exist without exposing the webhook:

```bash
kubectl --context kind-monitoring-lab -n pulsecart \
  describe secret pulsecart-notification-secrets
kubectl --context kind-monitoring-lab -n pulsecart \
  get alertmanagerconfig pulsecart-notifications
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

The PulseCart app chart deploys the app independently. Its ServiceMonitor,
PrometheusRule, and Grafana dashboard are deployed separately on Day 3.

You need Docker Desktop (or another running Docker engine), `kind`, `kubectl`,
and Helm installed. Day 2 only requires the cluster; install the monitoring
platform on Day 1 before proceeding to Day 3.

#### Day 2: build the app and install its Helm release

Run from the repository root. The helper script builds and loads the image,
then installs only the PulseCart Deployment and Service:

```bash
./scripts/deploy-pulsecart.sh
```

To see the underlying Helm commands, build and load the image, then install
the app chart:

```bash
cd apps/pulsecart
docker build -t pulsecart:1.0.0 .
kind load docker-image pulsecart:1.0.0 --name monitoring-lab
helm upgrade --install pulsecart ./helm/pulsecart \
  --kube-context kind-monitoring-lab \
  --namespace pulsecart --create-namespace \
  --set image.tag=1.0.0 \
  --wait
```

The app chart creates the namespace, Deployment, and ClusterIP Service. It
does not create monitoring resources. Verify the app:

```bash
kubectl --context kind-monitoring-lab -n pulsecart get pods,svc
```

#### Day 3: install the monitoring integration

The helper installs the separate monitoring chart and provisions the dashboard:

```bash
cd /path/to/k8s-lab
./scripts/deploy-pulsecart-monitoring.sh
```

For Helm-only installation of the ServiceMonitor and PrometheusRule:

```bash
helm upgrade --install pulsecart-monitoring \
  ./platform/observability/helm/pulsecart-monitoring \
  --kube-context kind-monitoring-lab \
  --namespace pulsecart --create-namespace \
  --set-string app.release=pulsecart \
  --set-string monitoring.release=monitoring-stack \
  --wait
```

The monitoring chart selects the app Service using its name and release labels.
Its `release` label must match the Prometheus Helm release; the default is
`monitoring-stack`. The platform values configure Prometheus to discover
ServiceMonitors across namespaces.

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
`pulsecart_http_requests_total`. The Day 3 helper provisions the dashboard in
Grafana under **Dashboards → General**.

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
│   └── templates/      Deployment and Service
├── monitoring/
│   └── grafana/dashboards/pulsecart.json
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

Then rerun `./scripts/deploy-pulsecart-monitoring.sh` to update the dashboard
ConfigMap in Grafana.

### Troubleshooting

- **Local port is already in use** — choose a different local port in the
  `kubectl port-forward` command. For example, use `8081:8080` instead of
  `8080:8080` for the PulseCart service.
- **Grafana home page is not the dashboard** — open **Dashboards → PulseCart →
  PulseCart · DevOps Monitoring Demo**. Anonymous Viewer access is enabled; if
  you need admin features, log in with `admin` / `admin`.
- **Prometheus target is down** — check the app pod, Service, endpoints, and
  ServiceMonitor (installed on Day 3):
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
