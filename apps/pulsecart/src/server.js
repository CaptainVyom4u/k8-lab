import { shutdownTelemetry } from './instrumentation.js';
import { createApp } from './app.js';
import { startTrafficGenerator } from './traffic.js';

function readInteger(name, fallback, { min, max }) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number.parseInt(raw, 10);
  if (!Number.isInteger(value) || value < min || value > max) {
    console.warn(
      `[pulsecart] ${name}="${raw}" is invalid (expected ${min}–${max}); using ${fallback}.`,
    );
    return fallback;
  }
  return value;
}

function readBoolean(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const normalized = raw.trim().toLowerCase();
  if (['1', 'true', 'yes', 'on'].includes(normalized)) return true;
  if (['0', 'false', 'no', 'off'].includes(normalized)) return false;
  console.warn(`[pulsecart] ${name}="${raw}" is invalid; using ${fallback}.`);
  return fallback;
}

const port = readInteger('PORT', 8080, { min: 1, max: 65535 });
const host = process.env.HOST || '0.0.0.0';
const trafficEnabled = readBoolean('DEMO_TRAFFIC_ENABLED', true);
const trafficIntervalMs = readInteger('DEMO_TRAFFIC_INTERVAL_MS', 400, {
  min: 50,
  max: 60_000,
});
const requestedChaosMode = process.env.CHAOS_MODE || 'normal';

const app = createApp({ trafficEnabled, chaosMode: requestedChaosMode });
const server = app.listen(port, host, () => {
  const address = server.address();
  const listeningPort = typeof address === 'object' && address ? address.port : port;
  const traffic = startTrafficGenerator({
    baseUrl: `http://127.0.0.1:${listeningPort}`,
    intervalMs: trafficIntervalMs,
    enabled: trafficEnabled,
    logger: console,
  });

  console.log(
    [
      `PulseCart is listening on http://localhost:${listeningPort}`,
      `  UI:              http://localhost:${listeningPort}/`,
      `  Metrics:         http://localhost:${listeningPort}/metrics`,
      `  Demo traffic:    ${trafficEnabled ? `enabled (~every ${trafficIntervalMs} ms)` : 'disabled'}`,
      `  Chaos mode:      ${app.locals.domain.chaosMode}`,
    ].join('\n'),
  );

  const shutdown = (signal) => {
    console.log(`\n[pulsecart] ${signal} received, shutting down.`);
    traffic.stop();
    server.close(async (error) => {
      if (error) {
        console.error('[pulsecart] Shutdown error', error);
        process.exit(1);
      }
      try {
        await shutdownTelemetry();
      } catch (telemetryError) {
        console.error('[pulsecart] OpenTelemetry shutdown error', telemetryError);
        process.exit(1);
      }
      process.exit(0);
    });
    // Do not let a hung connection keep the container alive forever.
    setTimeout(() => {
      console.error('[pulsecart] Forced shutdown after 5s.');
      process.exit(1);
    }, 5000).unref();
  };
  process.once('SIGINT', () => shutdown('SIGINT'));
  process.once('SIGTERM', () => shutdown('SIGTERM'));
});

server.on('error', (error) => {
  console.error(`[pulsecart] Failed to start server: ${error.message}`);
  process.exit(1);
});
