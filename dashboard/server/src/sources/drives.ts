/**
 * Turns node-exporter's filesystem samples into the list of real drives.
 *
 * Summing every mountpoint, as the storage gauge used to, counts the same bytes
 * more than once: a mergerfs pool reports the combined size of drives that are
 * also mounted individually, and a bind mount repeats its parent's device.
 */

export interface FsSample {
  metric: 'size' | 'avail';
  device: string;
  mountpoint: string;
  fstype: string;
  value: number;
}

export type DriveLevel = 'ok' | 'warning' | 'critical';

export interface DriveUsage {
  mount: string;
  size: number;
  used: number;
  free: number;
  /** 0-1. */
  fraction: number;
  level: DriveLevel;
}

const WARNING_AT = 0.8;
const CRITICAL_AT = 0.9;

const PSEUDO = new Set(['tmpfs', 'overlay', 'squashfs', 'ramfs', 'devtmpfs']);
/** Union filesystems: a second view of drives mounted elsewhere on the host. */
const POOLS = new Set(['fuse.mergerfs', 'fuse.unionfs', 'fuse.shfs']);

function levelOf(fraction: number): DriveLevel {
  if (fraction >= CRITICAL_AT) return 'critical';
  if (fraction >= WARNING_AT) return 'warning';
  return 'ok';
}

export function toDrives(samples: FsSample[]): DriveUsage[] {
  const mounts = new Map<string, { sample: FsSample; size?: number; avail?: number }>();
  for (const sample of samples) {
    if (PSEUDO.has(sample.fstype) || /^\/boot(\/|$)/.test(sample.mountpoint)) continue;
    const mount = mounts.get(sample.mountpoint) ?? { sample };
    mount[sample.metric] = sample.value;
    mounts.set(sample.mountpoint, mount);
  }

  // Shortest path wins, so a disk is named by its mount rather than a bind of it.
  const byDevice = new Map<string, { pool: boolean; drive: DriveUsage }>();
  const shortestFirst = [...mounts.values()].sort(
    (a, b) => a.sample.mountpoint.length - b.sample.mountpoint.length,
  );
  for (const { sample, size, avail } of shortestFirst) {
    if (!size || avail === undefined) continue;
    const pool = POOLS.has(sample.fstype);
    // Two pools can share the device name "mergerfs", so key those by mount.
    const key = pool ? sample.mountpoint : sample.device;
    if (byDevice.has(key)) continue;

    const used = size - avail;
    const fraction = used / size;
    byDevice.set(key, {
      pool,
      drive: { mount: sample.mountpoint, size, used, free: avail, fraction, level: levelOf(fraction) },
    });
  }

  // A pool is only redundant when its members are visible too. With nothing but
  // the system disk alongside it, it is the only view of the media storage.
  const entries = [...byDevice.values()];
  const membersVisible = entries.some(({ pool, drive }) => !pool && drive.mount !== '/');
  return entries
    .filter(({ pool }) => !pool || !membersVisible)
    .map(({ drive }) => drive)
    .sort((a, b) => b.fraction - a.fraction);
}

export function totals(drives: DriveUsage[]): { size: number; used: number } {
  return {
    size: drives.reduce((sum, drive) => sum + drive.size, 0),
    used: drives.reduce((sum, drive) => sum + drive.used, 0),
  };
}
