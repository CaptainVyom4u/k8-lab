# PulseCart

PulseCart is an instrumented demo storefront for learning Prometheus and Grafana. It includes a storefront UI, synthetic traffic, order and payment metrics, and fault-injection controls. Its `/metrics` endpoint exposes HTTP, business, Node.js, and process metrics.

## Day 2: deploy the app with Helm

Prerequisites: Docker, Kind, kubectl, Helm, and the `monitoring-lab` cluster.
The observability stack is not required for this app-only step. From the
repository root:

```bash
./scripts/deploy-pulsecart.sh
```

The script builds the app image, loads it into Kind, installs or upgrades the
PulseCart Helm release, and creates the app Deployment and Service. Confirm
the app deployment with:

```bash
kubectl --context kind-monitoring-lab -n pulsecart \
  get pods,svc
```

The app's `/metrics` endpoint is available, but Prometheus will not scrape it
until you complete Day 3. Follow the [repository README's three-day learning
path](../../README.md#three-day-learning-path) to install the monitoring
platform first, then deploy the separate ServiceMonitor, PrometheusRule, and
Grafana dashboard.

## Slack notifications

See the [repository README's Slack notification setup](../../README.md#slack-notifications)
for configuration and deployment steps.
