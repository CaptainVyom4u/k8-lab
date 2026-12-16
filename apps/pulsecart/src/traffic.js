import { PRODUCTS } from './domain.js';

const REQUEST_TIMEOUT_MS = 10_000;

/**
 * Built-in synthetic traffic so dashboards have something to show immediately.
 * Requests go through the real HTTP endpoints, which means they exercise the
 * exact same instrumentation path as a browser or load generator.
 */
export function startTrafficGenerator({
  baseUrl,
  intervalMs = 400,
  enabled = true,
  fetchImpl = globalThis.fetch,
  random = Math.random,
  logger = console,
  initialDelayMs = 400,
} = {}) {
  let stopped = false;
  let timer = null;
  let requestCount = 0;

  const stop = () => {
    stopped = true;
    if (timer) clearTimeout(timer);
    timer = null;
  };

  if (!enabled) {
    return { stop, get requestCount() { return 0; } };
  }

  if (typeof fetchImpl !== 'function') {
    throw new TypeError('A fetch implementation is required to generate demo traffic');
  }

  async function call(url, init = {}) {
    const response = await fetchImpl(url, {
      ...init,
      headers: { accept: 'application/json', ...(init.headers ?? {}) },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    // Drain the body so connections can be reused; we do not need the payload.
    await response.text();
    return response;
  }

  async function tick() {
    if (stopped) return;

    try {
      const roll = random();
      if (roll < 0.6) {
        await call(`${baseUrl}/api/products`);
      } else {
        const product = PRODUCTS[Math.floor(random() * PRODUCTS.length)];
        const quantity = random() < 0.2 ? 2 : 1;
        await call(`${baseUrl}/api/orders`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ productId: product.id, quantity }),
        });
      }
      requestCount += 1;
    } catch (error) {
      if (!stopped) {
        logger.warn?.(`[pulsecart] Demo traffic request failed: ${error.message}`);
      }
    } finally {
      if (!stopped) {
        // Small jitter keeps the synthetic load from looking perfectly periodic.
        timer = setTimeout(tick, intervalMs * (0.8 + random() * 0.4));
      }
    }
  }

  // Brief delay so startup logs appear before the first generated request.
  timer = setTimeout(tick, initialDelayMs);

  return { stop, get requestCount() { return requestCount; } };
}
