import {
  buildCard,
  clearNode,
  el,
  emptyState,
  icon,
  refreshIcons,
  skeletonKpiCard,
  statusPill,
  updateStatusPill,
} from '../components/ui.js';
import { formatTimestamp, isNum } from '../formatters.js';

const DEFAULT_THRESHOLD_ROWS = [
  { metric: 'CPU Utilization', healthy: '< 70%', warn: '70% – < 90%', crit: '>= 90%', rule: 'Sustained window' },
  { metric: 'Memory (RAM) Utilization', healthy: '< 75%', warn: '75% – < 90%', crit: '>= 90%', rule: 'Sustained window' },
  { metric: 'Disk Peak Utilization', healthy: '< 80%', warn: '80% – < 95%', crit: '>= 95%', rule: 'Sustained window' },
  { metric: 'Swap Utilization', healthy: '< 60%', warn: '60% – < 85%', crit: '>= 85%', rule: 'Sustained window' },
  { metric: 'Load Ratio (1m / Cores)', healthy: '< 1.5', warn: '1.5 – < 2.5', crit: '>= 2.5', rule: 'Sustained window' },
  { metric: 'Required Services', healthy: 'Active', warn: 'Degraded / Unavailable', crit: 'Failed / Inactive', rule: 'Immediate' },
];

