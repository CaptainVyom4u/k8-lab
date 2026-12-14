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
│   └── values.yaml            # kube-prometheus-stack Helm values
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
kubectl port-forward svc/monitoring-kube-prometheus-prometheus 9090:9090 -n monitoring
```
Open: http://localhost:9090

Navigate to **Status → Targets** to see all scrape endpoints.

### Grafana

```bash
kubectl port-forward svc/monitoring-grafana 3000:80 -n monitoring
```
Open: http://localhost:3000  
Login: `admin` / `admin`

Pre-built dashboards available under **Dashboards → Browse**:
- Kubernetes / Compute Resources / Cluster
- Kubernetes / Nodes
- Node Exporter / Nodes
- Kubernetes / Pods

### Alertmanager

```bash
kubectl port-forward svc/monitoring-kube-prometheus-alertmanager 9093:9093 -n monitoring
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
