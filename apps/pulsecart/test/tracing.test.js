import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const APP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const QUERY_SECRET = 'trace-test-query-secret';
const ORDER_ID = 'trace-test-private-order-id';

function listen(server) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve(server.address().port));
  });
}

async function unusedPort() {
  const server = createServer();
  const port = await listen(server);
  await new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
  return port;
}

test('exports HTTP and order spans with safe access-log trace IDs', async (t) => {
  const exportedPayloads = [];
  const collector = createServer((request, response) => {
    const chunks = [];
    request.on('data', (chunk) => chunks.push(chunk));
    request.on('end', () => {
      if (request.method === 'POST' && request.url === '/v1/traces') {
        exportedPayloads.push(Buffer.concat(chunks));
        response.writeHead(200, { 'content-type': 'application/x-protobuf' }).end();
        return;
      }
      response.writeHead(404).end();
    });
  });
  const collectorPort = await listen(collector);
  t.after(
    () =>
      new Promise((resolve) => {
        collector.close(() => resolve());
      }),
  );

  const appPort = await unusedPort();
  const child = spawn(
    process.execPath,
    [
      '--experimental-loader=@opentelemetry/instrumentation/hook.mjs',
      '--import',
      './src/instrumentation.js',
      'src/server.js',
    ],
    {
      cwd: APP_ROOT,
      env: {
        ...process.env,
        HOST: '127.0.0.1',
        PORT: String(appPort),
        DEMO_TRAFFIC_ENABLED: 'false',
        OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: `http://127.0.0.1:${collectorPort}/v1/traces`,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );

  let stdout = '';
  let stderr = '';
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    stdout += chunk;
  });
  child.stderr.on('data', (chunk) => {
    stderr += chunk;
  });

  t.after(() => {
    if (child.exitCode === null) child.kill('SIGTERM');
  });

  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      reject(new Error(`PulseCart did not start. stdout: ${stdout}\nstderr: ${stderr}`));
    }, 10_000);
    child.stdout.on('data', () => {
      if (stdout.includes(`PulseCart is listening on http://localhost:${appPort}`)) {
        clearTimeout(timeout);
        resolve();
      }
    });
    child.once('error', (error) => {
      clearTimeout(timeout);
      reject(error);
    });
    child.once('close', (code) => {
      if (code !== null) {
        clearTimeout(timeout);
        reject(new Error(`PulseCart exited before listening. stdout: ${stdout}\nstderr: ${stderr}`));
      }
    });
  });

  const baseUrl = `http://127.0.0.1:${appPort}`;
  const productsResponse = await fetch(`${baseUrl}/api/products?token=${QUERY_SECRET}`);
  assert.equal(productsResponse.status, 200);
  await productsResponse.text();
  const orderResponse = await fetch(`${baseUrl}/api/orders`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ productId: 'usb-c-dock', quantity: 1 }),
  });
  assert.equal(orderResponse.status, 201);
  await orderResponse.text();
  const lookupResponse = await fetch(
    `${baseUrl}/api/orders/${ORDER_ID}?token=${QUERY_SECRET}`,
  );
  assert.equal(lookupResponse.status, 404);
  await lookupResponse.text();

  const logDeadline = Date.now() + 2_000;
  while (
    `${stdout}\n${stderr}`
      .split('\n')
      .filter((line) => line.includes('"event":"http_request"')).length < 3 &&
    Date.now() < logDeadline
  ) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }

  const childClosed = once(child, 'close');
  child.kill('SIGTERM');
  await childClosed;

  const output = `${stdout}\n${stderr}`;
  const records = output.split('\n').flatMap((line) => {
    try {
      return [JSON.parse(line)];
    } catch {
      return [];
    }
  });
  const accessLogs = records.filter((record) => record.event === 'http_request');
  assert.equal(
    accessLogs.length,
    3,
    JSON.stringify(accessLogs.map(({ route, status_code }) => ({ route, status_code }))),
  );
  for (const log of accessLogs) {
    assert.match(log.trace_id, /^[0-9a-f]{32}$/);
    assert.match(log.span_id, /^[0-9a-f]{16}$/);
  }
  assert.equal(accessLogs[2].route, '/api/orders/:id');
  assert.doesNotMatch(output, new RegExp(`${QUERY_SECRET}|${ORDER_ID}`));

  const tracePayload = Buffer.concat(exportedPayloads);
  assert.ok(tracePayload.includes(Buffer.from('pulsecart.order.process')));
  assert.ok(tracePayload.includes(Buffer.from('/api/orders/:id')));
  assert.ok(!tracePayload.includes(Buffer.from(QUERY_SECRET)));
  assert.ok(!tracePayload.includes(Buffer.from(ORDER_ID)));
});
