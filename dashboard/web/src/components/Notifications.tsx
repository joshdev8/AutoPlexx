import { useState } from 'react';
import { Bell } from '@phosphor-icons/react';

import { AttentionList, type AttentionProps } from './AttentionList';
import { useDismissable } from '../hooks/useDismissable';

/**
 * The header's alert bell.
 *
 * Everything here is derived from data already on screen, so it never
 * contradicts the sidebar — and it deliberately says nothing when nothing is
 * wrong, rather than inventing an activity feed. The Command Center's Activity
 * panel is where "things that happened" belongs; this is only "things that need
 * you".
 */
export function Notifications(attention: AttentionProps) {
  const [open, setOpen] = useState(false);
  const ref = useDismissable<HTMLDivElement>(open, () => setOpen(false));

  const count = attention.alerts.length;
  const label =
    count > 0
      ? `Alerts: ${count} need attention`
      : attention.unchecked.length > 0
        ? 'Alerts: some checks failed'
        : attention.checking
          ? 'Alerts: checking'
          : 'Alerts: nothing needs attention';

  return (
    <div ref={ref} style={{ position: 'relative' }}>
      <button
        type="button"
        className="btn btn-secondary btn-icon"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={label}
        title={label}
        onClick={() => setOpen((wasOpen) => !wasOpen)}
        style={{ position: 'relative' }}
      >
        <Bell size={17} weight="regular" />
        {(count > 0 || attention.unchecked.length > 0) && (
          <span className="ap-badge" aria-hidden="true">
            {count > 9 ? '9+' : count || '!'}
          </span>
        )}
      </button>

      {open && (
        <div
          className="ap-pop elev-lg"
          role="dialog"
          aria-label="Alerts"
          style={{ top: 'calc(100% + 8px)', right: 0, width: 340 }}
        >
          <div
            style={{
              padding: 'var(--space-3)',
              borderBottom: '1px solid var(--color-divider)',
              fontFamily: 'var(--font-heading)',
              fontWeight: 500,
              fontSize: 13,
            }}
          >
            Needs attention
          </div>

          <div style={{ maxHeight: 340, overflowY: 'auto' }}>
            <AttentionList
              {...attention}
              onOpenSetup={() => {
                setOpen(false);
                attention.onOpenSetup();
              }}
            />
          </div>
        </div>
      )}
    </div>
  );
}
