import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createAttention } from './attention.js';

const indexer = { source: 'IndexerStatusCheck', type: 'warning', message: 'Indexers unavailable: X' };

test('messages from both services are listed with the service they came from', async () => {
  const load = createAttention(async (arr) =>
    arr === 'sonarr' ? [indexer] : [{ source: 'RemovedMovieCheck', type: 'error', message: 'Removed' }],
  );
  const { items, unchecked } = await load();
  assert.deepEqual(items.map((i) => [i.source, i.level, i.message]), [
    ['sonarr', 'warning', 'Indexers unavailable: X'],
    ['radarr', 'error', 'Removed'],
  ]);
  assert.deepEqual(unchecked, []);
});

test('ok entries and entries with no message are dropped', async () => {
  const load = createAttention(async () => [{ type: 'ok', message: 'fine' }, { type: 'error' }]);
  assert.deepEqual((await load()).items, []);
});

test('notices are kept as warnings', async () => {
  const load = createAttention(async (arr) => (arr === 'sonarr' ? [{ type: 'notice', message: 'Update' }] : []));
  assert.equal((await load()).items[0]?.level, 'warning');
});

test('one service failing does not hide the other, and is reported as unchecked', async () => {
  const load = createAttention(async (arr) => {
    if (arr === 'radarr') throw new Error('authentication rejected (401)');
    return [indexer];
  });
  const { items, unchecked } = await load();
  assert.equal(items.length, 1);
  assert.equal(unchecked.length, 1);
  assert.equal(unchecked[0]?.source, 'radarr');
  assert.match(unchecked[0]?.hint ?? '', /Radarr rejected the dashboard's API key/);
});

test('a failed refresh keeps that service’s last known messages', async () => {
  let up = true;
  const load = createAttention(async (arr) => {
    if (arr === 'radarr') return [];
    if (!up) throw new Error('HTTP 503');
    return [indexer];
  });
  await load();
  up = false;
  const { items, unchecked } = await load();
  assert.deepEqual(items.map((i) => i.message), ['Indexers unavailable: X']);
  assert.deepEqual(unchecked.map((u) => u.source), ['sonarr']);
});

test('ids stay unique when a service repeats a check', async () => {
  const load = createAttention(async (arr) => (arr === 'sonarr' ? [indexer, { ...indexer, message: 'Y' }] : []));
  const ids = (await load()).items.map((i) => i.id);
  assert.equal(new Set(ids).size, 2);
});

test('a service with no API key yet is skipped rather than reported as a failure', async () => {
  const load = createAttention(async (arr) => (arr === 'sonarr' ? null : [indexer]));
  const { items, unchecked } = await load();
  assert.deepEqual(items.map((i) => i.source), ['radarr']);
  assert.deepEqual(unchecked, []);
});

test('a service whose key becomes unreadable keeps its messages and is reported as unchecked', async () => {
  let live = true;
  const load = createAttention(async (arr) => (arr === 'radarr' ? (live ? [indexer] : null) : []));
  await load();
  live = false;
  const { items, unchecked } = await load();
  assert.deepEqual(items.map((i) => i.source), ['radarr']);
  assert.deepEqual(unchecked.map((u) => u.source), ['radarr']);
  assert.match(unchecked[0]?.hint ?? '', /RADARR_API_KEY/);
});
