/**
 * PulseCart's "business" layer. It is deliberately tiny and in-memory: the
 * point of this service is observability, not commerce.
 */

export const PRODUCTS = Object.freeze([
  {
    id: 'mech-keyboard',
    name: 'Mechanical Keyboard',
    category: 'Peripherals',
    priceCents: 12900,
    emoji: '⌨️',
    blurb: 'Tactile switches, hot-swappable, 75% layout.',
  },
  {
    id: 'noise-cancelling-headphones',
    name: 'Noise-cancelling Headphones',
    category: 'Audio',
    priceCents: 19900,
    emoji: '🎧',
    blurb: 'Focus mode for incident calls.',
  },
  {
    id: 'usb-c-dock',
    name: 'USB-C Dock',
    category: 'Desk',
    priceCents: 14900,
    emoji: '🔌',
    blurb: 'One cable for displays, network and power.',
  },
  {
    id: '4k-webcam',
    name: '4K Webcam',
    category: 'Video',
    priceCents: 8900,
    emoji: '📷',
    blurb: 'Sharp standups, even in a dark room.',
  },
  {
    id: 'laptop-stand',
    name: 'Laptop Stand',
    category: 'Desk',
    priceCents: 5900,
    emoji: '💻',
    blurb: 'Aluminium riser with adjustable height.',
  },
  {
    id: 'desk-lamp',
    name: 'Desk Lamp',
    category: 'Desk',
    priceCents: 4900,
    emoji: '💡',
    blurb: 'Warm, dimmable light for late deploys.',
  },
]);

export const CHAOS_MODES = Object.freeze([
  'normal',
  'slow',
  'error_storm',
  'payment_outage',
]);

export const CHAOS_MODE_DESCRIPTIONS = Object.freeze({
  normal: 'All endpoints and the payment provider behave normally.',
  slow: 'API calls wait an extra 250–600 ms and payments take 600–1200 ms longer.',
  error_storm: 'About 40% of product and order traffic fails with HTTP 503.',
  payment_outage: 'About 80% of payment attempts are declined (HTTP 502).',
});

export const ERROR_STORM_PROBABILITY = 0.4;
export const PAYMENT_FAILURE_PROBABILITY = 0.8;

const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function isChaosMode(value) {
  return CHAOS_MODES.includes(value);
}

export class InvalidChaosModeError extends Error {
  constructor(mode) {
    super(`Unknown chaos mode: ${String(mode)}`);
    this.name = 'InvalidChaosModeError';
    this.mode = mode;
  }
}

export class DemoDomain {
  /**
   * `random` and `sleep` are injectable so tests can be deterministic and
   * instant. Production uses Math.random and a real timer.
   */
  constructor({ random = Math.random, sleep = defaultSleep } = {}) {
    this.random = random;
    this.sleep = sleep;
    this.chaosMode = 'normal';
    this.orders = new Map();
    this.nextOrderId = 1001;
  }

  findProduct(productId) {
    return PRODUCTS.find((product) => product.id === productId) ?? null;
  }

  getOrder(orderId) {
    return this.orders.get(orderId) ?? null;
  }

  setChaosMode(mode) {
    if (!isChaosMode(mode)) {
      throw new InvalidChaosModeError(mode);
    }
    const previous = this.chaosMode;
    this.chaosMode = mode;
    return { previous, current: mode };
  }

  /** Extra latency for an API request while in `slow` mode. */
  extraRequestLatencyMs() {
    return 250 + this.random() * 350;
  }

  /** Whether an API request should be failed while in `error_storm` mode. */
  shouldInjectError() {
    return this.chaosMode === 'error_storm' && this.random() < ERROR_STORM_PROBABILITY;
  }

  /**
   * Simulates a payment call and, on success, creates an order.
   * Returns the payment duration so routes can record it in a histogram.
   */
  async processOrder({ product, quantity }) {
    const baseMs = 50 + this.random() * 100;
    const slowExtraMs = this.chaosMode === 'slow' ? 600 + this.random() * 600 : 0;

    const startedAt = process.hrtime.bigint();
    await this.sleep(baseMs + slowExtraMs);
    const durationSeconds = Number(process.hrtime.bigint() - startedAt) / 1e9;

    if (
      this.chaosMode === 'payment_outage' &&
      this.random() < PAYMENT_FAILURE_PROBABILITY
    ) {
      return { ok: false, reason: 'payment_declined', durationSeconds };
    }

    const order = {
      id: `ord_${this.nextOrderId++}`,
      productId: product.id,
      productName: product.name,
      quantity,
      totalCents: product.priceCents * quantity,
      currency: 'USD',
      status: 'confirmed',
      createdAt: new Date().toISOString(),
    };
    this.orders.set(order.id, order);

    return { ok: true, order, durationSeconds };
  }
}
