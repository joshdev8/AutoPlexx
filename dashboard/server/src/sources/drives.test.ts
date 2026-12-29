import { test } from 'node:test';
import assert from 'node:assert/strict';

import { toDrives, totals, type FsSample } from './drives.js';

const TB = 1e12;

function fs(device: string, mountpoint: string, fstype: string, size: number, avail: number): FsSample[] {
  return [
    { metric: 'size', device, mountpoint, fstype, value: size },
    { metric: 'avail', device, mountpoint, fstype, value: avail },
  ];
}

test('a mergerfs pool is left out, since its members are already counted', () => {
  const drives = toDrives([
    ...fs('/dev/sde1', '/disks/a', 'fuseblk', 10 * TB, 2 * TB),
    ...fs('/dev/sdf1', '/disks/b', 'fuseblk', 10 * TB, 6 * TB),
    ...fs('mergerfs', '/media/pool', 'fuse.mergerfs', 20 * TB, 8 * TB),
  ]);
  assert.deepEqual(drives.map((d) => d.mount), ['/disks/a', '/disks/b']);
  assert.deepEqual(totals(drives), { size: 20 * TB, used: 12 * TB });
});

test('a pool is kept when it is the only storage visible', () => {
  const drives = toDrives(fs('mergerfs', '/media/pool', 'fuse.mergerfs', 20 * TB, 8 * TB));
  assert.deepEqual(drives.map((d) => d.mount), ['/media/pool']);
});

test('a pool is kept when the only other filesystem is the system disk', () => {
  const drives = toDrives([
    ...fs('/dev/sda2', '/', 'ext4', 0.5 * TB, 0.2 * TB),
    ...fs('mergerfs', '/media/pool', 'fuse.mergerfs', 20 * TB, 8 * TB),
  ]);
  assert.deepEqual(drives.map((d) => d.mount).sort(), ['/', '/media/pool']);
});

test('one device mounted twice is listed once, under its shortest path', () => {
  const drives = toDrives([
    ...fs('/dev/sdb2', '/var/snap/firefox/common/host-hunspell', 'ext4', TB, TB / 2),
    ...fs('/dev/sdb2', '/', 'ext4', TB, TB / 2),
  ]);
  assert.deepEqual(drives.map((d) => d.mount), ['/']);
});

test('boot partitions and pseudo-filesystems are not drives', () => {
  const drives = toDrives([
    ...fs('/dev/sdb1', '/boot/efi', 'vfat', 5e8, 4e8),
    ...fs('tmpfs', '/run', 'tmpfs', 3e9, 3e9),
    ...fs('/dev/loop1', '/snap/core/1', 'squashfs', 1e8, 0),
  ]);
  assert.deepEqual(drives, []);
});

test('the warning level starts at 80% used and critical at 90%', () => {
  const level = (used: number) => toDrives(fs('/dev/x', '/x', 'ext4', 1000, 1000 - used))[0]?.level;
  assert.equal(level(799), 'ok');
  assert.equal(level(800), 'warning');
  assert.equal(level(899), 'warning');
  assert.equal(level(900), 'critical');
});

test('the fullest drive comes first', () => {
  const drives = toDrives([
    ...fs('/dev/a', '/a', 'ext4', 100, 70),
    ...fs('/dev/b', '/b', 'ext4', 100, 13),
  ]);
  assert.deepEqual(drives.map((d) => d.mount), ['/b', '/a']);
});

test('a filesystem missing its size or free space is skipped, not shown as empty', () => {
  assert.deepEqual(
    toDrives([
      { metric: 'size', device: '/dev/a', mountpoint: '/a', fstype: 'ext4', value: 100 },
      ...fs('/dev/b', '/b', 'ext4', 0, 0),
    ]),
    [],
  );
});
