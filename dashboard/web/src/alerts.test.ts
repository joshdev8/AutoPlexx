import assert from 'node:assert/strict';
import { test } from 'node:test';

import { deriveAlerts, findUnchecked, isChecking } from './alerts';
import type { ArrHealthItem, Attention, Drive, HealthReport, Metrics, Result, ServiceStatus } from './types';

function drive(over: Partial<Drive> = {}): Drive {
  return { mount: '/disks/a', used: '8.7 TB', free: '1.3 TB', size: '10 TB', fraction: 0.87, level: 'warning', ...over };
}

function health(over: Partial<HealthReport> = {}): HealthReport {
  return { services: [], up: 0, total: 0, attention: [], reachable: true, statesKnown: true, ...over };
}

const radarr = { id: 'radarr', name: 'Radarr', port: 7878, state: 'up' } as ServiceStatus;
const item: ArrHealthItem = { id: 'radarr:x', source: 'radarr', level: 'error', message: 'Removed from TMDb' };

test('drives over the threshold raise an alert naming the drive and its free space', () => {
  const [alert, ...rest] = deriveAlerts(health(), [], { drives: [drive()] });
  assert.equal(rest.length, 0);
  assert.equal(alert?.kind, 'warning');
  assert.equal(alert?.title, '/disks/a is 87% full');
  assert.equal(alert?.detail, '1.3 TB free of 10 TB');
});

test('a drive with room raises nothing', () => {
  assert.deepEqual(deriveAlerts(health(), [], { drives: [drive({ level: 'ok', fraction: 0.5 })] }), []);
});

test('an app health message carries its service name and link', () => {
  const [alert] = deriveAlerts(health({ services: [radarr] }), [], { arr: [item] });
  assert.equal(alert?.title, 'Radarr reports an error');
  assert.equal(alert?.detail, 'Removed from TMDb');
  assert.equal(alert?.port, 7878);
});

test('errors sort ahead of warnings', () => {
  const alerts = deriveAlerts(health({ services: [radarr] }), [], { drives: [drive()], arr: [item] });
  assert.deepEqual(alerts.map((a) => a.kind), ['critical', 'warning']);
});

test('losing container state does not hide drive or app problems', () => {
  const alerts = deriveAlerts(health({ reachable: false }), [], {
    drives: [drive({ level: 'critical', fraction: 0.95 })],
    arr: [item],
  });
  assert.deepEqual(alerts.map((a) => a.kind), ['unreachable', 'critical', 'critical']);
});

test('an app message has no link while its service is stopped, unhealthy or missing', () => {
  for (const state of ['down', 'attn', 'absent'] as const) {
    const report = health({ services: [{ ...radarr, state }] });
    const alert = deriveAlerts(report, [], { arr: [item] }).find((a) => a.id.startsWith('arr:'));
    assert.equal(alert?.port, undefined, state);
  }
});

const poll = <T>(data: T | null, error: string | null = null, loading = false) => ({ data, error, loading });
const okHealth = poll(health());
const okMetrics = poll<Result<Metrics>>({ available: true, gauges: [], drives: [drive()], drivesStale: false });
const okAttention = poll<Result<Attention>>({ available: true, items: [], unchecked: [] });

test('nothing is unchecked when every source answered', () => {
  assert.deepEqual(findUnchecked({ health: okHealth, metrics: okMetrics, attention: okAttention }), []);
});

test('drives are unchecked when Prometheus is unavailable or stops reporting them', () => {
  const down = poll<Result<Metrics>>({ available: false, reason: 'connection refused', hint: 'Start it.' });
  const stale = poll<Result<Metrics>>({ available: true, gauges: [], drives: [], drivesStale: true });
  for (const metrics of [down, stale]) {
    const found = findUnchecked({ health: okHealth, metrics, attention: okAttention });
    assert.deepEqual(found.map((u) => u.id), ['drives']);
  }
});

test('a failed refresh is reported even though the old data is still on screen', () => {
  const found = findUnchecked({
    health: { ...okHealth, error: '502' },
    metrics: { ...okMetrics, error: '502' },
    attention: { ...okAttention, error: '502' },
  });
  assert.deepEqual(found.map((u) => u.id), ['containers', 'drives', 'apps']);
});

test('a single app that could not be asked is named', () => {
  const attention = poll<Result<Attention>>({
    available: true,
    items: [],
    unchecked: [{ source: 'radarr', reason: 'authentication rejected (401)', hint: 'Check the key.' }],
  });
  const [entry] = findUnchecked({ health: okHealth, metrics: okMetrics, attention });
  assert.match(entry?.text ?? '', /Radarr.*authentication rejected.*Check the key/);
});

test('a source still loading for the first time is being checked, not unchecked', () => {
  const sources = { health: okHealth, metrics: poll<Result<Metrics>>(null, null, true), attention: okAttention };
  assert.equal(isChecking(sources), true);
  assert.deepEqual(findUnchecked(sources), []);
  assert.equal(isChecking({ ...sources, metrics: okMetrics }), false);
});
