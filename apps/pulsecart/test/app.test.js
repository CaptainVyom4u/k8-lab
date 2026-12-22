import assert from 'node:assert/strict';
import test from 'node:test';

import { createApp } from '../src/app.js';
import { startTrafficGenerator } from '../src/traffic.js';

const silentLogger = { warn() {}, error() {} };

async function startApp(t, overrides = {}) {
  const app = createApp({
    trafficEnabled: false,
    logger: silentLogger,
    sleep: async () => {},
    schedule: (callback) => setImmediate(callback),
    ...overrides,
  });

  const server = await new Promise((resolve, reject) => {
    const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
    instance.once('error', reject);
  });
  const { port } = server.address();
  t.after(
    () =>
      new Promise((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections?.();
      }),
  );

  return {
    app,
    server,
    baseUrl: `http://127.0.0.1:${port}`,
  };
}

async function scrape({ baseUrl }) {
  const response = await fetch(`${baseUrl}/metrics`);
  assert.equal(response.status, 200);
  return response.text();
}

/**
 * Minimal Prometheus text-format parser for assertions. Label order is an
 * implementation detail of the client library, so tests match label sets
 * rather than raw lines.
 */
function metricSamples(metrics) {
  const samples = [];
  for (const line of metrics.split('\n')) {
    if (!line || line.startsWith('#')) continue;
    const match = line.match(
      /^([a-zA-Z_:][a-zA-Z0-9_:]*)(?:\{(.*)\})?\s+(\S+)(?:\s+\S+)?$/,
    );
    if (!match) continue;

    const labels = {};
    const labelPattern = /([a-zA-Z_][a-zA-Z0-9_]*)="((?:\\.|[^"\\])*)"/g;
    let labelMatch;
    while ((labelMatch = labelPattern.exec(match[2] ?? '')) !== null) {
      labels[labelMatch[1]] = labelMatch[2]
        .replace(/\\"/g, '"')
        .replace(/\\\\/g, '\\');
    }

    samples.push({ name: match[1], labels, value: Number(match[3]) });
  }
  return samples;
}

function metricValue(metrics, name, labels = {}) {
  const sample = metricSamples(metrics).find(
    (candidate) =>
      candidate.name === name &&
      Object.entries(labels).every(([key, value]) => candidate.labels[key] === value),
  );
  return sample?.value;
}

async function postJson({ baseUrl }, path, body) {
  const response = await fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const payload = await response.json();
  return { response, payload };
}

