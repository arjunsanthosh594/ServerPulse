import {
  buildCard,
  clearNode,
  el,
  emptyState,
  icon,
  kvList,
  progressBar,
  refreshIcons,
  skeletonKpiCard,
  statusPill,
  updateStatusPill,
} from '../components/ui.js';
import {
  createCoreUtilizationChart,
  createCpuMemoryChart,
  createNetworkTrafficChart,
  updateCoreUtilizationChart,
  updateLineChart,
} from '../components/charts.js';
import {
  formatBytes,
  formatPercent,
  formatRate,
  isNum,
  severityTone,
} from '../formatters.js';

export function createPerformanceView() {
  let mounted = false;
  let charts = { cpuMem: null, net: null, cores: null };
  let refs = null;

  function destroyCharts() {
    for (const key of Object.keys(charts)) {
      if (charts[key] && typeof charts[key].destroy === 'function') {
        charts[key].destroy();
      }
      charts[key] = null;
    }
  }

  function mountShell(container, state) {
    destroyCharts();
    clearNode(container);

    const cpuMemCanvas = el('canvas');
    const cpuMemOverlay = el('div', { className: 'chart-empty-overlay' }, [
      icon('activity'),
      el('div', { className: 'empty-state-title', text: 'No Live Stream Yet' }),
      el('div', {
        className: 'empty-state-desc',
        text: 'CPU and memory performance series populate every 5 seconds when connected.',
      }),
    ]);

    const netCanvas = el('canvas');
    const netOverlay = el('div', { className: 'chart-empty-overlay' }, [
      icon('arrow-up-down'),
      el('div', { className: 'empty-state-title', text: 'No Network Stream Yet' }),
      el('div', {
        className: 'empty-state-desc',
        text: 'Upload and download bandwidth rates plot once telemetry is available.',
      }),
    ]);

    const coresCanvas = el('canvas');
    const coresOverlay = el('div', { className: 'chart-empty-overlay' }, [
      icon('cpu'),
      el('div', { className: 'empty-state-title', text: 'Per-Core Metrics Unavailable' }),
      el('div', {
        className: 'empty-state-desc',
        text: 'Logical core utilization bars appear when the monitoring API is connected.',
      }),
    ]);

    const cpuBadge = statusPill('Unavailable', 'muted');
    const cpuMetaHost = el('div');
    const memBadge = statusPill('Unavailable', 'muted');
    const memHost = el('div');
    const diskHost = el('div');
    const netHost = el('div');

    container.appendChild(
      el('section', { className: 'grid-2col' }, [
        buildCard({
          title: 'CPU & Memory Trend',
          subtitle: 'Real-time resource utilization percentage',
          iconName: 'activity',
          content: el('div', { className: 'chart-stage' }, [cpuMemCanvas, cpuMemOverlay]),
        }),
        buildCard({
          title: 'Network Throughput Trend',
          subtitle: 'Inbound & outbound traffic (KB/s)',
          iconName: 'network',
          content: el('div', { className: 'chart-stage' }, [netCanvas, netOverlay]),
        }),
      ])
    );

    container.appendChild(
      el('section', { className: 'grid-2col' }, [
        buildCard({
          title: 'Per-Core CPU Utilization',
          subtitle: 'Individual logical processor utilization',
          iconName: 'cpu',
          badge: cpuBadge,
          content: el('div', {}, [
            el('div', { className: 'chart-stage' }, [coresCanvas, coresOverlay]),
            cpuMetaHost,
          ]),
        }),
        buildCard({
          title: 'Memory & Swap Breakdown',
          subtitle: 'Physical RAM and swap allocation',
          iconName: 'memory-stick',
          badge: memBadge,
          content: memHost,
        }),
      ])
    );

    container.appendChild(
      buildCard({
        title: 'Storage Volumes',
        subtitle: 'Mounted block filesystems and capacity usage',
        iconName: 'hard-drive',
        content: diskHost,
      })
    );

    container.appendChild(
      buildCard({
        title: 'Network Interfaces',
        subtitle: 'NIC link state, bandwidth, and cumulative packet counters',
        iconName: 'cable',
        content: netHost,
      })
    );

    refreshIcons(container);

    charts.cpuMem = createCpuMemoryChart(cpuMemCanvas, state.history);
    charts.net = createNetworkTrafficChart(netCanvas, state.history);
    charts.cores = createCoreUtilizationChart(coresCanvas, []);

    refs = {
      cpuMemOverlay,
      netOverlay,
      coresOverlay,
      cpuBadge,
      cpuMetaHost,
      memBadge,
      memHost,
      diskHost,
      netHost,
    };
    mounted = true;
  }

  function updateInPlace(state) {
    if (!refs) return;
    const { viewResult, history } = state;
    const d = viewResult?.ok ? viewResult.data : null;

    const cpu = d?.cpu ?? null;
    const virtualMem = d?.memory?.virtual ?? null;
    const swapMem = d?.memory?.swap ?? null;
    const diskRoot = d?.disks ?? d?.disk ?? null;
    const partitions = Array.isArray(diskRoot?.partitions) ? diskRoot.partitions : null;
    const interfaces = Array.isArray(d?.network?.interfaces) ? d.network.interfaces : null;

    // Trend Charts
    const hasStream = history.labels.length > 0;
    refs.cpuMemOverlay.classList.toggle('hidden', hasStream);
    refs.netOverlay.classList.toggle('hidden', hasStream);
    updateLineChart(charts.cpuMem, history.labels, [history.cpu, history.ram]);
    updateLineChart(charts.net, history.labels, [history.netRxKbps, history.netTxKbps]);

    // Per-core CPU
    const perCore = Array.isArray(cpu?.perCorePercent) ? cpu.perCorePercent : null;
    const hasCores = Boolean(perCore && perCore.length > 0);
    refs.coresOverlay.classList.toggle('hidden', hasCores);
    updateCoreUtilizationChart(charts.cores, hasCores ? perCore : []);
    updateStatusPill(refs.cpuBadge, formatPercent(cpu?.totalPercent), severityTone(cpu?.totalPercent, 70, 90));

    clearNode(refs.cpuMetaHost);
    refs.cpuMetaHost.appendChild(
      kvList([
        {
          key: 'Load Averages (1m / 5m / 15m)',
          value: cpu?.loadAvg?.available
            ? `${cpu.loadAvg.oneMin.toFixed(2)} / ${cpu.loadAvg.fiveMin.toFixed(2)} / ${cpu.loadAvg.fifteenMin.toFixed(2)}`
            : 'Unavailable',
          mono: true,
        },
        {
          key: 'CPU Frequency',
          value: isNum(cpu?.freqMhz?.current) ? `${cpu.freqMhz.current.toFixed(0)} MHz` : 'Unavailable',
          mono: true,
        },
        {
          key: 'Physical / Logical Cores',
          value:
            isNum(cpu?.cores?.physical) && isNum(cpu?.cores?.logical)
              ? `${cpu.cores.physical} / ${cpu.cores.logical}`
              : 'Unavailable',
          mono: true,
        },
      ])
    );

    // Memory & Swap
    updateStatusPill(
      refs.memBadge,
      formatPercent(virtualMem?.percent),
      severityTone(virtualMem?.percent, 75, 90)
    );
    clearNode(refs.memHost);
    refs.memHost.appendChild(
      kvList([
        { key: 'Total Physical RAM', value: formatBytes(virtualMem?.totalBytes), mono: true },
        { key: 'Used RAM', value: formatBytes(virtualMem?.usedBytes), mono: true },
        { key: 'Available RAM', value: formatBytes(virtualMem?.availableBytes), mono: true },
        { key: 'Cached / Buffers', value: formatBytes(virtualMem?.cachedBytes), mono: true },
        {
          key: 'Swap Used / Total',
          value: isNum(swapMem?.totalBytes)
            ? `${formatBytes(swapMem.usedBytes)} / ${formatBytes(swapMem.totalBytes)}`
            : 'Unavailable',
          mono: true,
        },
        { key: 'Swap Utilization', value: formatPercent(swapMem?.percent), mono: true },
      ])
    );

    // Storage Volumes Table
    clearNode(refs.diskHost);
    if (!partitions) {
      refs.diskHost.appendChild(
        emptyState({
          iconName: 'hard-drive',
          title: 'Storage Partition Metrics Unavailable',
          description: 'Mounted filesystems and disk I/O speeds will display once the monitoring API connects.',
        })
      );
    } else if (partitions.length === 0) {
      refs.diskHost.appendChild(
        emptyState({
          iconName: 'hard-drive',
          title: 'No Physical Partitions Found',
          description: 'No eligible disk mountpoints were reported.',
        })
      );
    } else {
      refs.diskHost.appendChild(
        el('div', { className: 'table-wrap' }, [
          el('table', { className: 'data-table' }, [
            el('thead', {}, [
              el('tr', {}, [
                el('th', { text: 'Mountpoint' }),
                el('th', { text: 'Device' }),
                el('th', { text: 'Filesystem' }),
                el('th', { text: 'Used' }),
                el('th', { text: 'Available' }),
                el('th', { text: 'Total' }),
                el('th', { text: 'Utilization' }),
              ]),
            ]),
            el(
              'tbody',
              {},
              partitions.map((part) =>
                el('tr', {}, [
                  el('td', { className: 'mono', text: part.mountpoint ?? '—' }),
                  el('td', { className: 'mono', text: part.device ?? '—' }),
                  el('td', { className: 'mono', text: part.fstype ?? '—' }),
                  el('td', { className: 'mono', text: formatBytes(part.usedBytes) }),
                  el('td', { className: 'mono', text: formatBytes(part.availableBytes) }),
                  el('td', { className: 'mono', text: formatBytes(part.totalBytes) }),
                  el('td', { style: 'min-width: 150px;' }, [
                    el('div', { className: 'kpi-meta', style: 'margin-bottom: 4px;' }, [
                      el('span', { className: 'mono', text: formatPercent(part.percent) }),
                    ]),
                    progressBar(part.percent, severityTone(part.percent, 80, 95)),
                  ]),
                ])
              )
            ),
          ]),
        ])
      );
    }

    // Network Interfaces Table
    clearNode(refs.netHost);
    if (!interfaces) {
      refs.netHost.appendChild(
        emptyState({
          iconName: 'network',
          title: 'Network Interface Telemetry Unavailable',
          description: 'Per-interface link state and traffic counters will appear when connected.',
        })
      );
    } else if (interfaces.length === 0) {
      refs.netHost.appendChild(
        emptyState({
          iconName: 'network',
          title: 'No Network Interfaces Reported',
          description: 'No active network interfaces were returned by the monitoring agent.',
        })
      );
    } else {
      refs.netHost.appendChild(
        el('div', { className: 'table-wrap' }, [
          el('table', { className: 'data-table' }, [
            el('thead', {}, [
              el('tr', {}, [
                el('th', { text: 'Interface' }),
                el('th', { text: 'Link State' }),
                el('th', { text: 'Link Speed' }),
                el('th', { text: 'Download' }),
                el('th', { text: 'Upload' }),
                el('th', { text: 'Total RX / TX' }),
              ]),
            ]),
            el(
              'tbody',
              {},
              interfaces.map((nic) =>
                el('tr', {}, [
                  el('td', { className: 'mono', text: nic.name ?? '—' }),
                  el('td', {}, [statusPill(nic.isUp ? 'UP' : 'DOWN', nic.isUp ? 'green' : 'red')]),
                  el('td', {
                    className: 'mono',
                    text: isNum(nic.speedMbps) && nic.speedMbps > 0 ? `${nic.speedMbps} Mbps` : 'Unavailable',
                  }),
                  el('td', { className: 'mono', text: formatRate(nic.rxBytesPerSec) }),
                  el('td', { className: 'mono', text: formatRate(nic.txBytesPerSec) }),
                  el('td', {
                    className: 'mono',
                    text: `${formatBytes(nic.rxTotalBytes)} / ${formatBytes(nic.txTotalBytes)}`,
                  }),
                ])
              )
            ),
          ]),
        ])
      );
    }

    refreshIcons(refs.diskHost);
    refreshIcons(refs.netHost);
  }

  function render(container, state) {
    if (state.loading && !state.viewResult) {
      mounted = false;
      destroyCharts();
      clearNode(container);
      container.appendChild(
        el('div', { className: 'grid-2col' }, [
          skeletonKpiCard({ title: 'CPU & Core Telemetry', iconName: 'cpu' }),
          skeletonKpiCard({ title: 'Memory & Swap Breakdown', iconName: 'memory-stick' }),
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
