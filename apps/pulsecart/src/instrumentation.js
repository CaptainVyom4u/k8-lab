import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';
import { ExpressInstrumentation } from '@opentelemetry/instrumentation-express';
import { HttpInstrumentation } from '@opentelemetry/instrumentation-http';
import { NodeSDK } from '@opentelemetry/sdk-node';

import { SERVICE_NAME } from './info.js';
import { normalizePath, resolveRouteLabel } from './routes.js';
import { UNINSTRUMENTED_PATHS } from './telemetry.js';

const tracesEndpoint = process.env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT;
let sdk;

if (tracesEndpoint) {
  sdk = new NodeSDK({
    serviceName: process.env.OTEL_SERVICE_NAME || SERVICE_NAME,
    traceExporter: new OTLPTraceExporter({ url: tracesEndpoint }),
    instrumentations: [
      new HttpInstrumentation({
        ignoreIncomingRequestHook: (request) =>
          UNINSTRUMENTED_PATHS.has(normalizePath(request.url?.split('?', 1)[0])),
        requestHook: (span, request) => {
          const target = request.url ?? request.path ?? '/';
          const route = resolveRouteLabel(
            request.method ?? '',
            normalizePath(target.split('?', 1)[0]),
          );
          const safePath = route === 'unmatched' ? '/unmatched' : route;
          const safeUrl = `http://${SERVICE_NAME}${safePath}`;

          span.setAttribute('url.full', safeUrl);
          span.setAttribute('url.path', safePath);
          span.setAttribute('url.query', '');
          span.setAttribute('http.target', safePath);
          span.setAttribute('http.url', safeUrl);
        },
      }),
      new ExpressInstrumentation(),
    ],
  });
  sdk.start();
} else {
  console.info(
    '[pulsecart] OpenTelemetry tracing is disabled; set OTEL_EXPORTER_OTLP_TRACES_ENDPOINT to enable it.',
  );
}

export async function shutdownTelemetry() {
  await sdk?.shutdown();
}
