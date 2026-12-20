#!/usr/bin/env node
/**
 * Simple open-loop HTTP load generator for making the dashboards move faster.
 * No dependencies; requires Node.js 22+ for global fetch.
 *
 * Examples:
 *   npm run load
 *   npm run load -- --rps 40 --duration 60 --orders 0.4
 *   npm run load -- --url http://localhost:8080 --rps 100 --duration 30
 */
import { PRODUCTS } from '../src/domain.js';

const HELP = `
PulseCart load generator

Usage:
  npm run load -- [options]

Options:
  --url <url>          Base URL of the app (default: http://localhost:8080)
  --rps <number>       Requests per second (default: 20, max: 500)
  --duration <seconds> How long to send traffic (default: 30, max: 3600)
  --orders <fraction>  Share of requests that attempt an order (default: 0.3)
  --help               Show this message

Environment defaults: TARGET_URL, RPS, DURATION_SECONDS, ORDER_RATIO
`;

function parseNumber(raw, name, { min, max }) {
  const value = Number(raw);
  if (!Number.isFinite(value) || value < min || value > max) {
    throw new Error(`${name} must be a number between ${min} and ${max} (got "${raw}")`);
  }
  return value;
}

function parseArgs(argv) {
  const options = {
    help: false,
    url: process.env.TARGET_URL || 'http://localhost:8080',
    rps: process.env.RPS ?? '20',
    duration: process.env.DURATION_SECONDS ?? '30',
    orders: process.env.ORDER_RATIO ?? '0.3',
  };

  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === '--help' || argument === '-h') {
      options.help = true;
      continue;
    }

    const equalsIndex = argument.indexOf('=');
    const name = equalsIndex === -1 ? argument : argument.slice(0, equalsIndex);
    const inlineValue = equalsIndex === -1 ? undefined : argument.slice(equalsIndex + 1);
    const value = inlineValue ?? argv[index + 1];

    if (name === '--url' || name === '--rps' || name === '--duration' || name === '--orders') {
      if (value === undefined) {
        throw new Error(`Missing value for ${name}`);
      }
      if (inlineValue === undefined) index += 1;
      const key = name.slice(2);
      options[key] = value;
      continue;
    }

    throw new Error(`Unknown argument: ${argument}`);
  }

  if (options.help) return options;

  return {
    help: false,
    url: String(options.url).replace(/\/+$/, ''),
    rps: parseNumber(options.rps, '--rps', { min: 1, max: 500 }),
    duration: parseNumber(options.duration, '--duration', { min: 1, max: 3600 }),
    orders: parseNumber(options.orders, '--orders', { min: 0, max: 1 }),
  };
}

function percentile(sortedValues, p) {
  if (sortedValues.length === 0) return null;
  const index = Math.min(
    sortedValues.length - 1,
    Math.max(0, Math.ceil((p / 100) * sortedValues.length) - 1),
  );
  return sortedValues[index];
}

function formatMs(value) {
  return value === null ? 'n/a' : `${value.toFixed(1)}ms`;
}

function statusGroup(status) {
  if (status >= 200 && status < 300) return '2xx';
  if (status >= 400 && status < 500) return '4xx';
  if (status >= 500 && status < 600) return '5xx';
  return 'other';
}

