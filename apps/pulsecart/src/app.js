import path from 'node:path';
import { fileURLToPath } from 'node:url';

import express from 'express';

import {
  CHAOS_MODES,
  CHAOS_MODE_DESCRIPTIONS,
  DemoDomain,
  InvalidChaosModeError,
  PRODUCTS,
  isChaosMode,
} from './domain.js';
import { SERVICE_NAME, VERSION } from './info.js';
import { createMetrics } from './metrics.js';

const PUBLIC_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  'public',
);

// Keep infrastructure polling out of business request metrics and access logs.
const UNINSTRUMENTED_PATHS = new Set([
  '/metrics',
  '/healthz',
  '/readyz',
  '/favicon.ico',
  '/api/stats',
]);

export function normalizePath(pathname) {
  if (!pathname) return '/';
  let normalized = pathname;
  while (normalized.length > 1 && normalized.endsWith('/')) {
    normalized = normalized.slice(0, -1);
  }
  return normalized || '/';
}

/**
 * Map a request to a low-cardinality route label.
 *
 * Order IDs and other path parameters must never become label values, so this
 * intentionally mirrors the small route table rather than using req.path.
 */
export function resolveRouteLabel(method, pathname) {
  const route = normalizePath(pathname);

  if (method === 'GET') {
    if (route === '/' || route === '/index.html') return '/';
    if (route === '/api/products') return '/api/products';
    if (/^\/api\/orders\/[^/]+$/.test(route)) return '/api/orders/:id';
    if (route === '/api/chaos') return '/api/chaos';
  }

  if (method === 'POST') {
    if (route === '/api/orders') return '/api/orders';
    if (route === '/api/chaos') return '/api/chaos';
  }

  return 'unmatched';
}

