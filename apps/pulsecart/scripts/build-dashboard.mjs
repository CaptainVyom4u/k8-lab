#!/usr/bin/env node
/**
 * Generates monitoring/grafana/dashboards/pulsecart.json.
 *
 * Keeping the panel definitions in JavaScript makes the dashboard easier to
 * review and extend than hand-editing a few hundred lines of JSON. Run with:
 *   npm run dashboard:build
 */
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outputPath = path.join(
  projectRoot,
  'monitoring',
  'grafana',
  'dashboards',
  'pulsecart.json',
);

const DS = { type: 'prometheus', uid: 'prometheus' };

const dashboardLink = (title, url, tooltip, icon) => ({
  title,
  type: 'link',
  url,
  icon,
  tooltip,
  targetBlank: true,
  keepTime: false,
  includeVars: false,
});

function queries(specs) {
  const refIds = ['A', 'B', 'C', 'D', 'E'];
  return specs.map(([expr, legendFormat = '', instant = false], index) => ({
    refId: refIds[index],
    datasource: DS,
    editorMode: 'code',
    expr,
    legendFormat,
    instant: Boolean(instant),
    range: !instant,
  }));
}

const row = (id, title, y) => ({
  id,
  type: 'row',
  title,
  collapsed: false,
  gridPos: { h: 1, w: 24, x: 0, y },
  panels: [],
});

const legend = {
  displayMode: 'list',
  placement: 'bottom',
  calcs: ['lastNotNull'],
  showLegend: true,
};

const tooltip = { mode: 'multi', sort: 'desc' };

const lineCustom = (overrides = {}) => ({
  drawStyle: 'line',
  lineInterpolation: 'smooth',
  lineWidth: 2,
  fillOpacity: 8,
  gradientMode: 'opacity',
  showPoints: 'never',
  spanNulls: false,
  ...overrides,
});

const barCustom = (overrides = {}) => ({
  drawStyle: 'bars',
  lineWidth: 1,
  fillOpacity: 55,
  gradientMode: 'none',
  showPoints: 'never',
  barWidth: 0.8,
  stacking: { mode: 'normal', group: 'A' },
  ...overrides,
});

function timeseries({ id, title, description, gridPos, targets, unit, decimals, custom }) {
  return {
    id,
    type: 'timeseries',
    title,
    description,
    gridPos,
    datasource: DS,
    targets: queries(targets),
    fieldConfig: {
      defaults: {
        unit,
        ...(decimals !== undefined ? { decimals } : {}),
        custom: custom ?? lineCustom(),
        color: { mode: 'palette-classic' },
      },
      overrides: [],
    },
    options: { legend, tooltip },
  };
}

function stat({
  id,
  title,
  description,
  gridPos,
  targets,
  unit = 'short',
  decimals,
  colorMode = 'none',
  thresholds,
  mappings,
  noValue,
}) {
  return {
    id,
    type: 'stat',
    title,
    description,
    gridPos,
    datasource: DS,
    targets: queries(targets),
    fieldConfig: {
      defaults: {
        unit,
        ...(decimals !== undefined ? { decimals } : {}),
        color: { mode: 'thresholds' },
        ...(thresholds ? { thresholds } : {}),
        ...(mappings ? { mappings } : {}),
        ...(noValue ? { noValue } : {}),
      },
      overrides: [],
    },
    options: {
      reduceOptions: { calcs: ['lastNotNull'], fields: '', values: false },
      orientation: 'auto',
      textMode: 'auto',
      colorMode,
      graphMode: 'none',
      justifyMode: 'auto',
    },
  };
}

const green = { mode: 'absolute', steps: [{ color: 'green', value: null }] };

const errorSteps = {
  mode: 'absolute',
  steps: [
    { color: 'green', value: null },
    { color: 'orange', value: 5 },
    { color: 'red', value: 15 },
  ],
};

const latencySteps = {
  mode: 'absolute',
  steps: [
    { color: 'green', value: null },
    { color: 'orange', value: 0.5 },
    { color: 'red', value: 1 },
  ],
};

