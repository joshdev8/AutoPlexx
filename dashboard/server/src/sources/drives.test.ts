import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createDriveReader, toDrives, totals, type FsSample } from './drives.js';

const TB = 1e12;

function fs(
  device: string,
  mountpoint: string,
  fstype: string,
  size: number,
  avail: number,
  instance = 'nas:9100',
): FsSample[] {
  return [
    { metric: 'size', instance, device, mountpoint, fstype, value: size },
    { metric: 'avail', instance, device, mountpoint, fstype, value: avail },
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
      { metric: 'size', instance: 'nas:9100', device: '/dev/a', mountpoint: '/a', fstype: 'ext4', value: 100 },
      ...fs('/dev/b', '/b', 'ext4', 0, 0),
    ]),
    [],
  );
});

test('an unrelated disk does not hide a pool whose members are not visible', () => {
  const drives = toDrives([
    ...fs('/dev/sda2', '/', 'ext4', 0.5 * TB, 0.2 * TB),
    ...fs('/dev/sda3', '/home', 'ext4', TB, 0.8 * TB),
    ...fs('mergerfs', '/media/pool', 'fuse.mergerfs', 20 * TB, TB),
  ]);
  assert.equal(drives[0]?.mount, '/media/pool');
  assert.equal(drives[0]?.level, 'critical');
});

test('a pool bind-mounted at a second path is listed once', () => {
  const drives = toDrives([
    ...fs('mergerfs', '/media/pool', 'fuse.mergerfs', 20 * TB, TB),
    ...fs('mergerfs', '/data', 'fuse.mergerfs', 20 * TB, TB),
  ]);
  assert.deepEqual(drives.map((d) => d.mount), ['/data']);
});

test('two different pools are both kept', () => {
  const drives = toDrives([
    ...fs('mergerfs', '/media/a', 'fuse.mergerfs', 20 * TB, TB),
    ...fs('mergerfs', '/media/b', 'fuse.mergerfs', 8 * TB, 4 * TB),
  ]);
  assert.equal(drives.length, 2);
});

test('the same path on two hosts stays two drives, labelled by host', () => {
  const drives = toDrives([
    ...fs('/dev/sda1', '/', 'ext4', 100, 4, 'nas:9100'),
    ...fs('/dev/sda1', '/', 'ext4', 100, 80, 'pi:9100'),
  ]);
  assert.deepEqual(drives.map((d) => [d.mount, d.level]), [
    ['nas:/', 'critical'],
    ['pi:/', 'ok'],
  ]);
});

test('read-only disc images are not drives', () => {
  assert.deepEqual(
    toDrives([
      ...fs('/dev/loop0', '/mnt/bluray', 'udf', 45e9, 0),
      ...fs('/dev/loop1', '/mnt/cd', 'iso9660', 7e8, 0),
    ]),
    [],
  );
});

test('datasets of one ZFS pool are one drive, with free space counted once', () => {
  const [tank, ...rest] = toDrives([
    ...fs('tank', '/tank', 'zfs', TB, TB),
    ...fs('tank/media', '/tank/media', 'zfs', 7 * TB, TB),
    ...fs('tank/tv', '/tank/tv', 'zfs', 4 * TB, TB),
  ]);
  assert.equal(rest.length, 0);
  assert.equal(tank?.mount, '/tank');
  assert.equal(tank?.used, 9 * TB);
  assert.equal(tank?.free, TB);
  assert.equal(tank?.level, 'critical');
});

test('exports of one remote disk are one drive; different remote disks are not', () => {
  const drives = toDrives([
    ...fs('nas:/tv', '/mnt/tv', 'nfs4', 10 * TB, TB),
    ...fs('nas:/movies', '/mnt/movies', 'nfs4', 10 * TB, TB),
    ...fs('nas:/backup', '/mnt/backup', 'nfs4', 4 * TB, 2 * TB),
  ]);
  assert.deepEqual(drives.map((d) => d.mount), ['/mnt/tv', '/mnt/backup']);
});

test('when node-exporter stops reporting, the last known drives are kept and marked stale', () => {
  const read = createDriveReader();
  const full = fs('/dev/a', '/disks/a', 'ext4', 100, 5);
  assert.equal(read(full).stale, false);
  const after = read([]);
  assert.equal(after.stale, true);
  assert.deepEqual(after.drives.map((d) => [d.mount, d.level]), [['/disks/a', 'critical']]);
});

test('drives that were never reported are stale, not an empty success', () => {
  assert.deepEqual(createDriveReader()([]), { drives: [], stale: true });
});

test('two empty remote disks of the same size are not mistaken for one', () => {
  const drives = toDrives([
    ...fs('nas:/disk-a', '/mnt/a', 'nfs4', 100, 100),
    ...fs('nas:/disk-b', '/mnt/b', 'nfs4', 100, 100),
  ]);
  assert.equal(drives.length, 2);
});

test('a ZFS dataset mounted twice is counted once', () => {
  const [tank] = toDrives([
    ...fs('tank/media', '/media', 'zfs', 100, 15),
    ...fs('tank/media', '/bind/media', 'zfs', 100, 15),
  ]);
  assert.equal(tank?.used, 85);
  assert.equal(tank?.level, 'warning');
});