export function createApp(options = {}) {
  const {
    version = VERSION,
    random = Math.random,
    sleep,
    schedule = setTimeout,
    trafficEnabled = true,
    chaosMode = 'normal',
    logger = console,
  } = options;

  const domain = options.domain ?? new DemoDomain({ random, sleep });
  const metrics = options.metrics ?? createMetrics({ version });
  const app = express();
  app.disable('x-powered-by');

  if (isChaosMode(chaosMode)) {
    domain.setChaosMode(chaosMode);
  } else {
    logger.warn?.(`[pulsecart] Ignoring invalid CHAOS_MODE "${chaosMode}", using "normal".`);
  }

  const runtime = {
    totalRequests: 0,
    serverErrors: 0,
    inFlight: 0,
    ordersCreated: 0,
    ordersFailed: 0,
    revenueCents: 0,
  };

  function publishChaosMode(mode) {
    for (const candidate of CHAOS_MODES) {
      metrics.chaosEnabled.set({ mode: candidate }, candidate === mode ? 1 : 0);
    }
  }
  publishChaosMode(domain.chaosMode);
  metrics.backgroundTrafficEnabled.set(trafficEnabled ? 1 : 0);

  // --- Infrastructure endpoints (not instrumented) --------------------------

  app.get('/metrics', async (_req, res) => {
    try {
      res.set('Content-Type', metrics.register.contentType);
      res.set('Cache-Control', 'no-store');
      res.end(await metrics.register.metrics());
    } catch (error) {
      logger.error?.('[pulsecart] Failed to render metrics', error);
      res.status(500).type('text/plain').send('Failed to render metrics\n');
    }
  });

  app.get('/healthz', (_req, res) => {
    res.json({
      status: 'ok',
      service: SERVICE_NAME,
      version,
      uptimeSeconds: Math.floor(process.uptime()),
    });
  });

  app.get('/readyz', (_req, res) => {
    res.json({ status: 'ready', service: SERVICE_NAME, version });
  });

  // --- Request instrumentation ---------------------------------------------

  app.use((req, res, next) => {
    const routePath = normalizePath(req.path);
    if (UNINSTRUMENTED_PATHS.has(routePath)) {
      next();
      return;
    }

    const startedAt = process.hrtime.bigint();
    let settled = false;
    metrics.httpRequestsInFlight.inc();
    runtime.inFlight += 1;

    const finalize = (completed) => {
      if (settled) return;
      settled = true;
      metrics.httpRequestsInFlight.dec();
      runtime.inFlight = Math.max(0, runtime.inFlight - 1);
      if (!completed) return; // client disconnected; not a completed request

      const route = resolveRouteLabel(req.method, req.path);
      const labels = { method: req.method, route, status_code: String(res.statusCode) };
      runtime.totalRequests += 1;
      if (res.statusCode >= 500) runtime.serverErrors += 1;
      metrics.httpRequestsTotal.inc(labels);
      const durationSeconds = Number(process.hrtime.bigint() - startedAt) / 1e9;
      metrics.httpRequestDuration.observe(labels, durationSeconds);

      const level = res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info';
      logger[level]?.(
        JSON.stringify({
          timestamp: new Date().toISOString(),
          level,
          service: SERVICE_NAME,
          event: 'http_request',
          method: req.method,
          route,
          status_code: res.statusCode,
          duration_ms: durationSeconds * 1000,
        }),
      );
    };

    res.once('finish', () => finalize(true));
    res.once('close', () => finalize(false));
    next();
  });

  app.use(express.json({ limit: '16kb' }));

  // --- Chaos injection ------------------------------------------------------

  app.use((req, res, next) => {
    const routePath = normalizePath(req.path);
    if (!routePath.startsWith('/api/')) {
      next();
      return;
    }

    // The control plane (/api/chaos) and the UI's telemetry feed (/api/stats)
    // are always exempt, otherwise an error storm could prevent recovery.
    if (routePath === '/api/chaos' || routePath === '/api/stats') {
      next();
      return;
    }

    if (domain.chaosMode !== 'normal') {
      res.set('X-PulseCart-Chaos', domain.chaosMode);
    }

    if (domain.chaosMode === 'slow') {
      schedule(next, domain.extraRequestLatencyMs());
      return;
    }

    if (domain.shouldInjectError()) {
      res.status(503).json({
        error: 'Chaos engineering: injected upstream failure',
        code: 'INJECTED_FAILURE',
        chaosMode: domain.chaosMode,
      });
      return;
    }

    next();
  });

  // --- UI and API -----------------------------------------------------------

  app.use(express.static(PUBLIC_DIR, { index: 'index.html' }));

  app.get('/api/products', (_req, res) => {
    res.json({ products: PRODUCTS, currency: 'USD' });
  });

  app.post('/api/orders', async (req, res, next) => {
    let orderStarted = false;
    try {
      const body = req.body ?? {};
      const { productId, quantity = 1 } = body;
      const product = typeof productId === 'string' ? domain.findProduct(productId) : null;

      if (!product) {
        metrics.ordersFailed.inc({ reason: 'unknown_product' });
        runtime.ordersFailed += 1;
        res.status(404).json({
          error: 'Unknown product',
          code: 'UNKNOWN_PRODUCT',
          productId: productId ?? null,
        });
        return;
      }

      if (!Number.isInteger(quantity) || quantity < 1 || quantity > 10) {
        metrics.ordersFailed.inc({ reason: 'invalid_quantity' });
        runtime.ordersFailed += 1;
        res.status(400).json({
          error: 'quantity must be an integer between 1 and 10',
          code: 'INVALID_QUANTITY',
        });
        return;
      }

      metrics.ordersInProgress.inc();
      orderStarted = true;
      const result = await domain.processOrder({ product, quantity });

      if (!result.ok) {
        metrics.paymentDuration.observe({ result: 'failure' }, result.durationSeconds);
        metrics.ordersFailed.inc({ reason: result.reason });
        runtime.ordersFailed += 1;
        res.status(502).json({
          error: 'Payment provider declined the transaction',
          code: 'PAYMENT_DECLINED',
          chaosMode: domain.chaosMode,
        });
        return;
      }

      metrics.paymentDuration.observe({ result: 'success' }, result.durationSeconds);
      metrics.ordersCreated.inc();
      metrics.revenueCents.inc(result.order.totalCents);
      runtime.ordersCreated += 1;
      runtime.revenueCents += result.order.totalCents;
      res.status(201).json({ order: result.order });
    } catch (error) {
      next(error);
    } finally {
      if (orderStarted) metrics.ordersInProgress.dec();
    }
  });

  app.get('/api/orders/:id', (req, res) => {
    const order = domain.getOrder(req.params.id);
    if (!order) {
      res.status(404).json({ error: 'Order not found', code: 'ORDER_NOT_FOUND' });
      return;
    }
    res.json({ order });
  });

  app.get('/api/chaos', (_req, res) => {
    res.json({
      mode: domain.chaosMode,
      availableModes: CHAOS_MODES,
      descriptions: CHAOS_MODE_DESCRIPTIONS,
    });
  });

  app.post('/api/chaos', (req, res) => {
    const { mode } = req.body ?? {};
    if (typeof mode !== 'string' || !isChaosMode(mode)) {
      res.status(400).json({
        error: 'Unknown chaos mode',
        code: 'INVALID_CHAOS_MODE',
        availableModes: CHAOS_MODES,
      });
      return;
    }

    try {
      const { previous, current } = domain.setChaosMode(mode);
      publishChaosMode(current);
      res.json({
        mode: current,
        previous,
        availableModes: CHAOS_MODES,
        descriptions: CHAOS_MODE_DESCRIPTIONS,
      });
    } catch (error) {
      if (error instanceof InvalidChaosModeError) {
        res.status(400).json({ error: error.message, code: 'INVALID_CHAOS_MODE' });
        return;
      }
      throw error;
    }
  });

  app.get('/api/stats', (_req, res) => {
    res.json({
      service: SERVICE_NAME,
      version,
      uptimeSeconds: Math.floor(process.uptime()),
      chaosMode: domain.chaosMode,
      availableModes: CHAOS_MODES,
      descriptions: CHAOS_MODE_DESCRIPTIONS,
      trafficEnabled: Boolean(trafficEnabled),
      telemetry: {
        requestsTotal: runtime.totalRequests,
        serverErrors: runtime.serverErrors,
        inFlight: runtime.inFlight,
        ordersCreated: runtime.ordersCreated,
        ordersFailed: runtime.ordersFailed,
        revenueCents: runtime.revenueCents,
      },
    });
  });

  // JSON 404 for unknown API routes; everything else is a plain 404.
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API route not found', code: 'NOT_FOUND' });
  });

  app.use((_req, res) => {
    res.status(404).type('text/plain').send('Not found\n');
  });

  // Central error handler: JSON parse failures are client errors, everything
  // else is logged and reported without leaking a stack trace.
  app.use((error, _req, res, next) => {
    if (res.headersSent) {
      next(error);
      return;
    }

    if (error?.type === 'entity.parse.failed') {
      res.status(400).json({ error: 'Invalid JSON body', code: 'INVALID_JSON' });
      return;
    }

    if (error?.type === 'entity.too.large') {
      res.status(413).json({ error: 'Request body too large', code: 'PAYLOAD_TOO_LARGE' });
      return;
    }

    logger.error?.('[pulsecart] Unhandled request error', error);
    res.status(500).json({ error: 'Internal server error', code: 'INTERNAL_ERROR' });
  });

  app.locals.domain = domain;
  app.locals.metrics = metrics;
  app.locals.runtime = runtime;

  return app;
}
