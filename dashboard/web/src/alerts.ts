/**
 * Derives the "what needs attention" list from data the app already polls.
 *
 * This is computed in the browser rather than served from the API because the
 * inputs are already polled — /api/health drives the sidebar and the health
 * tile, /api/integrations drives Setup, /api/metrics the drive bars, and
 * /api/attention carries Sonarr's and Radarr's own health messages. The bell and
 * the Command Center panel both render this one list, so they can't disagree.
 */

import type { ArrHealthItem, Drive, HealthReport, Integration, ServiceStatus } from './types';

export type AlertKind = 'unreachable' | 'critical' | 'attn' | 'down' | 'warning' | 'blocked';

export interface Alert {
  id: string;
  kind: AlertKind;
  title: string;
  /** One line naming what is actually wrong, or the step that fixes it. */
  detail: string;
  /** Set when the alert is about a service with a web UI, so it can be opened. */
  port?: number;
}

/**
 * Rendering order. A stack that can't be inspected at all outranks a nearly full
 * drive or an app error, which outrank an unhealthy container, then a stopped
 * one (often deliberate), then warnings, then an integration that only degrades
 * one panel.
 */
const ORDER: Record<AlertKind, number> = {
  unreachable: 0,
  critical: 1,
  attn: 2,
  down: 3,
  warning: 4,
  blocked: 5,
};

export function deriveAlerts(
  health: HealthReport | null,
  integrations: Integration[],
  { drives = [], arr = [] }: { drives?: Drive[]; arr?: ArrHealthItem[] } = {},
): Alert[] {
  // These don't come from Docker, so they hold even when it can't be reached.
  const alerts: Alert[] = [
    ...drives.flatMap(driveAlert),
    ...arr.map((item) => arrAlert(item, health?.services ?? [])),
  ];

  // Without the socket proxy every service reports `absent`, which would
  // otherwise produce no alerts at all — the quietest possible rendering of the
  // loudest possible problem. Report the cause and skip the per-service states
  // behind it, which aren't trustworthy.
  if (health && !health.reachable) {
    return [
      {
        id: 'docker-unreachable',
        kind: 'unreachable',
        title: 'Container state unavailable',
        detail:
          'The dashboard cannot reach docker-socket-proxy, so service status may be stale. Check that the autoplexx-socket-proxy container is running.',
      },
      ...alerts.sort(byOrder),
    ];
  }

  for (const service of health?.services ?? []) {
    // `absent` is not a fault. A user who trimmed services out of their compose
    // file would otherwise get a permanent list of alerts for things they chose
    // not to run.
    if (service.state === 'attn') {
      alerts.push(serviceAlert(service, 'attn', 'needs attention'));
    } else if (service.state === 'down') {
      alerts.push(serviceAlert(service, 'down', 'is stopped'));
    }
  }

  for (const integration of integrations) {
    // Only `blocked` — `waiting` is the normal state on a clean install, where
    // a service simply hasn't written its config file yet. Alerting on it would
    // mean a first boot opens with a full inbox that clears itself.
    if (integration.state !== 'blocked') continue;

    const service = health?.services.find((candidate) => candidate.id === integration.source);
    alerts.push({
      id: `integration:${integration.source}`,
      kind: 'blocked',
      title: `${service?.name ?? integration.source} is not connected`,
      detail: integration.hint ?? 'The dashboard could not read an API key for this service.',
      ...(service?.port != null ? { port: service.port } : {}),
    });
  }

  return alerts.sort(byOrder);
}

function byOrder(a: Alert, b: Alert): number {
  return ORDER[a.kind] - ORDER[b.kind];
}

function driveAlert(drive: Drive): Alert[] {
  if (drive.level === 'ok') return [];
  return [
    {
      id: `drive:${drive.mount}`,
      kind: drive.level,
      title: `${drive.mount} is ${Math.round(drive.fraction * 100)}% full`,
      detail: `${drive.free} free of ${drive.size}`,
    },
  ];
}

function arrAlert(item: ArrHealthItem, services: ServiceStatus[]): Alert {
  const service = services.find((candidate) => candidate.id === item.source);
  return {
    id: `arr:${item.id}`,
    kind: item.level === 'error' ? 'critical' : 'warning',
    title: `${service?.name ?? item.source} reports ${item.level === 'error' ? 'an error' : 'a warning'}`,
    detail: item.message,
    ...(service?.port != null ? { port: service.port } : {}),
  };
}

function serviceAlert(service: ServiceStatus, kind: AlertKind, summary: string): Alert {
  return {
    id: `service:${service.id}`,
    kind,
    title: `${service.name} ${summary}`,
    // Docker's own status line is the most specific thing available here —
    // "Restarting (1) 4 seconds ago" says far more than "needs attention".
    detail: service.status ?? service.blurb,
    ...(service.port != null ? { port: service.port } : {}),
  };
}