test('health endpoints work and infrastructure requests stay out of the metrics', async (t) => {
  const ctx = await startApp(t);

  for (const path of ['/healthz', '/readyz']) {
    const response = await fetch(`${ctx.baseUrl}${path}`);
    assert.equal(response.status, 200);
    const payload = await response.json();
    assert.match(payload.status, /^(ok|ready)$/);
  }

  let metrics = await scrape(ctx);
  assert.equal(
    metricSamples(metrics).filter((sample) => sample.name === 'pulsecart_http_requests_total')
      .length,
    0,
  );

  const products = await fetch(`${ctx.baseUrl}/api/products`);
  assert.equal(products.status, 200);

  metrics = await scrape(ctx);
  assert.match(metrics, /^# TYPE pulsecart_http_requests_total counter$/m);
  assert.equal(
    metricValue(metrics, 'pulsecart_http_requests_total', {
      method: 'GET',
      route: '/api/products',
      status_code: '200',
      app: 'pulsecart',
    }),
    1,
  );
  assert.equal(
    metricValue(metrics, 'pulsecart_http_requests_total', { route: '/metrics' }),
    undefined,
  );
  assert.equal(
    metricValue(metrics, 'pulsecart_http_requests_total', { route: '/healthz' }),
    undefined,
  );
  assert.match(metrics, /^# TYPE pulsecart_http_request_duration_seconds histogram$/m);
  assert.match(metrics, /^# TYPE pulsecart_process_cpu_seconds_total counter$/m);
  assert.match(metrics, /^# TYPE pulsecart_nodejs_heap_size_used_bytes gauge$/m);
});

test('completed business requests emit safe structured access logs', async (t) => {
  const logLines = [];
  const captureLog = (line) => logLines.push(line);
  const ctx = await startApp(t, {
    logger: { info: captureLog, warn: captureLog, error: captureLog },
  });

  const successfulResponse = await fetch(
    `${ctx.baseUrl}/api/products?access_token=private-query-value`,
  );
  assert.equal(successfulResponse.status, 200);
  const response = await fetch(
    `${ctx.baseUrl}/api/orders/private-order-id?access_token=private-query-value`,
  );
  assert.equal(response.status, 404);
  assert.equal((await fetch(`${ctx.baseUrl}/metrics`)).status, 200);
  const errorCtx = await startApp(t, {
    logger: { info: captureLog, warn: captureLog, error: captureLog },
    chaosMode: 'error_storm',
  });
  assert.equal((await fetch(`${errorCtx.baseUrl}/api/products`)).status, 503);
  assert.equal(logLines.length, 3);

  const records = logLines.map((line) => JSON.parse(line));
  assert.deepEqual(records.map(({ level }) => level), ['info', 'warn', 'error']);
  assert.deepEqual(records.map(({ status_code }) => status_code), [200, 404, 503]);
  assert.equal(records[0].service, 'pulsecart');
  assert.equal(records[0].event, 'http_request');
  assert.equal(records[0].route, '/api/products');
  assert.equal(records[1].route, '/api/orders/:id');
  for (const record of records) {
    assert.equal(record.method, 'GET');
    assert.equal(record.timestamp, new Date(record.timestamp).toISOString());
    assert.ok(Number.isFinite(record.duration_ms) && record.duration_ms >= 0);
  }
  assert.doesNotMatch(JSON.stringify(records), /private-order-id|private-query-value/);
});

test('product catalog is returned as JSON', async (t) => {
  const ctx = await startApp(t);
  const response = await fetch(`${ctx.baseUrl}/api/products`);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /application\/json/);
  const payload = await response.json();
  assert.equal(payload.currency, 'USD');
  assert.equal(payload.products.length, 6);
  assert.deepEqual(
    payload.products.map((product) => product.id),
    [
      'mech-keyboard',
      'noise-cancelling-headphones',
      'usb-c-dock',
      '4k-webcam',
      'laptop-stand',
      'desk-lamp',
    ],
  );
  for (const product of payload.products) {
    assert.equal(typeof product.name, 'string');
    assert.equal(typeof product.priceCents, 'number');
    assert.ok(product.priceCents > 0);
  }
});

test('successful orders update business counters and bind metrics to templates', async (t) => {
  const ctx = await startApp(t, { random: () => 0.5 });

  const { response, payload } = await postJson(ctx, '/api/orders', {
    productId: 'usb-c-dock',
    quantity: 2,
  });
  assert.equal(response.status, 201);
  assert.match(payload.order.id, /^ord_\d+$/);
  assert.equal(payload.order.productId, 'usb-c-dock');
  assert.equal(payload.order.quantity, 2);
  assert.equal(payload.order.totalCents, 29800);
  assert.equal(payload.order.status, 'confirmed');

  const orderId = payload.order.id;
  const lookup = await fetch(`${ctx.baseUrl}/api/orders/${orderId}`);
  assert.equal(lookup.status, 200);
  assert.equal((await lookup.json()).order.id, orderId);
  assert.equal((await fetch(`${ctx.baseUrl}/api/orders/does-not-exist`)).status, 404);

  const metrics = await scrape(ctx);
  assert.equal(metricValue(metrics, 'pulsecart_orders_created_total'), 1);
  assert.equal(metricValue(metrics, 'pulsecart_revenue_cents_total'), 29800);
  assert.equal(metricValue(metrics, 'pulsecart_orders_in_progress'), 0);
  assert.equal(
    metricValue(metrics, 'pulsecart_payment_duration_seconds_count', { result: 'success' }),
    1,
  );
  assert.equal(
    metricValue(metrics, 'pulsecart_http_requests_total', {
      method: 'POST',
      route: '/api/orders',
      status_code: '201',
    }),
    1,
  );

  // Order IDs must never become Prometheus label values.
  assert.equal(
    metricValue(metrics, 'pulsecart_http_requests_total', {
      method: 'GET',
      route: '/api/orders/:id',
      status_code: '200',
    }),
    1,
  );
  assert.equal(
    metricValue(metrics, 'pulsecart_http_requests_total', {
      method: 'GET',
      route: '/api/orders/:id',
      status_code: '404',
    }),
    1,
  );
  assert.doesNotMatch(metrics, new RegExp(orderId));
  assert.doesNotMatch(metrics, /does-not-exist/);

  const stats = await (await fetch(`${ctx.baseUrl}/api/stats`)).json();
  assert.equal(stats.telemetry.ordersCreated, 1);
  assert.equal(stats.telemetry.ordersFailed, 0);
  assert.equal(stats.telemetry.revenueCents, 29800);
});

test('invalid orders are rejected and counted with reasons', async (t) => {
  const ctx = await startApp(t, { random: () => 0.5 });

  const unknown = await postJson(ctx, '/api/orders', { productId: 'not-a-product' });
  assert.equal(unknown.response.status, 404);
  assert.equal(unknown.payload.code, 'UNKNOWN_PRODUCT');

  const badQuantity = await postJson(ctx, '/api/orders', {
    productId: 'usb-c-dock',
    quantity: 0,
  });
  assert.equal(badQuantity.response.status, 400);
  assert.equal(badQuantity.payload.code, 'INVALID_QUANTITY');

  const fractional = await postJson(ctx, '/api/orders', {
    productId: 'usb-c-dock',
    quantity: 1.5,
  });
  assert.equal(fractional.response.status, 400);
  assert.equal(fractional.payload.code, 'INVALID_QUANTITY');

  const malformed = await fetch(`${ctx.baseUrl}/api/orders`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{"productId":',
  });
  assert.equal(malformed.status, 400);
  assert.equal((await malformed.json()).code, 'INVALID_JSON');

  const metrics = await scrape(ctx);
  assert.equal(
    metricValue(metrics, 'pulsecart_orders_failed_total', { reason: 'unknown_product' }),
    1,
  );
  assert.equal(
    metricValue(metrics, 'pulsecart_orders_failed_total', { reason: 'invalid_quantity' }),
    2,
  );
  assert.equal(metricValue(metrics, 'pulsecart_orders_created_total') ?? 0, 0);
  assert.equal(
    metricValue(metrics, 'pulsecart_http_requests_total', {
      method: 'POST',
      route: '/api/orders',
      status_code: '404',
    }),
    1,
  );
});

test('chaos mode can be listed, switched and validated; the gauge is one-hot', async (t) => {
  const ctx = await startApp(t);

  const initial = await (await fetch(`${ctx.baseUrl}/api/chaos`)).json();
  assert.equal(initial.mode, 'normal');
  assert.deepEqual(initial.availableModes, ['normal', 'slow', 'error_storm', 'payment_outage']);

  const switched = await postJson(ctx, '/api/chaos', { mode: 'slow' });
  assert.equal(switched.response.status, 200);
  assert.equal(switched.payload.mode, 'slow');
  assert.equal(switched.payload.previous, 'normal');

  const invalid = await postJson(ctx, '/api/chaos', { mode: 'meteor-strike' });
  assert.equal(invalid.response.status, 400);
  assert.equal(invalid.payload.code, 'INVALID_CHAOS_MODE');
  assert.equal((await (await fetch(`${ctx.baseUrl}/api/chaos`)).json()).mode, 'slow');

  let metrics = await scrape(ctx);
  assert.equal(metricValue(metrics, 'pulsecart_chaos_enabled', { mode: 'normal' }), 0);
  assert.equal(metricValue(metrics, 'pulsecart_chaos_enabled', { mode: 'slow' }), 1);
  assert.equal(metricValue(metrics, 'pulsecart_chaos_enabled', { mode: 'error_storm' }), 0);
  assert.equal(metricValue(metrics, 'pulsecart_chaos_enabled', { mode: 'payment_outage' }), 0);

  const reset = await postJson(ctx, '/api/chaos', { mode: 'normal' });
  assert.equal(reset.response.status, 200);
  assert.equal(reset.payload.previous, 'slow');

  metrics = await scrape(ctx);
  assert.equal(metricValue(metrics, 'pulsecart_chaos_enabled', { mode: 'normal' }), 1);
  assert.equal(metricValue(metrics, 'pulsecart_chaos_enabled', { mode: 'slow' }), 0);
  assert.equal(metricValue(metrics, 'pulsecart_background_traffic_enabled'), 0);
});

test('error storm injects 503s but leaves chaos controls and stats available', async (t) => {
  // A constant low random value forces the 40% error injection and the payment
  // failure branch, while staying deterministic.
  const ctx = await startApp(t, { random: () => 0.01 });

  const entered = await postJson(ctx, '/api/chaos', { mode: 'error_storm' });
  assert.equal(entered.response.status, 200);
  assert.equal(entered.payload.mode, 'error_storm');

  const failedProduct = await fetch(`${ctx.baseUrl}/api/products`);
  assert.equal(failedProduct.status, 503);
  assert.equal(failedProduct.headers.get('x-pulsecart-chaos'), 'error_storm');
  assert.equal((await failedProduct.json()).code, 'INJECTED_FAILURE');

  const failedOrder = await postJson(ctx, '/api/orders', { productId: 'usb-c-dock' });
  assert.equal(failedOrder.response.status, 503);
  assert.equal(failedOrder.payload.code, 'INJECTED_FAILURE');

  const stats = await fetch(`${ctx.baseUrl}/api/stats`);
  assert.equal(stats.status, 200);
  assert.equal((await stats.json()).chaosMode, 'error_storm');

  // The control plane is exempt, so returning to normal always works.
  const escaped = await postJson(ctx, '/api/chaos', { mode: 'normal' });
  assert.equal(escaped.response.status, 200);
  assert.equal(escaped.payload.mode, 'normal');
  assert.equal((await fetch(`${ctx.baseUrl}/api/products`)).status, 200);

  const metrics = await scrape(ctx);
  assert.equal(
    metricValue(metrics, 'pulsecart_http_requests_total', {
      method: 'GET',
      route: '/api/products',
      status_code: '503',
    }),
    1,
  );
  assert.equal(
    metricValue(metrics, 'pulsecart_http_requests_total', {
      method: 'GET',
      route: '/api/products',
      status_code: '200',
    }),
    1,
  );
  assert.equal(
    metricValue(metrics, 'pulsecart_http_requests_total', {
      method: 'POST',
      route: '/api/orders',
      status_code: '503',
    }),
    1,
  );
  // The stats feed is intentionally not instrumented.
  assert.equal(
    metricValue(metrics, 'pulsecart_http_requests_total', { route: '/api/stats' }),
    undefined,
  );
});

test('slow mode adds request latency to product and order traffic', async (t) => {
  const delays = [];
  const ctx = await startApp(t, {
    random: () => 0.5,
    schedule: (callback, ms) => {
      delays.push(ms);
      setImmediate(callback);
    },
  });

  assert.equal((await postJson(ctx, '/api/chaos', { mode: 'slow' })).response.status, 200);

  const products = await fetch(`${ctx.baseUrl}/api/products`);
  assert.equal(products.status, 200);
  assert.equal(products.headers.get('x-pulsecart-chaos'), 'slow');

  const order = await postJson(ctx, '/api/orders', { productId: 'desk-lamp', quantity: 1 });
  assert.equal(order.response.status, 201);
  assert.equal(order.payload.order.totalCents, 4900);

  // 250 + random(0.5) * 350 = 425 ms for each chaos-delayed request.
  assert.deepEqual(delays, [425, 425]);

  const stats = await fetch(`${ctx.baseUrl}/api/stats`);
  assert.equal(stats.status, 200);
  assert.equal((await stats.json()).chaosMode, 'slow');

  const metrics = await scrape(ctx);
  assert.equal(metricValue(metrics, 'pulsecart_orders_created_total'), 1);
});

test('payment outage declines payments with 502 and records failed orders', async (t) => {
  const ctx = await startApp(t, { random: () => 0.01 });

  assert.equal(
    (await postJson(ctx, '/api/chaos', { mode: 'payment_outage' })).response.status,
    200,
  );

  const { response, payload } = await postJson(ctx, '/api/orders', {
    productId: 'mech-keyboard',
    quantity: 1,
  });
  assert.equal(response.status, 502);
  assert.equal(payload.code, 'PAYMENT_DECLINED');
  assert.equal(response.headers.get('x-pulsecart-chaos'), 'payment_outage');

  const metrics = await scrape(ctx);
  assert.equal(
    metricValue(metrics, 'pulsecart_orders_failed_total', { reason: 'payment_declined' }),
    1,
  );
  assert.equal(
    metricValue(metrics, 'pulsecart_payment_duration_seconds_count', { result: 'failure' }),
    1,
  );
  assert.equal(metricValue(metrics, 'pulsecart_orders_in_progress'), 0);
  assert.equal(metricValue(metrics, 'pulsecart_orders_created_total') ?? 0, 0);
  assert.equal(metricValue(metrics, 'pulsecart_revenue_cents_total') ?? 0, 0);
});

test('unknown routes are capped at an unmatched route label', async (t) => {
  const ctx = await startApp(t);

  const apiMiss = await fetch(`${ctx.baseUrl}/api/not-a-route`);
  assert.equal(apiMiss.status, 404);
  assert.equal((await apiMiss.json()).code, 'NOT_FOUND');
  const pageMiss = await fetch(`${ctx.baseUrl}/no-such-page`);
  assert.equal(pageMiss.status, 404);

  const metrics = await scrape(ctx);
  assert.equal(
    metricValue(metrics, 'pulsecart_http_requests_total', {
      method: 'GET',
      route: 'unmatched',
      status_code: '404',
    }),
    2,
  );
  assert.doesNotMatch(metrics, /not-a-route/);
  assert.doesNotMatch(metrics, /no-such-page/);
});

test('the built-in traffic generator calls real endpoints and stops cleanly', async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    return { text: async () => '' };
  };

  const productsOnly = startTrafficGenerator({
    baseUrl: 'http://pulsecart.test',
    intervalMs: 20,
    fetchImpl,
    random: () => 0.1,
    logger: silentLogger,
    initialDelayMs: 0,
  });
  await new Promise((resolve) => setTimeout(resolve, 120));
  productsOnly.stop();
  const stoppedAt = calls.length;
  await new Promise((resolve) => setTimeout(resolve, 80));

  assert.ok(calls.length >= 2);
  assert.equal(calls.length, stoppedAt);
  assert.ok(calls.every((call) => call.url.endsWith('/api/products')));

  const orderCalls = [];
  const orderGenerator = startTrafficGenerator({
    baseUrl: 'http://pulsecart.test',
    intervalMs: 20,
    fetchImpl: async (url, init) => {
      orderCalls.push({ url, init });
      return { text: async () => '' };
    },
    random: () => 0.7,
    logger: silentLogger,
    initialDelayMs: 0,
  });
  await new Promise((resolve) => setTimeout(resolve, 120));
  orderGenerator.stop();

  assert.ok(orderCalls.length >= 1);
  const orderCall = orderCalls.find((call) => call.url.endsWith('/api/orders'));
  assert.ok(orderCall);
  assert.equal(orderCall.init.method, 'POST');
  assert.match(orderCall.init.headers['content-type'], /application\/json/);
  const body = JSON.parse(orderCall.init.body);
  assert.equal(body.productId, 'laptop-stand');
  assert.ok(Number.isInteger(body.quantity));
  assert.equal(orderCall.init.signal instanceof AbortSignal, true);

  const disabledCalls = [];
  const disabled = startTrafficGenerator({
    baseUrl: 'http://pulsecart.test',
    enabled: false,
    fetchImpl: async (url) => {
      disabledCalls.push(url);
      return { text: async () => '' };
    },
    random: () => 0.1,
    logger: silentLogger,
  });
  await new Promise((resolve) => setTimeout(resolve, 80));
  disabled.stop();
  assert.equal(disabledCalls.length, 0);
  assert.equal(disabled.requestCount, 0);
});
