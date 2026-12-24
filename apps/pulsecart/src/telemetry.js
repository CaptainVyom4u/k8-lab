import { context, isSpanContextValid, trace } from '@opentelemetry/api';

import { SERVICE_NAME } from './info.js';

export const UNINSTRUMENTED_PATHS = new Set([
  '/metrics',
  '/healthz',
  '/readyz',
  '/favicon.ico',
  '/api/stats',
]);

export const tracer = trace.getTracer(SERVICE_NAME);

export function getActiveTraceFields() {
  const spanContext = trace.getSpan(context.active())?.spanContext();
  if (!spanContext || !isSpanContextValid(spanContext)) return {};
  return { trace_id: spanContext.traceId, span_id: spanContext.spanId };
}
