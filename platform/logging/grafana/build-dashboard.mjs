#!/usr/bin/env node
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeFile } from 'node:fs/promises';

const directory = path.dirname(fileURLToPath(import.meta.url));
const outputPath = path.join(directory, 'opensearch.json');
const datasource = { type: 'prometheus', uid: 'prometheus' };
const service = 'service="opensearch-cluster-master"';

function targets(expressions) {
  return expressions.map(([expr, legendFormat = '', instant = false], index) => ({
    refId: String.fromCharCode(65 + index),
    datasource,
    editorMode: 'code',
    expr,
    legendFormat,
    instant,
    range: !instant,
  }));
}

function stat({
  id,
  title,
  description,
  gridPos,
  expr,
  unit = 'short',
  decimals,
  thresholds,
  mappings,
}) {
  return {
    id,
    type: 'stat',
    title,
    description,
    gridPos,
    datasource,
    targets: targets([[expr, '', true]]),
    fieldConfig: {
      defaults: {
        unit,
        ...(decimals === undefined ? {} : { decimals }),
        ...(thresholds ? { thresholds } : {}),
        ...(mappings ? { mappings } : {}),
      },
      overrides: [],
    },
    options: {
      reduceOptions: { calcs: ['lastNotNull'], fields: '', values: false },
      orientation: 'auto',
      textMode: 'auto',
      colorMode: 'value',
      graphMode: 'none',
      justifyMode: 'auto',
    },
  };
}

function timeseries({ id, title, description, gridPos, expressions, unit, decimals }) {
  return {
    id,
    type: 'timeseries',
    title,
    description,
    gridPos,
    datasource,
    targets: targets(expressions),
    fieldConfig: {
      defaults: {
        unit,
        ...(decimals === undefined ? {} : { decimals }),
        color: { mode: 'palette-classic' },
        custom: {
          drawStyle: 'line',
          lineInterpolation: 'smooth',
          lineWidth: 2,
          fillOpacity: 8,
          gradientMode: 'opacity',
          showPoints: 'never',
          spanNulls: false,
        },
      },
      overrides: [],
    },
    options: {
      legend: {
        displayMode: 'list',
        placement: 'bottom',
        calcs: ['lastNotNull'],
        showLegend: true,
      },
      tooltip: { mode: 'multi', sort: 'desc' },
    },
  };
}

const greenWhenUp = {
  mode: 'absolute',
  steps: [
    { color: 'red', value: null },
    { color: 'green', value: 1 },
  ],
};

