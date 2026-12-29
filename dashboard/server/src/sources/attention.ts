import { config } from '../config.js';
import { memoize } from '../cache.js';
import { credentialFor } from '../discovery.js';
import { describeError, safely, upstreamHint, type Result } from '../http.js';
import { health, type ArrHealthRecord, type ArrId } from './arr.js';

/**
 * What Sonarr and Radarr report on their own System → Status pages: failing
 * indexers, unreachable download clients, titles removed upstream.
 */

export interface ArrHealthItem {
  id: string;
  source: ArrId;
  level: 'warning' | 'error';
  message: string;
}

/** A service that couldn't be asked, so its silence isn't read as good news. */
export interface Unchecked {
  source: ArrId;
  reason: string;
  hint: string;
}

export interface Attention {
  items: ArrHealthItem[];
  unchecked: Unchecked[];
}

const UPSTREAM = {
  sonarr: { name: 'Sonarr', urlVar: 'SONARR_URL' },
  radarr: { name: 'Radarr', urlVar: 'RADARR_URL' },
} as const;

/** Resolves to null when the service isn't set up, which is not a fault. */
type Fetcher = (arr: ArrId) => Promise<ArrHealthRecord[] | null>;

function toItems(source: ArrId, records: ArrHealthRecord[]): ArrHealthItem[] {
  return records.flatMap((record, index) =>
    record.message && record.type !== 'ok'
      ? [
          {
            id: `${source}:${record.source ?? 'check'}:${index}`,
            source,
            level: record.type === 'error' ? ('error' as const) : ('warning' as const),
            message: record.message,
          },
        ]
      : [],
  );
}

export function createAttention(fetchHealth: Fetcher): () => Promise<Attention> {
  // Kept per service so one failed refresh doesn't make its known problems
  // vanish, which would look exactly like them being fixed.
  const lastKnown = new Map<ArrId, ArrHealthItem[]>();

  return async () => {
    const unchecked: Unchecked[] = [];
    const lists = await Promise.all(
      (['sonarr', 'radarr'] as const).map(async (arr) => {
        try {
          const records = await fetchHealth(arr);
          if (records === null) {
            // Never set up is not a fault, but a key that stops being readable is.
            const previous = lastKnown.get(arr);
            if (!previous) return [];
            unchecked.push({
              source: arr,
              reason: 'API key could no longer be read',
              hint: `This usually clears on its own. If it doesn't, set ${arr.toUpperCase()}_API_KEY in .env.`,
            });
            return previous;
          }
          const items = toItems(arr, records);
          lastKnown.set(arr, items);
          return items;
        } catch (error) {
          const reason = describeError(error);
          unchecked.push({ source: arr, reason, hint: upstreamHint(UPSTREAM[arr])(reason) });
          return lastKnown.get(arr) ?? [];
        }
      }),
    );
    return { items: lists.flat(), unchecked };
  };
}

const load = createAttention(async (arr) => {
  // `waiting` is normal on a clean install and `blocked` already raises its own
  // alert, so neither is reported a second time here.
  const credential = await credentialFor(arr);
  return credential.state === 'live' ? health(arr) : null;
});

export const getAttention = memoize<Result<Attention>>(() => safely(load), config.ttl.attention);
