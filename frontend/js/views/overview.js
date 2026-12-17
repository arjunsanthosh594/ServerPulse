import {
  buildCard,
  clearNode,
  el,
  emptyState,
  icon,
  refreshIcons,
  skeletonKpiCard,
  statusPill,
  updateProgressBar,
  updateStatusPill,
} from '../components/ui.js';
import {
  createCpuMemoryChart,
  createDiskDoughnutChart,
  createNetworkTrafficChart,
  updateDiskDoughnutChart,
  updateLineChart,
} from '../components/charts.js';
import {
  formatBytes,
  formatPercent,
  formatRate,
  formatUptime,
  isNum,
  severityTone,
} from '../formatters.js';

function healthLabelAndTone(health) {
  if (!health || !health.status) {
    return { label: 'Unavailable', tone: 'muted' };
  }
  const map = {
    Healthy: 'green',
    Degraded: 'amber',
    Critical: 'red',
  };
  const tone = map[health.status] ?? 'muted';
  const label = isNum(health.score) ? `${health.status} (${health.score}/100)` : health.status;
  return { label, tone };
}

export function createOverviewView() {
  let mounted = false;
  let charts = { cpuMem: null, net: null, disk: null };
  let refs = null;

  function destroyCharts() {
    for (const key of Object.keys(charts)) {
      if (charts[key] && typeof charts[key].destroy === 'function') {
        charts[key].destroy();
      }
      charts[key] = null;
    }
  }

  function createKpiSlot(title, iconName) {
    const pill = statusPill('Unavailable', 'muted');
    const valueEl = el('div', { className: 'kpi-value muted', text: 'Unavailable' });
    const leftMetaEl = el('span', { text: '—' });
    const rightMetaEl = el('span', { className: 'mono', text: '—' });
    const fill = el('div', { className: 'progress-fill muted' });
    const track = el('div', { className: 'progress-track' }, [fill]);

    const card = el('section', { className: 'card' }, [
      el('div', { className: 'card-header' }, [
        el('div', { className: 'card-title-group' }, [
          el('div', { className: 'card-icon' }, [icon(iconName)]),
          el('h2', { className: 'card-title', text: title }),
        ]),
        pill,
      ]),
      valueEl,
      el('div', { className: 'kpi-meta' }, [leftMetaEl, rightMetaEl]),
      track,
    ]);

    return { card, pill, valueEl, leftMetaEl, rightMetaEl, track };
  }

  function mountShell(container, state) {
    destroyCharts();
    clearNode(container);

    const healthPill = statusPill('Unavailable', 'muted');
    const hostVal = el('span', { className: 'summary-tile-value muted', text: 'Unavailable' });
    const uptimeVal = el('span', { className: 'summary-tile-value mono', text: 'Unavailable' });
    const procVal = el('span', { className: 'summary-tile-value mono', text: 'Unavailable' });
    const versionVal = el('span', { className: 'summary-tile-value mono', text: 'v1.0.0' });

    const summaryStrip = el('section', { className: 'summary-strip' }, [
      el('div', { className: 'summary-tile' }, [
        el('span', { className: 'summary-tile-label', text: 'Server Health' }),
        el('div', {}, [healthPill]),
      ]),
      el('div', { className: 'summary-tile' }, [
        el('span', { className: 'summary-tile-label', text: 'Host' }),
        hostVal,
      ]),
      el('div', { className: 'summary-tile' }, [
        el('span', { className: 'summary-tile-label', text: 'Server Uptime' }),
        uptimeVal,
      ]),
      el('div', { className: 'summary-tile' }, [
        el('span', { className: 'summary-tile-label', text: 'Running Processes' }),
        procVal,
      ]),
      el('div', { className: 'summary-tile' }, [
        el('span', { className: 'summary-tile-label', text: 'Application Version' }),
        versionVal,
      ]),
    ]);

    const cpuSlot = createKpiSlot('CPU Utilization', 'cpu');
    const ramSlot = createKpiSlot('Memory Usage', 'memory-stick');
    const diskSlot = createKpiSlot('Disk Utilization', 'hard-drive');
    const netSlot = createKpiSlot('Network Activity', 'network');

    const kpiGrid = el('section', { className: 'grid-kpi' }, [
      cpuSlot.card,
      ramSlot.card,
      diskSlot.card,
      netSlot.card,
    ]);

    const cpuMemCanvas = el('canvas');
    const cpuMemOverlay = el('div', { className: 'chart-empty-overlay' }, [
      icon('line-chart'),
      el('div', { className: 'empty-state-title', text: 'Awaiting Live Telemetry' }),
      el('div', {
        className: 'empty-state-desc',
        text: 'Real-time CPU and RAM chart will render once the monitoring API streams live metrics.',
      }),
    ]);

    const netCanvas = el('canvas');
    const netOverlay = el('div', { className: 'chart-empty-overlay' }, [
      icon('line-chart'),
      el('div', { className: 'empty-state-title', text: 'Awaiting Live Telemetry' }),
      el('div', {
        className: 'empty-state-desc',
        text: 'Network upload and download speeds will plot automatically once live telemetry arrives.',
      }),
    ]);

    const diskCanvas = el('canvas');
    const diskOverlay = el('div', { className: 'chart-empty-overlay' }, [
      icon('pie-chart'),
      el('div', { className: 'empty-state-title', text: 'Awaiting Live Telemetry' }),
      el('div', {
        className: 'empty-state-desc',
        text: 'Disk partition capacity breakdown is unavailable until the monitoring API connects.',
      }),
    ]);
    const diskSubtitle = el('p', { className: 'card-subtitle', text: 'Allocated vs available storage' });

    const alertsHost = el('div');
    const topProcHost = el('div');

    const chartsGrid = el('section', { className: 'grid-charts-main' }, [
      buildCard({
        title: 'CPU & Memory Performance',
        subtitle: 'Live 5-second rolling telemetry window',
        iconName: 'activity',
        className: 'col-span-6',
        content: el('div', { className: 'chart-stage' }, [cpuMemCanvas, cpuMemOverlay]),
      }),
      buildCard({
        title: 'Network Traffic',
        subtitle: 'Inbound and outbound throughput (KB/s)',
        iconName: 'arrow-up-down',
        className: 'col-span-6',
        content: el('div', { className: 'chart-stage' }, [netCanvas, netOverlay]),
      }),
      el('section', { className: 'card col-span-4' }, [
        el('div', { className: 'card-header' }, [
          el('div', { className: 'card-title-group' }, [
            el('div', { className: 'card-icon' }, [icon('pie-chart')]),
            el('div', {}, [
              el('h2', { className: 'card-title', text: 'Disk Storage Visualization' }),
              diskSubtitle,
            ]),
          ]),
        ]),
        el('div', { className: 'chart-stage' }, [diskCanvas, diskOverlay]),
      ]),
      buildCard({
        title: 'Recent Alerts',
        subtitle: 'Sustained resource & service threshold evaluations',
        iconName: 'bell-ring',
        badge: el('a', { href: '#/alerts', className: 'btn', text: 'View All' }),
        className: 'col-span-8',
        content: alertsHost,
      }),
    ]);

    const procCard = buildCard({
      title: 'Top Active Processes',
      subtitle: 'Read-only process snapshot ordered by CPU utilization',
      iconName: 'terminal',
      badge: el('a', { href: '#/processes', className: 'btn', text: 'All Processes' }),
      content: topProcHost,
    });

    container.appendChild(summaryStrip);
    container.appendChild(kpiGrid);
    container.appendChild(chartsGrid);
    container.appendChild(procCard);

    refreshIcons(container);

    charts.cpuMem = createCpuMemoryChart(cpuMemCanvas, state.history);
    charts.net = createNetworkTrafficChart(netCanvas, state.history);
    charts.disk = createDiskDoughnutChart(diskCanvas, null);

    refs = {
      healthPill,
      hostVal,
      uptimeVal,
      procVal,
      versionVal,
      cpuSlot,
      ramSlot,
      diskSlot,
      netSlot,
      cpuMemOverlay,
      netOverlay,
      diskOverlay,
      diskSubtitle,
      alertsHost,
      topProcHost,
    };
    mounted = true;
  }

  function updateInPlace(state) {
    if (!refs) return;
    const { statusPayload, viewResult, history } = state;
    const appVersion = statusPayload?.appVersion ?? '1.0.0';
    const d = viewResult?.ok ? viewResult.data : null;

    const cpu = d?.cpu ?? null;
    const ram = d?.memory?.virtual ?? null;
    const disks = d?.disks ?? d?.disk ?? null;
    const primaryDisk = disks?.primary ?? disks?.partitions?.[0] ?? null;
    const net = d?.network ?? null;
    const uptimeSec = d?.uptime?.seconds ?? null;
    const procCounts = d?.processes?.counts ?? null;
    const health = d?.health ?? null;
    const alerts = Array.isArray(d?.alerts) ? d.alerts : null;
    const topProcesses = Array.isArray(d?.processes?.top) ? d.processes.top : null;
    const hostname = d?.system?.hostname ?? null;

    // Summary Strip
    const hBadge = healthLabelAndTone(health);
    updateStatusPill(refs.healthPill, hBadge.label, hBadge.tone);

    refs.hostVal.textContent = hostname ?? 'Unavailable';
    refs.hostVal.className = `summary-tile-value${hostname ? '' : ' muted'}`;
    refs.uptimeVal.textContent = formatUptime(uptimeSec);
    refs.procVal.textContent = isNum(procCounts?.total)
      ? `${procCounts.total} (${procCounts.running ?? 0} active)`
      : 'Unavailable';
    refs.versionVal.textContent = `v${appVersion}`;

    // CPU KPI
    const cpuPct = cpu?.totalPercent ?? null;
    refs.cpuSlot.valueEl.textContent = formatPercent(cpuPct);
    refs.cpuSlot.valueEl.className = `kpi-value${isNum(cpuPct) ? '' : ' muted'}`;
    updateStatusPill(
      refs.cpuSlot.pill,
      isNum(cpuPct) ? (cpuPct >= 90 ? 'Critical' : cpuPct >= 70 ? 'Warning' : 'Normal') : 'Unavailable',
      severityTone(cpuPct, 70, 90)
    );
    refs.cpuSlot.leftMetaEl.textContent = isNum(cpu?.cores?.logical)
      ? `${cpu.cores.logical} logical cores`
      : 'Core info unavailable';
    refs.cpuSlot.rightMetaEl.textContent = isNum(cpu?.loadAvg?.oneMin)
      ? `Load ${cpu.loadAvg.oneMin.toFixed(2)}`
      : 'Load —';
    updateProgressBar(refs.cpuSlot.track, cpuPct, severityTone(cpuPct, 70, 90));

    // RAM KPI
    const ramPct = ram?.percent ?? null;
    refs.ramSlot.valueEl.textContent = formatPercent(ramPct);
    refs.ramSlot.valueEl.className = `kpi-value${isNum(ramPct) ? '' : ' muted'}`;
    updateStatusPill(
      refs.ramSlot.pill,
      isNum(ramPct) ? (ramPct >= 90 ? 'Critical' : ramPct >= 75 ? 'Warning' : 'Normal') : 'Unavailable',
      severityTone(ramPct, 75, 90)
    );
    refs.ramSlot.leftMetaEl.textContent =
      isNum(ram?.usedBytes) && isNum(ram?.totalBytes)
        ? `${formatBytes(ram.usedBytes)} / ${formatBytes(ram.totalBytes)}`
        : 'Usage unavailable';
    refs.ramSlot.rightMetaEl.textContent = isNum(ram?.availableBytes)
      ? `${formatBytes(ram.availableBytes)} free`
      : '—';
    updateProgressBar(refs.ramSlot.track, ramPct, severityTone(ramPct, 75, 90));

    // Disk KPI
    const diskPct = primaryDisk?.percent ?? null;
    refs.diskSlot.valueEl.textContent = formatPercent(diskPct);
    refs.diskSlot.valueEl.className = `kpi-value${isNum(diskPct) ? '' : ' muted'}`;
    updateStatusPill(
      refs.diskSlot.pill,
      isNum(diskPct) ? (diskPct >= 95 ? 'Critical' : diskPct >= 80 ? 'Warning' : 'Normal') : 'Unavailable',
      severityTone(diskPct, 80, 95)
    );
    refs.diskSlot.leftMetaEl.textContent =
      isNum(primaryDisk?.usedBytes) && isNum(primaryDisk?.totalBytes)
        ? `${formatBytes(primaryDisk.usedBytes)} / ${formatBytes(primaryDisk.totalBytes)}`
        : 'Storage unavailable';
    refs.diskSlot.rightMetaEl.textContent = primaryDisk?.mountpoint ?? '—';
    updateProgressBar(refs.diskSlot.track, diskPct, severityTone(diskPct, 80, 95));

    // Network KPI
    const rxRate = net?.rates?.downloadBytesPerSec ?? null;
    const txRate = net?.rates?.uploadBytesPerSec ?? null;
    const hasNet = isNum(rxRate) && isNum(txRate);
    refs.netSlot.valueEl.textContent = hasNet ? `↓ ${formatRate(rxRate)}` : 'Unavailable';
    refs.netSlot.valueEl.className = `kpi-value${hasNet ? '' : ' muted'}`;
    updateStatusPill(refs.netSlot.pill, hasNet ? 'Active' : 'Unavailable', hasNet ? 'blue' : 'muted');
    refs.netSlot.leftMetaEl.textContent = isNum(txRate) ? `↑ Upload: ${formatRate(txRate)}` : 'Upload unavailable';
    refs.netSlot.rightMetaEl.textContent = net?.primaryInterface ?? 'NIC —';
    updateProgressBar(
      refs.netSlot.track,
      hasNet ? Math.min(100, (rxRate / (10 * 1024 * 1024)) * 100) : 0,
      'blue'
    );

    // Charts In-Place Update
    const hasStream = history.labels.length > 0;
    refs.cpuMemOverlay.classList.toggle('hidden', hasStream);
    refs.netOverlay.classList.toggle('hidden', hasStream);
    updateLineChart(charts.cpuMem, history.labels, [history.cpu, history.ram]);
    updateLineChart(charts.net, history.labels, [history.netRxKbps, history.netTxKbps]);

    const diskSummary = primaryDisk
      ? { usedBytes: primaryDisk.usedBytes, availableBytes: primaryDisk.availableBytes }
      : null;
    refs.diskOverlay.classList.toggle('hidden', Boolean(diskSummary));
    refs.diskSubtitle.textContent = primaryDisk?.mountpoint
      ? `Primary mount: ${primaryDisk.mountpoint}`
      : 'Allocated vs available storage';
    updateDiskDoughnutChart(charts.disk, diskSummary);

    // Alerts Preview
    clearNode(refs.alertsHost);
    if (!alerts) {
      refs.alertsHost.appendChild(
        emptyState({
          iconName: 'bell-off',
          title: 'Alert Telemetry Unavailable',
          description: 'Connect the monitoring API to evaluate live CPU, memory, disk, swap, and service alerts.',
        })
      );
    } else if (alerts.length === 0) {
      refs.alertsHost.appendChild(
        emptyState({
          iconName: 'check-circle-2',
          title: 'No Active Alerts',
          description: 'All monitored system resources and required services are within configured thresholds.',
        })
      );
    } else {
      refs.alertsHost.appendChild(
        el(
          'div',
          { className: 'alert-list' },
          alerts.slice(0, 5).map((alert) =>
            el('div', { className: `alert-item ${alert.severity ?? 'warning'}` }, [
              el('div', {}, [
                el('div', { className: 'alert-item-title', text: alert.title ?? alert.metric ?? 'Resource Alert' }),
                el('div', { className: 'alert-item-desc', text: alert.message ?? '' }),
              ]),
              statusPill(
                (alert.severity ?? 'warning').toUpperCase(),
                alert.severity === 'critical' ? 'red' : 'amber'
              ),
            ])
          )
        )
      );
    }

    // Top Processes Preview
    clearNode(refs.topProcHost);
    if (!topProcesses) {
      refs.topProcHost.appendChild(
        emptyState({
          iconName: 'list-tree',
          title: 'Process Snapshot Unavailable',
          description: 'Active process metrics will appear here once live monitoring data is available.',
        })
      );
    } else if (topProcesses.length === 0) {
      refs.topProcHost.appendChild(
        emptyState({
          iconName: 'inbox',
          title: 'No Processes Returned',
          description: 'The monitoring agent returned an empty process list.',
        })
      );
    } else {
      refs.topProcHost.appendChild(
        el('div', { className: 'table-wrap' }, [
          el('table', { className: 'data-table' }, [
            el('thead', {}, [
              el('tr', {}, [
                el('th', { text: 'PID' }),
                el('th', { text: 'Process' }),
                el('th', { text: 'User' }),
                el('th', { text: 'State' }),
                el('th', { text: 'CPU %' }),
                el('th', { text: 'Memory %' }),
              ]),
            ]),
            el(
              'tbody',
              {},
              topProcesses.slice(0, 5).map((p) =>
                el('tr', {}, [
                  el('td', { className: 'mono', text: String(p.pid ?? '—') }),
                  el('td', { text: p.name ?? 'unknown' }),
                  el('td', { text: p.user ?? '—' }),
                  el('td', {}, [statusPill(p.status ?? 'unknown', p.status === 'running' ? 'green' : 'muted')]),
                  el('td', { className: 'mono', text: formatPercent(p.cpuPercent) }),
                  el('td', { className: 'mono', text: formatPercent(p.memoryPercent) }),
                ])
              )
            ),
          ]),
        ])
      );
    }

    refreshIcons(refs.alertsHost);
    refreshIcons(refs.topProcHost);
  }

  function render(container, state) {
    if (state.loading && !state.viewResult) {
      mounted = false;
      destroyCharts();
      clearNode(container);
      container.appendChild(
        el('div', { className: 'grid-kpi' }, [
          skeletonKpiCard({ title: 'CPU Utilization', iconName: 'cpu' }),
          skeletonKpiCard({ title: 'Memory Usage', iconName: 'memory-stick' }),
          skeletonKpiCard({ title: 'Disk Utilization', iconName: 'hard-drive' }),
          skeletonKpiCard({ title: 'Network Activity', iconName: 'network' }),
        ])
      );
      refreshIcons(container);
      return;
    }

    if (!mounted) {
      mountShell(container, state);
    }
    updateInPlace(state);
  }

  return {
    render,
    destroy: () => {
      mounted = false;
      refs = null;
      destroyCharts();
    },
  };
}