const panels = [
  stat({
    id: 1,
    title: 'Prometheus scrape',
    description: '1 means Prometheus can scrape the OpenSearch exporter.',
    gridPos: { h: 5, w: 4, x: 0, y: 0 },
    expr: 'min(up{namespace="logging", service="opensearch-cluster-master"})',
    thresholds: greenWhenUp,
    mappings: [
      {
        type: 'value',
        options: {
          0: { text: 'Down', color: 'red', index: 0 },
          1: { text: 'Up', color: 'green', index: 1 },
        },
      },
    ],
  }),
  stat({
    id: 2,
    title: 'Cluster nodes',
    description: 'Number of OpenSearch nodes reported by the exporter.',
    gridPos: { h: 5, w: 4, x: 4, y: 0 },
    expr: `max(opensearch_cluster_nodes_number{${service}})`,
  }),
  stat({
    id: 3,
    title: 'JVM heap used',
    description: 'OpenSearch JVM heap usage percentage.',
    gridPos: { h: 5, w: 4, x: 8, y: 0 },
    expr: `max(opensearch_jvm_mem_heap_used_percent{${service}})`,
    unit: 'percent',
    decimals: 1,
    thresholds: {
      mode: 'absolute',
      steps: [
        { color: 'green', value: null },
        { color: 'orange', value: 70 },
        { color: 'red', value: 90 },
      ],
    },
  }),
  stat({
    id: 4,
    title: 'Active shards',
    description: 'Percentage of shards currently active.',
    gridPos: { h: 5, w: 4, x: 12, y: 0 },
    expr: `max(opensearch_cluster_shards_active_percent{${service}})`,
    unit: 'percent',
    decimals: 1,
  }),
  stat({
    id: 5,
    title: 'OpenSearch CPU',
    description: 'Process CPU utilization reported by OpenSearch.',
    gridPos: { h: 5, w: 4, x: 16, y: 0 },
    expr: `max(opensearch_process_cpu_percent{${service}})`,
    unit: 'percent',
    decimals: 1,
  }),
  stat({
    id: 6,
    title: 'Filesystem free',
    description: 'Free bytes as a percentage of total filesystem capacity.',
    gridPos: { h: 5, w: 4, x: 20, y: 0 },
    expr: `100 * sum(opensearch_fs_path_available_bytes{${service}}) / sum(opensearch_fs_path_total_bytes{${service}})`,
    unit: 'percent',
    decimals: 1,
  }),
  timeseries({
    id: 7,
    title: 'Indexing operations per second',
    description: 'Rate of indexing operations across the OpenSearch node.',
    gridPos: { h: 8, w: 12, x: 0, y: 5 },
    expressions: [[`sum(rate(opensearch_indices_indexing_index_count{${service}}[5m]))`, 'indexing']],
    unit: 'ops',
    decimals: 2,
  }),
  timeseries({
    id: 8,
    title: 'Search queries per second',
    description: 'Rate of search queries across the OpenSearch node.',
    gridPos: { h: 8, w: 12, x: 12, y: 5 },
    expressions: [[`sum(rate(opensearch_indices_search_query_count{${service}}[5m]))`, 'search']],
    unit: 'ops',
    decimals: 2,
  }),
  timeseries({
    id: 9,
    title: 'JVM heap memory',
    description: 'Heap used compared with the configured maximum.',
    gridPos: { h: 8, w: 12, x: 0, y: 13 },
    expressions: [
      [`max(opensearch_jvm_mem_heap_used_bytes{${service}})`, 'used'],
      [`max(opensearch_jvm_mem_heap_max_bytes{${service}})`, 'max'],
    ],
    unit: 'bytes',
  }),
  stat({
    id: 10,
    title: 'Failed indexing operations',
    description: 'Cumulative indexing failures since the OpenSearch node started.',
    gridPos: { h: 8, w: 6, x: 12, y: 13 },
    expr: `sum(opensearch_indices_indexing_index_failed_count{${service}})`,
  }),
  stat({
    id: 11,
    title: 'Pending cluster tasks',
    description: 'Cluster tasks waiting to be processed.',
    gridPos: { h: 8, w: 6, x: 18, y: 13 },
    expr: `max(opensearch_cluster_pending_tasks_number{${service}})`,
  }),
  stat({
    id: 12,
    title: 'Indexed documents',
    description: 'Total document count across OpenSearch indices.',
    gridPos: { h: 5, w: 6, x: 0, y: 21 },
    expr: `sum(opensearch_indices_doc_number{${service}})`,
  }),
  stat({
    id: 13,
    title: 'Index storage',
    description: 'Storage used by OpenSearch indices.',
    gridPos: { h: 5, w: 6, x: 6, y: 21 },
    expr: `sum(opensearch_indices_store_size_bytes{${service}})`,
    unit: 'bytes',
  }),
];

const dashboard = {
  uid: 'opensearch-overview',
  title: 'OpenSearch Overview',
  description:
    'Cluster, JVM, indexing, search, filesystem, and scrape metrics from the OpenSearch Prometheus exporter.',
  tags: ['opensearch', 'prometheus', 'logging'],
  timezone: 'browser',
  schemaVersion: 40,
  version: 1,
  editable: false,
  refresh: '30s',
  time: { from: 'now-1h', to: 'now' },
  graphTooltip: 1,
  panels,
  templating: { list: [] },
  annotations: { list: [] },
};

await writeFile(outputPath, `${JSON.stringify(dashboard, null, 2)}\n`, 'utf8');
console.log(
  `Wrote ${path.relative(path.resolve(directory, '../../..'), outputPath)} (${panels.length} panels)`,
);