async function main() {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`Error: ${error.message}\n${HELP}`);
    process.exitCode = 1;
    return;
  }

  if (options.help) {
    console.log(HELP.trim());
    return;
  }

  try {
    const health = await fetch(`${options.url}/healthz`, {
      signal: AbortSignal.timeout(3000),
    });
    await health.text();
    if (!health.ok) throw new Error(`HTTP ${health.status}`);
  } catch (error) {
    console.error(`Cannot reach ${options.url}/healthz: ${error.message}`);
    console.error('Deploy PulseCart with ./scripts/deploy-pulsecart.sh from the repository root.');
    process.exitCode = 1;
    return;
  }

  console.log('PulseCart load generator');
  console.log(`  target:   ${options.url}`);
  console.log(`  rate:     ${options.rps} req/s for ${options.duration}s`);
  console.log(
    `  mix:      ${Math.round((1 - options.orders) * 100)}% products, ${Math.round(
      options.orders * 100,
    )}% order attempts`,
  );
  console.log('');

  const intervalMs = 1000 / options.rps;
  const startedAt = Date.now();
  const stats = {
    sent: 0,
    completed: 0,
    networkErrors: 0,
    groups: { '2xx': 0, '4xx': 0, '5xx': 0, other: 0 },
    latencies: [],
  };
  const pending = new Set();
  let scheduleTimer = null;
  let progressTimer = null;
  let stopping = false;

  async function sendOne() {
    stats.sent += 1;
    const isOrder = Math.random() < options.orders;
    const product = PRODUCTS[Math.floor(Math.random() * PRODUCTS.length)];
    const url = isOrder ? `${options.url}/api/orders` : `${options.url}/api/products`;
    const init = isOrder
      ? {
          method: 'POST',
          headers: { 'content-type': 'application/json', accept: 'application/json' },
          body: JSON.stringify({
            productId: product.id,
            quantity: Math.random() < 0.2 ? 2 : 1,
          }),
        }
      : { headers: { accept: 'application/json' } };

    const requestStartedAt = process.hrtime.bigint();
    try {
      const response = await fetch(url, {
        ...init,
        signal: AbortSignal.timeout(15_000),
      });
      await response.arrayBuffer();
      const elapsedMs = Number(process.hrtime.bigint() - requestStartedAt) / 1e6;
      stats.completed += 1;
      stats.latencies.push(elapsedMs);
      stats.groups[statusGroup(response.status)] += 1;
    } catch {
      stats.networkErrors += 1;
    }
  }

  function printSummary() {
    const elapsedSeconds = Math.max(0.001, (Date.now() - startedAt) / 1000);
    const sortedLatencies = [...stats.latencies].sort((a, b) => a - b);
    const p50 = percentile(sortedLatencies, 50);
    const p95 = percentile(sortedLatencies, 95);
    const p99 = percentile(sortedLatencies, 99);

    console.log('');
    console.log(
      `Done: ${stats.sent} sent, ${stats.completed} completed in ${elapsedSeconds.toFixed(
        1,
      )}s (${(stats.completed / elapsedSeconds).toFixed(1)} req/s completed)`,
    );
    console.log(
      `  responses:   2xx=${stats.groups['2xx']} 4xx=${stats.groups['4xx']} 5xx=${stats.groups['5xx']} other=${stats.groups.other}`,
    );
    console.log(`  network errors / timeouts: ${stats.networkErrors}`);
    console.log(`  latency:     p50=${formatMs(p50)} p95=${formatMs(p95)} p99=${formatMs(p99)}`);
    console.log('  next:        open Grafana and compare this run with the previous one.');
    if (stats.completed === 0) process.exitCode = 1;
  }

  function stop(signal) {
    if (stopping) return;
    stopping = true;
    clearInterval(scheduleTimer);
    clearInterval(progressTimer);
    if (signal) console.log(`\n${signal} received — waiting for ${pending.size} in-flight request(s).`);
    Promise.allSettled([...pending]).then(printSummary);
  }

  process.once('SIGINT', () => stop('SIGINT'));
  process.once('SIGTERM', () => stop('SIGTERM'));

  scheduleTimer = setInterval(() => {
    if (stopping) return;
    if (Date.now() - startedAt >= options.duration * 1000) {
      stop();
      return;
    }
    const request = sendOne().finally(() => pending.delete(request));
    pending.add(request);
  }, intervalMs);

  progressTimer = setInterval(() => {
    if (stopping) return;
    const elapsed = ((Date.now() - startedAt) / 1000).toFixed(0);
    const sortedLatencies = [...stats.latencies].sort((a, b) => a - b);
    console.log(
      `[${elapsed}s] sent=${stats.sent} completed=${stats.completed} 5xx=${stats.groups['5xx']} networkErrors=${stats.networkErrors} p95=${formatMs(
        percentile(sortedLatencies, 95),
      )}`,
    );
  }, 5000);
}

await main();