const panels = [
  row(1, 'Golden signals', 0),

  stat({
    id: 2,
    title: 'Request rate',
    description:
      'Instrumented HTTP requests per second across the storefront, averaged over 1 minute. Excludes /metrics, health checks and the UI telemetry feed.',
    gridPos: { h: 5, w: 4, x: 0, y: 1 },
    targets: [['sum(rate(pulsecart_http_requests_total[1m]))', '', true]],
    unit: 'reqps',
    decimals: 2,
    thresholds: green,
  }),
  stat({
    id: 3,
    title: '5xx error rate',
    description:
      'Share of instrumented requests returning a 5xx status over the last minute. Fires the PulseCartHighErrorRate alert above 15% for 30s.',
    gridPos: { h: 5, w: 4, x: 4, y: 1 },
    targets: [
      [
        '100 * (sum(rate(pulsecart_http_requests_total{status_code=~"5.."}[1m])) or vector(0)) / sum(rate(pulsecart_http_requests_total[1m]))',
        '',
        true,
      ],
    ],
    unit: 'percent',
    decimals: 1,
    colorMode: 'value',
    thresholds: errorSteps,
  }),
  stat({
    id: 4,
    title: 'p95 latency',
    description:
      '95th percentile request latency across all instrumented routes over the last minute. Fires the PulseCartHighLatency alert above 1s for 30s.',
    gridPos: { h: 5, w: 4, x: 8, y: 1 },
    targets: [
      [
        'histogram_quantile(0.95, sum by (le) (rate(pulsecart_http_request_duration_seconds_bucket[1m])))',
        '',
        true,
      ],
    ],
    unit: 's',
    decimals: 2,
    colorMode: 'value',
    thresholds: latencySteps,
  }),
  stat({
    id: 5,
    title: 'In-flight',
    description: 'Instrumented HTTP requests currently being served.',
    gridPos: { h: 5, w: 4, x: 12, y: 1 },
    targets: [['sum(pulsecart_http_requests_in_flight)', '', true]],
    unit: 'short',
    decimals: 0,
    thresholds: green,
  }),
  stat({
    id: 6,
    title: 'Orders / min',
    description: 'Orders confirmed in the last minute.',
    gridPos: { h: 5, w: 4, x: 16, y: 1 },
    targets: [['sum(increase(pulsecart_orders_created_total[1m]))', '', true]],
    unit: 'short',
    decimals: 0,
    thresholds: green,
  }),
  stat({
    id: 7,
    title: 'Revenue / min',
    description: 'Confirmed order revenue in the last minute.',
    gridPos: { h: 5, w: 4, x: 20, y: 1 },
    targets: [['sum(increase(pulsecart_revenue_cents_total[1m])) / 100', '', true]],
    unit: 'currencyUSD',
    decimals: 2,
    thresholds: green,
  }),

  row(10, 'Traffic & latency', 6),

  timeseries({
    id: 11,
    title: 'Request rate by route',
    description: 'Traffic mix across storefront routes. Route labels use templates such as /api/orders/:id to keep cardinality low.',
    gridPos: { h: 8, w: 12, x: 0, y: 7 },
    targets: [['sum by (route) (rate(pulsecart_http_requests_total[1m]))', '{{route}}']],
    unit: 'reqps',
    decimals: 2,
  }),

  (() => {
    const panel = timeseries({
      id: 12,
      title: 'Request rate by status class',
      description: 'Completed requests split into 2xx, 4xx and 5xx series. An error storm or payment outage makes the red 5xx line appear.',
      gridPos: { h: 8, w: 12, x: 12, y: 7 },
      targets: [
        ['sum(rate(pulsecart_http_requests_total{status_code=~"2.."}[1m]))', '2xx'],
        ['sum(rate(pulsecart_http_requests_total{status_code=~"4.."}[1m]))', '4xx'],
        ['sum(rate(pulsecart_http_requests_total{status_code=~"5.."}[1m]))', '5xx'],
      ],
      unit: 'reqps',
      decimals: 2,
    });
    panel.fieldConfig.overrides = [
      {
        matcher: { id: 'byFrameRefID', options: 'A' },
        properties: [{ id: 'color', value: { mode: 'fixed', fixedColor: 'green' } }],
      },
      {
        matcher: { id: 'byFrameRefID', options: 'B' },
        properties: [{ id: 'color', value: { mode: 'fixed', fixedColor: 'orange' } }],
      },
      {
        matcher: { id: 'byFrameRefID', options: 'C' },
        properties: [{ id: 'color', value: { mode: 'fixed', fixedColor: 'red' } }],
      },
    ];
    return panel;
  })(),

  timeseries({
    id: 13,
    title: 'Latency percentiles (all routes)',
    description: 'p50, p95 and p99 request latency from the Prometheus histogram.',
    gridPos: { h: 8, w: 12, x: 0, y: 15 },
    targets: [
      ['histogram_quantile(0.50, sum by (le) (rate(pulsecart_http_request_duration_seconds_bucket[1m])))', 'p50'],
      ['histogram_quantile(0.95, sum by (le) (rate(pulsecart_http_request_duration_seconds_bucket[1m])))', 'p95'],
      ['histogram_quantile(0.99, sum by (le) (rate(pulsecart_http_request_duration_seconds_bucket[1m])))', 'p99'],
    ],
    unit: 's',
    decimals: 3,
    custom: lineCustom({ fillOpacity: 5 }),
  }),

  timeseries({
    id: 14,
    title: 'p95 latency by route',
    description: 'Shows which endpoints are slow. Slow API injects latency into product, order and order-lookup requests.',
    gridPos: { h: 8, w: 12, x: 12, y: 15 },
    targets: [
      [
        'histogram_quantile(0.95, sum by (le, route) (rate(pulsecart_http_request_duration_seconds_bucket[1m])))',
        '{{route}}',
      ],
    ],
    unit: 's',
    decimals: 3,
  }),

  row(20, 'Business & payments', 23),

  timeseries({
    id: 21,
    title: 'Orders per minute',
    description: 'Confirmed orders and failed order attempts (validation errors, unknown products and declined payments), stacked per minute.',
    gridPos: { h: 8, w: 8, x: 0, y: 24 },
    targets: [
      ['sum(increase(pulsecart_orders_created_total[1m]))', 'confirmed'],
      ['sum by (reason) (increase(pulsecart_orders_failed_total[1m]))', 'failed — {{reason}}'],
    ],
    unit: 'short',
    decimals: 0,
    custom: barCustom(),
  }),

  timeseries({
    id: 22,
    title: 'Payment duration p50 / p95',
    description: 'Latency of the simulated payment call. Rises during Slow API and stays low but failing during a Payment outage.',
    gridPos: { h: 8, w: 8, x: 8, y: 24 },
    targets: [
      ['histogram_quantile(0.50, sum by (le) (rate(pulsecart_payment_duration_seconds_bucket[1m])))', 'p50'],
      ['histogram_quantile(0.95, sum by (le) (rate(pulsecart_payment_duration_seconds_bucket[1m])))', 'p95'],
    ],
    unit: 's',
    decimals: 2,
  }),

  stat({
    id: 23,
    title: 'Fault injection',
    description:
      'Whether a chaos fault is active. Switch modes from the PulseCart UI. Control endpoints (/api/chaos and /api/stats) are exempt so the demo can always recover.',
    gridPos: { h: 8, w: 8, x: 16, y: 24 },
    targets: [['sum(pulsecart_chaos_enabled{mode!="normal"})', '', true]],
    unit: 'none',
    decimals: 0,
    colorMode: 'value',
    thresholds: {
      mode: 'absolute',
      steps: [
        { color: 'green', value: null },
        { color: 'red', value: 1 },
      ],
    },
    mappings: [
      {
        type: 'value',
        options: {
          0: { text: 'Nominal', color: 'green', index: 0 },
          1: { text: 'Fault injected', color: 'red', index: 1 },
        },
      },
    ],
    noValue: 'Nominal',
  }),

  row(30, 'Runtime & scrape health', 32),

  timeseries({
    id: 31,
    title: 'Node.js CPU usage',
    description: 'CPU time consumed by the app process, as a percentage of one core.',
    gridPos: { h: 8, w: 6, x: 0, y: 33 },
    targets: [
      ['100 * sum(rate(pulsecart_process_cpu_seconds_total[1m]))', 'CPU'],
    ],
    unit: 'percent',
    decimals: 2,
    custom: lineCustom({ fillOpacity: 14 }),
  }),

  timeseries({
    id: 32,
    title: 'Memory',
    description: 'Resident set size and V8 heap in use for the app process.',
    gridPos: { h: 8, w: 6, x: 6, y: 33 },
    targets: [
      ['max(pulsecart_process_resident_memory_bytes)', 'RSS'],
      ['max(pulsecart_nodejs_heap_size_used_bytes)', 'Heap used'],
    ],
    unit: 'bytes',
    custom: lineCustom({ fillOpacity: 12 }),
  }),

  timeseries({
    id: 33,
    title: 'Node.js event loop lag',
    description: 'Median and p99 event loop lag reported by the Prometheus Node.js default metrics.',
    gridPos: { h: 8, w: 6, x: 12, y: 33 },
    targets: [
      ['1000 * max(pulsecart_nodejs_eventloop_lag_p50_seconds)', 'p50'],
      ['1000 * max(pulsecart_nodejs_eventloop_lag_p99_seconds)', 'p99'],
    ],
    unit: 'ms',
    decimals: 2,
  }),

  stat({
    id: 34,
    title: 'Scrape target',
    description: 'Prometheus target health for the pulsecart job. Fires the PulseCartDown alert after 20s of failed scrapes.',
    gridPos: { h: 8, w: 6, x: 18, y: 33 },
    targets: [['min(up{job="pulsecart"})', '', true]],
    unit: 'none',
    decimals: 0,
    colorMode: 'value',
    thresholds: {
      mode: 'absolute',
      steps: [
        { color: 'red', value: null },
        { color: 'green', value: 1 },
      ],
    },
    mappings: [
      {
        type: 'value',
        options: {
          0: { text: 'Down', color: 'red', index: 0 },
          1: { text: 'Up', color: 'green', index: 1 },
        },
      },
    ],
    noValue: 'Down',
  }),
];

