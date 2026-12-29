import { CheckCircle } from '@phosphor-icons/react';

import { AlertRow } from './AlertRow';
import type { Alert, UncheckedSource } from '../alerts';

export interface AttentionProps {
  alerts: Alert[];
  /** Sources that couldn't be checked, so an empty list isn't read as all clear. */
  unchecked: UncheckedSource[];
  /** True until every source has answered once. */
  checking: boolean;
  /** Jumps to the Setup view, where a blocked integration is explained in full. */
  onOpenSetup: () => void;
}

/** Body of both the header's bell and the Command Center's "Needs attention" panel. */
export function AttentionList({ alerts, unchecked, checking, onOpenSetup }: AttentionProps) {
  const allClear = alerts.length === 0 && unchecked.length === 0 && !checking;

  return (
    <>
      {alerts.length > 0 && (
        <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
          {alerts.map((alert) => (
            <AlertRow key={alert.id} alert={alert} onOpenSetup={onOpenSetup} />
          ))}
        </ul>
      )}
      {alerts.length === 0 && checking && (
        <div className="text-muted" style={{ padding: 'var(--space-3)', fontSize: 13 }}>
          Checking…
        </div>
      )}
      {allClear && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 'var(--space-3)',
            padding: 'var(--space-3)',
            fontSize: 13,
          }}
        >
          <CheckCircle size={18} color="var(--ap-green)" weight="regular" />
          <span className="text-muted">No problems found.</span>
        </div>
      )}
      {unchecked.map(({ id, text }) => (
        <div key={id} className="text-muted" style={{ padding: 'var(--space-3)', fontSize: 12 }}>
          {text}
        </div>
      ))}
    </>
  );
}
