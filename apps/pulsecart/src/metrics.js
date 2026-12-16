import {
  Counter,
  Gauge,
  Histogram,
  Registry,
  collectDefaultMetrics,
} from '@prometheus-io/client';

import { SERVICE_NAME, VERSION } from './info.js';

/**
 * Every metric lives in a dedicated registry, which keeps tests isolated and
 * makes it obvious exactly what the /metrics endpoint exposes.
 */
export function createMetrics({ version = VERSION } = {}) {
  const register = new Registry();
  register.setDefaultLabels({ app: SERVICE_NAME });

  collectDefaultMetrics({
    register,
    prefix: 'pulsecart_',
    eventLoopMonitoringPrecision: 10,
  });

  const httpRequestsTotal = new Counter({
    name: 'pulsecart_http_requests_total',
    help: 'Total number of instrumented HTTP requests completed.',
    labelNames: ['method', 'route', 'status_code'],
    registers: [register],
  });

  const httpRequestDuration = new Histogram({
    name: 'pulsecart_http_request_duration_seconds',
    help: 'Duration of instrumented HTTP requests in seconds.',
    labelNames: ['method', 'route', 'status_code'],
    // Tuned for a demo that ranges from sub-millisecond product reads to
    // multi-second, chaos-injected order requests.
    buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2, 5],
    registers: [register],
  });

  const httpRequestsInFlight = new Gauge({
    name: 'pulsecart_http_requests_in_flight',
    help: 'Number of instrumented HTTP requests currently in flight.',
    registers: [register],
  });

  const ordersCreated = new Counter({
    name: 'pulsecart_orders_created_total',
    help: 'Total number of orders confirmed.',
    registers: [register],
  });

  const ordersFailed = new Counter({
    name: 'pulsecart_orders_failed_total',
    help: 'Total number of order attempts that failed, by reason.',
    labelNames: ['reason'],
    registers: [register],
  });

  const revenueCents = new Counter({
    name: 'pulsecart_revenue_cents_total',
    help: 'Total confirmed order revenue in cents.',
    registers: [register],
  });

  const ordersInProgress = new Gauge({
    name: 'pulsecart_orders_in_progress',
    help: 'Number of orders currently waiting for payment confirmation.',
    registers: [register],
  });

  const paymentDuration = new Histogram({
    name: 'pulsecart_payment_duration_seconds',
    help: 'Time spent in the simulated payment step, in seconds.',
    labelNames: ['result'],
    buckets: [0.02, 0.05, 0.1, 0.25, 0.5, 1, 1.5, 2, 3, 5],
    registers: [register],
  });

  const chaosEnabled = new Gauge({
    name: 'pulsecart_chaos_enabled',
    help: 'One-hot gauge indicating the active chaos mode (1 = active, 0 = inactive).',
    labelNames: ['mode'],
    registers: [register],
  });

  const backgroundTrafficEnabled = new Gauge({
    name: 'pulsecart_background_traffic_enabled',
    help: '1 when the built-in demo traffic generator is enabled, otherwise 0.',
    registers: [register],
  });

  const buildInfo = new Gauge({
    name: 'pulsecart_build_info',
    help: 'Build information for the running service.',
    labelNames: ['version'],
    registers: [register],
  });
  buildInfo.set({ version }, 1);

  return {
    register,
    httpRequestsTotal,
    httpRequestDuration,
    httpRequestsInFlight,
    ordersCreated,
    ordersFailed,
    revenueCents,
    ordersInProgress,
    paymentDuration,
    chaosEnabled,
    backgroundTrafficEnabled,
    buildInfo,
  };
}