const dashboard = {
  uid: 'pulsecart-overview',
  title: 'PulseCart · DevOps Monitoring Demo',
  description:
    'Golden signals, latency, business metrics, chaos state and runtime health for the PulseCart demo service. Provisioned from monitoring/grafana/dashboards/pulsecart.json.',
  tags: ['pulsecart', 'prometheus', 'monitoring', 'demo'],
  timezone: 'browser',
  schemaVersion: 40,
  version: 1,
  editable: false,
  refresh: '5s',
  time: { from: 'now-15m', to: 'now' },
  graphTooltip: 1,
  liveNow: false,
  fiscalYearStartMonth: 0,
  hideControls: false,
  panels,
  templating: { list: [] },
  annotations: { list: [] },
  links: [
    dashboardLink(
      'PulseCart storefront',
      'http://localhost:8080/',
      'Open the demo UI and chaos controls',
      'bolt',
    ),
    dashboardLink(
      'Prometheus alerts',
      'http://localhost:9091/alerts',
      'Inspect firing and pending alert rules',
      'bell',
    ),
  ],
};

await mkdir(path.dirname(outputPath), { recursive: true });
await writeFile(outputPath, `${JSON.stringify(dashboard, null, 2)}\n`, 'utf8');
console.log(`Wrote ${path.relative(projectRoot, outputPath)} (${panels.length} panels)`);