export function createAlertsView() {
  const localFilter = {
    scope: 'all', // 'all' | 'critical' | 'warning' | 'history'
    search: '',
  };

  let mounted = false;
  let refs = null;
  let latestState = null;

  function buildAlertCard(alert) {
    const isResolved = alert.status === 'resolved';
    const cardTone = isResolved ? 'resolved' : (alert.severity ?? 'warning');
    const severityTone = alert.severity === 'critical' ? 'red' : 'amber';

    const metaItems = [];
    if (alert.triggeredAt || alert.timestamp) {
      metaItems.push(
        el('span', {
          className: 'mono',
          text: `Triggered: ${formatTimestamp(alert.triggeredAt ?? alert.timestamp)}`,
        })
      );
    }
    if (alert.lastSeenAt && alert.lastSeenAt !== alert.triggeredAt) {
      metaItems.push(
        el('span', {
          className: 'mono',
          text: `Last Seen: ${formatTimestamp(alert.lastSeenAt)}`,
        })
      );
    }
    if (isResolved && alert.resolvedAt) {
      metaItems.push(
        el('span', {
          className: 'mono',
          text: `Resolved: ${formatTimestamp(alert.resolvedAt)}`,
        })
      );
    }

    return el('article', { className: `alert-item ${cardTone}` }, [
      el('div', { style: 'min-width:0;flex:1;' }, [
        el('div', { className: 'alert-item-title', text: alert.title ?? alert.metric ?? 'Alert' }),
        el('div', { className: 'alert-item-desc', text: alert.message ?? '' }),
        alert.hint
          ? el('div', { className: 'alert-item-desc', text: `Guidance: ${alert.hint}` })
          : null,
        metaItems.length > 0 ? el('div', { className: 'alert-item-meta' }, metaItems) : null,
      ]),
      el('div', { className: 'alert-item-badges' }, [
        alert.metric ? statusPill(String(alert.metric).toUpperCase(), 'blue') : null,
        isResolved
          ? statusPill('RESOLVED', 'green')
          : statusPill((alert.severity ?? 'warning').toUpperCase(), severityTone),
      ]),
    ]);
  }

  function mountShell(container) {
    clearNode(container);

    const overallPill = statusPill('Unavailable', 'muted');
    const activeVal = el('span', { className: 'summary-tile-value mono', text: 'Unavailable' });
    const critVal = el('span', { className: 'summary-tile-value mono', text: 'Unavailable' });
    const warnVal = el('span', { className: 'summary-tile-value mono', text: 'Unavailable' });
    const scoreVal = el('span', { className: 'summary-tile-value mono', text: 'Unavailable' });

    const summaryStrip = el('section', { className: 'summary-strip' }, [
      el('div', { className: 'summary-tile' }, [
        el('span', { className: 'summary-tile-label', text: 'Overall Severity' }),
        el('div', {}, [overallPill]),
      ]),
      el('div', { className: 'summary-tile' }, [
        el('span', { className: 'summary-tile-label', text: 'Active Alerts' }),
        activeVal,
      ]),
      el('div', { className: 'summary-tile' }, [
        el('span', { className: 'summary-tile-label', text: 'Critical' }),
        critVal,
      ]),
      el('div', { className: 'summary-tile' }, [
        el('span', { className: 'summary-tile-label', text: 'Warning' }),
        warnVal,
      ]),
      el('div', { className: 'summary-tile' }, [
        el('span', { className: 'summary-tile-label', text: 'Health Score' }),
        scoreVal,
      ]),
    ]);

    const unavailableNoticeHost = el('div');

    const tabButtons = [
      { key: 'all', label: 'All Active' },
      { key: 'critical', label: 'Critical' },
      { key: 'warning', label: 'Warning' },
      { key: 'history', label: 'Session History' },
    ].map((tab) =>
      el('button', {
        type: 'button',
        className: `filter-tab${localFilter.scope === tab.key ? ' active' : ''}`,
        text: tab.label,
        dataset: { scopeKey: tab.key },
        onClick: () => {
          localFilter.scope = tab.key;
          for (const b of tabButtons) {
            b.classList.toggle('active', b.dataset.scopeKey === tab.key);
          }
          if (latestState) updateInPlace(latestState);
        },
      })
    );

    const searchInput = el('input', {
      type: 'search',
      className: 'input-control',
      placeholder: 'Filter alerts by metric or message...',
      value: localFilter.search,
      'aria-label': 'Filter alerts',
      onInput: (e) => {
        localFilter.search = e.target.value;
        if (latestState) updateInPlace(latestState);
      },
    });

    const toolbar = el('div', { className: 'toolbar' }, [
      el('div', { className: 'input-search-wrap' }, [icon('search'), searchInput]),
      el(
        'div',
        { className: 'filter-tabs', role: 'tablist', 'aria-label': 'Filter alerts by severity or history' },
        tabButtons
      ),
    ]);

    const historyNotice = el('div', { className: 'notice-strip' }, [
      el('div', { className: 'notice-strip-left' }, [
        icon('info'),
        el('span', {
          text: 'Version 1.0 keeps alert history in memory only; history resets when the backend restarts.',
        }),
      ]),
    ]);

    const alertsHost = el('div');
    const policyHost = el('div');

    container.appendChild(summaryStrip);
    container.appendChild(unavailableNoticeHost);
    container.appendChild(
      buildCard({
        title: 'Active Alerts & Session History',
        subtitle: 'Deduplicated sustained resource alerts and required service failures',
        iconName: 'bell-ring',
        content: el('div', { style: 'display:flex;flex-direction:column;gap:14px;' }, [
          toolbar,
          historyNotice,
          alertsHost,
        ]),
      })
    );
    container.appendChild(
      buildCard({
        title: 'Configured Alert Threshold Policy',
        subtitle: 'Validated rule boundaries where warning thresholds are strictly lower than critical',
        iconName: 'sliders-horizontal',
        content: policyHost,
      })
    );

    refreshIcons(container);
    refs = {
      overallPill,
      activeVal,
      critVal,
      warnVal,
      scoreVal,
      unavailableNoticeHost,
      alertsHost,
      policyHost,
    };
    mounted = true;
  }

  function updateInPlace(state) {
    if (!refs) return;
    latestState = state;
    const d = state.viewResult?.ok ? state.viewResult.data : null;
    const alerts = Array.isArray(d?.alerts) ? d.alerts : null;
    const history = Array.isArray(d?.alertHistory) ? d.alertHistory : null;
    const health = d?.health ?? null;
    const thresholds = d?.thresholds ?? null;

    const critCount = alerts ? alerts.filter((a) => a.severity === 'critical').length : null;
    const warnCount = alerts ? alerts.filter((a) => a.severity === 'warning').length : null;

    const overallTone =
      health?.status === 'Healthy'
        ? 'green'
        : health?.status === 'Degraded'
          ? 'amber'
          : health?.status === 'Critical'
            ? 'red'
            : 'muted';
    updateStatusPill(refs.overallPill, health?.status ?? 'Unavailable', overallTone);
    refs.activeVal.textContent = alerts ? String(alerts.length) : 'Unavailable';
    refs.critVal.textContent = isNum(critCount) ? String(critCount) : 'Unavailable';
    refs.warnVal.textContent = isNum(warnCount) ? String(warnCount) : 'Unavailable';
    refs.scoreVal.textContent = isNum(health?.score) ? `${health.score} / 100` : 'Unavailable';

    // Unavailable metrics distinction banner
    clearNode(refs.unavailableNoticeHost);
    if (Array.isArray(health?.unavailableMetrics) && health.unavailableMetrics.length > 0) {
      refs.unavailableNoticeHost.appendChild(
        el('div', { className: 'notice-strip warn' }, [
          el('div', { className: 'notice-strip-left' }, [
            icon('alert-circle'),
            el('span', {
              text: `Unavailable metrics detected (${health.unavailableMetrics.join(', ')}). Unavailable telemetry is never treated as Healthy and reduces the server health score.`,
            }),
          ]),
        ])
      );
      refreshIcons(refs.unavailableNoticeHost);
    }

    // Alerts / History list
    clearNode(refs.alertsHost);
    if (!alerts) {
      refs.alertsHost.appendChild(
        emptyState({
          iconName: 'bell-off',
          title: 'Alert Evaluation Unavailable',
          description:
            'Connect the live monitoring API to evaluate sustained CPU, RAM, disk, swap, load, and service alerts.',
        })
      );
    } else {
      const sourceList =
        localFilter.scope === 'history'
          ? (history ?? alerts)
          : alerts.filter((a) => localFilter.scope === 'all' || a.severity === localFilter.scope);

      const needle = localFilter.search.trim().toLowerCase();
      const filtered = needle
        ? sourceList.filter(
            (a) =>
              (a.metric ?? '').toLowerCase().includes(needle) ||
              (a.title ?? '').toLowerCase().includes(needle) ||
              (a.message ?? '').toLowerCase().includes(needle)
          )
        : sourceList;

      if (filtered.length === 0) {
        refs.alertsHost.appendChild(
          emptyState({
            iconName: localFilter.scope === 'history' ? 'history' : 'check-circle-2',
            title:
              localFilter.scope === 'history'
                ? 'No Alert History Recorded Yet'
                : needle || localFilter.scope !== 'all'
                  ? 'No Alerts Match Filter'
                  : 'All Monitored Systems Nominal',
            description:
              localFilter.scope === 'history'
                ? 'Triggered and resolved alerts from this backend session will appear here.'
                : needle || localFilter.scope !== 'all'
                  ? 'Try adjusting the severity tab or clearing your search input.'
                  : 'No sustained resource breaches or required service failures are currently active.',
          })
        );
      } else {
        refs.alertsHost.appendChild(
          el('div', { className: 'alert-list' }, filtered.map(buildAlertCard))
        );
      }
    }

    // Threshold policy table
    clearNode(refs.policyHost);
    const rows = thresholds
      ? [
          {
            metric: 'CPU Utilization',
            healthy: `< ${thresholds.cpu.warn}%`,
            warn: `${thresholds.cpu.warn}% – < ${thresholds.cpu.crit}%`,
            crit: `>= ${thresholds.cpu.crit}%`,
            rule: `${d?.sustainedBreachCount ?? 3} consecutive checks`,
          },
          {
            metric: 'Memory (RAM) Utilization',
            healthy: `< ${thresholds.ram.warn}%`,
            warn: `${thresholds.ram.warn}% – < ${thresholds.ram.crit}%`,
            crit: `>= ${thresholds.ram.crit}%`,
            rule: `${d?.sustainedBreachCount ?? 3} consecutive checks`,
          },
          {
            metric: 'Disk Peak Utilization',
            healthy: `< ${thresholds.disk.warn}%`,
            warn: `${thresholds.disk.warn}% – < ${thresholds.disk.crit}%`,
            crit: `>= ${thresholds.disk.crit}%`,
            rule: `${d?.sustainedBreachCount ?? 3} consecutive checks`,
          },
          {
            metric: 'Swap Utilization',
            healthy: `< ${thresholds.swap.warn}%`,
            warn: `${thresholds.swap.warn}% – < ${thresholds.swap.crit}%`,
            crit: `>= ${thresholds.swap.crit}%`,
            rule: `${d?.sustainedBreachCount ?? 3} consecutive checks`,
          },
          {
            metric: 'Load Ratio (1m / Cores)',
            healthy: `< ${thresholds.loadRatio.warn}`,
            warn: `${thresholds.loadRatio.warn} – < ${thresholds.loadRatio.crit}`,
            crit: `>= ${thresholds.loadRatio.crit}`,
            rule: `${d?.sustainedBreachCount ?? 3} consecutive checks`,
          },
          {
            metric: 'Required Services',
            healthy: 'Active',
            warn: 'Degraded / Unavailable',
            crit: 'Failed / Inactive',
            rule: 'Immediate',
          },
        ]
      : DEFAULT_THRESHOLD_ROWS;

    refs.policyHost.appendChild(
      el('div', { className: 'table-wrap' }, [
        el('table', { className: 'data-table' }, [
          el('thead', {}, [
            el('tr', {}, [
              el('th', { text: 'Metric' }),
              el('th', { text: 'Healthy' }),
              el('th', { text: 'Warning' }),
              el('th', { text: 'Critical' }),
              el('th', { text: 'Evaluation Mode' }),
            ]),
          ]),
          el(
            'tbody',
            {},
            rows.map((r) =>
              el('tr', {}, [
                el('td', { text: r.metric }),
                el('td', {}, [statusPill(r.healthy, 'green')]),
                el('td', {}, [statusPill(r.warn, 'amber')]),
                el('td', {}, [statusPill(r.crit, 'red')]),
                el('td', { className: 'mono', text: r.rule }),
              ])
            )
          ),
        ]),
      ])
    );

    refreshIcons(refs.alertsHost);
  }

  function render(container, state) {
    if (state.loading && !state.viewResult) {
      mounted = false;
      clearNode(container);
      container.appendChild(
        el('div', { className: 'grid-2col' }, [
          skeletonKpiCard({ title: 'Active Alerts', iconName: 'bell-ring' }),
          skeletonKpiCard({ title: 'Threshold Policy', iconName: 'sliders' }),
        ])
      );
      refreshIcons(container);
      return;
    }

    if (!mounted) {
      mountShell(container);
    }
    updateInPlace(state);
  }

  return {
    render,
    destroy: () => {
      mounted = false;
      refs = null;
      latestState = null;
    },
  };
}
