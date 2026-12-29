import { config } from '../config.js';
import { memoize } from '../cache.js';
import { getJson, safely, upstreamHint, type Result } from '../http.js';
import { createDriveReader, totals, type DriveLevel, type FsSample } from './drives.js';

/**
 * Resource gauges, from node-exporter via Prometheus.
 *
 * prometheus/prometheus.yml already scrapes node-exporter and cAdvisor, so
 * these need no configuration at all — which is why the gauges work on a
 * completely unconfigured stack.
 */

interface PromResponse {
  status: string;
  data?: { result?: { metric?: Record<string, string>; value?: [number, string] }[] };
}

export interface Gauge {
  id: 'cpu' | 'memory' | 'storage' | 'network';
  label: string;
  value: string;
  sub: string;
  /** 0-1, drives the conic-gradient ring. Null when the metric has no ceiling. */
  fraction: number | null;
}

/** A drive with its sizes already formatted for display. */
export interface Drive {
  mount: string;
  used: string;
  free: string;
  size: string;
  fraction: number;
  level: DriveLevel;
}

interface Metrics {
  gauges: Gauge[];
  drives: Drive[];
  /** True when node-exporter reported nothing, so `drives` is the last known list. */
  drivesStale: boolean;
}

const readDrives = createDriveReader();

async function run(expr: string): Promise<PromResponse> {
  const url = `${config.upstream.prometheus}/api/v1/query?query=${encodeURIComponent(expr)}`;
  return getJson<PromResponse>(url);
}

/** Every filesystem's size and free space, labels included. */
async function filesystems(): Promise<FsSample[]> {
  const body = await run('{__name__=~"node_filesystem_(size|avail)_bytes"}');
  return (body.data?.result ?? []).flatMap(({ metric, value }) => {
    const parsed = Number(value?.[1]);
    if (!metric || value === undefined || !Number.isFinite(parsed)) return [];
    return [
      {
        metric: metric['__name__'] === 'node_filesystem_size_bytes' ? ('size' as const) : ('avail' as const),
        instance: metric['instance'] ?? '',
        device: metric['device'] ?? '',
        mountpoint: metric['mountpoint'] ?? '',
        fstype: metric['fstype'] ?? '',
        value: parsed,
      },
    ];
  });
}

/** Runs one instant query and returns the first sample's value. */
async function query(expr: string): Promise<number | null> {
  const body = await run(expr);
  if (body.status !== 'success') return null;
  const raw = body.data?.result?.[0]?.value?.[1];
  if (raw === undefined) return null;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : null;
}

function formatBytes(bytes: number): string {
  const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(value >= 100 || unit === 0 ? 0 : 1)} ${units[unit]}`;
}

async function load(): Promise<Metrics> {
  // `mode="idle"` inverted gives busy time across all cores.
  const cpuExpr = '100 - (avg(rate(node_cpu_seconds_total{mode="idle"}[2m])) * 100)';
  const coresExpr = 'count(count by (cpu) (node_cpu_seconds_total))';
  const memTotalExpr = 'node_memory_MemTotal_bytes';
  const memAvailExpr = 'node_memory_MemAvailable_bytes';
  // Exclude loopback and virtual interfaces so the rate reflects real traffic.
  const netFilter = '{device!~"lo|veth.*|docker.*|br-.*"}';
  const rxExpr = `sum(rate(node_network_receive_bytes_total${netFilter}[2m]))`;
  const txExpr = `sum(rate(node_network_transmit_bytes_total${netFilter}[2m]))`;

  const [cpu, cores, memTotal, memAvail, samples, rx, tx] = await Promise.all([
    query(cpuExpr),
    query(coresExpr),
    query(memTotalExpr),
    query(memAvailExpr),
    filesystems(),
    query(rxExpr),
    query(txExpr),
  ]);

  const memUsed = memTotal !== null && memAvail !== null ? memTotal - memAvail : null;
  const { drives, stale } = readDrives(samples);
  const storage = drives.length > 0 ? totals(drives) : null;

  const gauges: Gauge[] = [
    {
      id: 'cpu',
      label: 'CPU',
      value: cpu === null ? '—' : `${Math.round(cpu)}%`,
      sub: cores === null ? 'host' : `${cores} core${cores === 1 ? '' : 's'}`,
      fraction: cpu === null ? null : Math.min(cpu / 100, 1),
    },
    {
      id: 'memory',
      label: 'Memory',
      value: memUsed === null ? '—' : formatBytes(memUsed),
      sub: memTotal === null ? 'host' : `of ${formatBytes(memTotal)}`,
      fraction: memUsed !== null && memTotal ? Math.min(memUsed / memTotal, 1) : null,
    },
    {
      id: 'storage',
      label: 'Storage',
      value: storage === null ? '—' : formatBytes(storage.used),
      sub: storage === null ? 'disks' : `of ${formatBytes(storage.size)}`,
      fraction: storage === null ? null : Math.min(storage.used / storage.size, 1),
    },
    {
      id: 'network',
      label: 'Network',
      value: rx === null ? '—' : `${formatBytes(rx)}/s`,
      sub: tx === null ? 'down' : `down · ${formatBytes(tx)}/s up`,
      // Throughput has no ceiling to divide by, so the ring stays unfilled.
      fraction: null,
    },
  ];

  return {
    gauges,
    drivesStale: stale,
    drives: drives.map(({ mount, used, free, size, fraction, level }) => ({
      mount,
      used: formatBytes(used),
      free: formatBytes(free),
      size: formatBytes(size),
      fraction,
      level,
    })),
  };
}

export const getMetrics = memoize<Result<Metrics>>(
  () => safely(load, upstreamHint({ name: 'Prometheus', urlVar: 'PROMETHEUS_URL' })),
  config.ttl.metrics,
);

export const __test = { formatBytes };
