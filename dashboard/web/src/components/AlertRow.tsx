import { ArrowUpRight, PlugsConnected, Warning, WarningOctagon } from '@phosphor-icons/react';

import { serviceUrl } from '../types';
import type { Alert, AlertKind } from '../alerts';

const KIND = {
  unreachable: { Icon: WarningOctagon, hue: 'var(--ap-red)' },
  critical: { Icon: WarningOctagon, hue: 'var(--ap-red)' },
  attn: { Icon: Warning, hue: 'var(--ap-amber)' },
  down: { Icon: WarningOctagon, hue: 'var(--ap-red)' },
  warning: { Icon: Warning, hue: 'var(--ap-amber)' },
  blocked: { Icon: PlugsConnected, hue: 'var(--ap-amber)' },
} as const satisfies Record<AlertKind, { Icon: typeof Warning; hue: string }>;

/** One problem and, where there is one, the way to go fix it. */
export function AlertRow({ alert, onOpenSetup }: { alert: Alert; onOpenSetup: () => void }) {
  const { Icon, hue } = KIND[alert.kind];
  // A stopped or unhealthy container's UI may not answer, so "Open" is only
  // offered for problems where the service itself is still up.
  const canOpen = alert.port != null && alert.kind !== 'down' && alert.kind !== 'attn';

  return (
    <li
      style={{
        display: 'flex',
        gap: 'var(--space-3)',
        padding: 'var(--space-3)',
        borderBottom: '1px solid var(--color-divider)',
      }}
    >
      <Icon size={16} color={hue} weight="regular" style={{ flex: 'none', marginTop: 2 }} />
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: 13 }}>{alert.title}</div>
        <div className="text-muted" style={{ fontSize: 11, marginTop: 2, lineHeight: 1.5 }}>
          {alert.detail}
        </div>
        <div style={{ display: 'flex', gap: 'var(--space-3)', marginTop: 'var(--space-2)' }}>
          {alert.kind === 'blocked' && (
            <button type="button" className="btn btn-ghost" style={{ fontSize: 12 }} onClick={onOpenSetup}>
              Setup
            </button>
          )}
          {canOpen && (
            <a
              className="btn btn-ghost"
              href={serviceUrl(alert.port!)}
              target="_blank"
              rel="noreferrer"
              style={{ fontSize: 12 }}
            >
              Open
              <ArrowUpRight size={12} weight="regular" />
            </a>
          )}
        </div>
      </div>
    </li>
  );
}
