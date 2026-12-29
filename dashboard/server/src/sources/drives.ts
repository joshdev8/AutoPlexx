/**
 * Turns node-exporter's filesystem samples into the list of real drives.
 *
 * Summing every mountpoint, as the storage gauge used to, counts the same bytes
 * more than once: a mergerfs pool reports the combined size of drives that are
 * also mounted individually, and a bind mount repeats its parent's device.
 */

export interface FsSample {
  metric: 'size' | 'avail';
  /** The node-exporter it came from. */
  instance: string;
  device: string;
  mountpoint: string;
  fstype: string;
  value: number;
}

export type DriveLevel = 'ok' | 'warning' | 'critical';

export interface DriveUsage {
  /** Mountpoint, prefixed with the host when there is more than one. */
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

/** Not storage, or read-only media that always reads as 100% full. */
const IGNORED = new Set([
  'tmpfs',
  'overlay',
  'squashfs',
  'ramfs',
  'devtmpfs',
  'udf',
  'iso9660',
  'erofs',
  'cramfs',
]);
/** Union filesystems: a second view of drives mounted elsewhere on the host. */
const POOLS = new Set(['fuse.mergerfs', 'fuse.unionfs', 'fuse.shfs']);
const NETWORK = new Set(['nfs', 'nfs4', 'cifs', 'smb3']);

function levelOf(fraction: number): DriveLevel {
  if (fraction >= CRITICAL_AT) return 'critical';
  if (fraction >= WARNING_AT) return 'warning';
  return 'ok';
}

interface Mount {
  sample: FsSample;
  size: number;
  avail: number;
}

/** Pairs each mountpoint's size with its free space, dropping what isn't a drive. */
function toMounts(samples: FsSample[]): Mount[] {
  const mounts = new Map<string, { sample: FsSample; size?: number; avail?: number }>();
  for (const sample of samples) {
    if (IGNORED.has(sample.fstype) || /^\/boot(\/|$)/.test(sample.mountpoint)) continue;
    const key = `${sample.instance} ${sample.mountpoint}`;
    const mount = mounts.get(key) ?? { sample };
    mount[sample.metric] = sample.value;
    mounts.set(key, mount);
  }
  return [...mounts.values()].flatMap(({ sample, size, avail }) =>
    size && avail !== undefined ? [{ sample, size, avail }] : [],
  );
}

/** What makes two mounts the same physical storage. */
function identity({ sample, size, avail }: Mount): string {
  const { instance, device, fstype } = sample;
  // Datasets have their own device names but share the pool's free space.
  if (fstype === 'zfs') return `${instance} zfs ${device.split('/')[0]}`;
  // Separate mergerfs pools can share a device name, and separate exports of one
  // remote disk have different ones; matching capacity is what tells them apart.
  if (POOLS.has(fstype)) return `${instance} ${device} ${size} ${avail}`;
  // Empty disks of one size match by coincidence, so those stay separate.
  if (NETWORK.has(fstype) && avail < size * 0.99) {
    const server = device.startsWith('//') ? device.split('/')[2] : device.split(':')[0];
    return `${instance} ${server} ${size} ${avail}`;
  }
  return `${instance} ${device}`;
}

export function toDrives(samples: FsSample[]): DriveUsage[] {
  // Shortest path first, so a disk is named by its mount rather than a bind of it.
  const mounts = toMounts(samples).sort(
    (a, b) => a.sample.mountpoint.length - b.sample.mountpoint.length,
  );
  const manyHosts = new Set(mounts.map(({ sample }) => sample.instance)).size > 1;

  const found = new Map<string, { sample: FsSample; used: number; free: number }>();
  const datasets = new Set<string>();
  for (const mount of mounts) {
    if (mount.sample.fstype === 'zfs') {
      // The same dataset at a second path adds nothing to its pool.
      const dataset = `${mount.sample.instance} ${mount.sample.device}`;
      if (datasets.has(dataset)) continue;
      datasets.add(dataset);
    }
    const key = identity(mount);
    const existing = found.get(key);
    const used = mount.size - mount.avail;
    if (!existing) found.set(key, { sample: mount.sample, used, free: mount.avail });
    else if (mount.sample.fstype === 'zfs') existing.used += used;
  }

  const entries = [...found.values()];
  // A pool is redundant only when the other drives can account for its size.
  // Any weaker test hides a pool whose members node-exporter can't see. The
  // slack covers members that report slightly different totals.
  const isRedundant = ({ sample, used, free }: (typeof entries)[number]) => {
    if (!POOLS.has(sample.fstype)) return false;
    const others = entries
      .filter((e) => e.sample.instance === sample.instance && !POOLS.has(e.sample.fstype))
      .reduce((sum, e) => sum + e.used + e.free, 0);
    return others >= (used + free) * 0.95;
  };

  return entries
    .filter((entry) => !isRedundant(entry))
    .map(({ sample, used, free }) => {
      const size = used + free;
      const fraction = used / size;
      const host = sample.instance.replace(/:\d+$/, '');
      return {
        mount: manyHosts ? `${host}:${sample.mountpoint}` : sample.mountpoint,
        size,
        used,
        free,
        fraction,
        level: levelOf(fraction),
      };
    })
    .sort((a, b) => b.fraction - a.fraction);
}

/**
 * Remembers the last drives seen. If node-exporter stops, Prometheus still
 * answers, just with nothing in it; passing that on would clear a "drive is
 * full" alert while the drive is still full.
 */
export function createDriveReader(): (samples: FsSample[]) => { drives: DriveUsage[]; stale: boolean } {
  let lastKnown: DriveUsage[] = [];
  return (samples) => {
    const drives = toDrives(samples);
    if (drives.length === 0) return { drives: lastKnown, stale: true };
    lastKnown = drives;
    return { drives, stale: false };
  };
}

export function totals(drives: DriveUsage[]): { size: number; used: number } {
  return {
    size: drives.reduce((sum, drive) => sum + drive.size, 0),
    used: drives.reduce((sum, drive) => sum + drive.used, 0),
  };
}
